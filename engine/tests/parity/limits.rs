use std::collections::HashMap;
use std::sync::{Arc, Mutex, PoisonError};

use serde::Deserialize;
use serde_json::{Value, json};
use sousvide_engine::auth::ticket::{TICKET_HEADER, Tickets};
use sousvide_engine::auth::ticket_gate::{Caller, Gate};
use sousvide_engine::limits::anonymous_budget::{AnonymousRequest, anonymous_budget_denial};
use sousvide_engine::limits::log::LimitLog;
use sousvide_engine::limits::proxy_quota::{ProxyQuota, StreamSlot};
use sousvide_engine::limits::rate::{
	MAX_BUCKETS, MAX_BUCKETS_PER_GROUP, RateLimiter, RateResult, Rule, rules,
};
use sousvide_engine::limits::refusal::{RATE_LIMITED_BODY, Refusal};
use sousvide_engine::net::client_addr::TrustedProxies;

use crate::{START_MS, TestResult, fixture, keyset, keysets};

#[derive(Deserialize)]
struct Fixture {
	rules: HashMap<String, RuleCase>,
	limits: HashMap<String, RuleCase>,
	scenarios: Vec<Scenario>,
	responses: Vec<ResponseCase>,
	gate: GateSequence,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
struct RuleCase {
	capacity: f64,
	refill_per_sec: f64,
}

impl From<RuleCase> for Rule {
	fn from(rule: RuleCase) -> Self {
		Self::new(rule.capacity, rule.refill_per_sec)
	}
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Scenario {
	name: String,
	max_buckets: Option<usize>,
	max_buckets_per_group: Option<usize>,
	takes: Vec<Take>,
}

#[derive(Deserialize)]
struct Take {
	key: String,
	rule: String,
	group: String,
	at: u64,
	result: TakeResult,
	size: usize,
}

#[derive(Deserialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
struct TakeResult {
	allowed: bool,
	retry_after: Option<u64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResponseCase {
	retry_after: u64,
	status: u16,
	headers: HashMap<String, String>,
	body: String,
}

#[derive(Deserialize)]
struct GateSequence {
	env: GateEnv,
	ticket: String,
	steps: Vec<Step>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GateEnv {
	trust_proxy: Vec<String>,
	proxy_daily_bytes: u64,
	public: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Step {
	kind: String,
	at: u64,
	path: Option<String>,
	user: Option<String>,
	peer: Option<String>,
	#[serde(default)]
	headers: HashMap<String, String>,
	subject: Option<String>,
	media: Option<bool>,
	handle: Option<usize>,
	bytes: Option<u64>,
	now_ms: u64,
	result: Value,
	logs: Vec<String>,
}

fn same_rule(rule: Rule, expected: RuleCase) -> bool {
	rule.capacity.to_bits() == expected.capacity.to_bits()
		&& rule.refill_per_sec.to_bits() == expected.refill_per_sec.to_bits()
}

#[test]
fn the_limits_table_matches() -> TestResult {
	let fixture: Fixture = fixture("limits")?;

	assert_eq!(rules::ALL.len(), fixture.limits.len());

	for (name, rule) in rules::ALL {
		let expected = fixture
			.limits
			.get(name)
			.ok_or_else(|| format!("no limit {name}"))?;
		assert!(same_rule(rule, *expected), "{name}");
	}

	Ok(())
}

#[test]
fn the_429_response_matches() -> TestResult {
	let fixture: Fixture = fixture("limits")?;

	for case in &fixture.responses {
		let refusal = Refusal::too_many_requests(case.retry_after);
		assert_eq!(refusal.status.as_u16(), case.status);
		assert_eq!(refusal.body, case.body);
		assert_eq!(RATE_LIMITED_BODY, case.body);
		assert_eq!(refusal.retry_after(), Some(case.retry_after));

		let headers: HashMap<String, String> = refusal
			.headers
			.iter()
			.map(|(name, value)| Ok((name.as_str().to_owned(), value.to_str()?.to_owned())))
			.collect::<Result<_, http::header::ToStrError>>()?;
		assert_eq!(headers, case.headers);
	}

	Ok(())
}

fn replay(
	scenario: &Scenario,
	rules: &HashMap<String, RuleCase>,
	shards: usize,
	check_size: bool,
) -> TestResult {
	let limiter = RateLimiter::with_caps(
		scenario.max_buckets.unwrap_or(MAX_BUCKETS),
		scenario
			.max_buckets_per_group
			.unwrap_or(MAX_BUCKETS_PER_GROUP),
		shards,
		START_MS,
	);

	for (index, take) in scenario.takes.iter().enumerate() {
		let rule = *rules
			.get(&take.rule)
			.ok_or_else(|| format!("no rule {}", take.rule))?;
		let result = match limiter.take(&take.key, rule.into(), &take.group, START_MS + take.at) {
			RateResult::Allowed => TakeResult {
				allowed: true,
				retry_after: None,
			},
			RateResult::Limited { retry_after } => TakeResult {
				allowed: false,
				retry_after: Some(retry_after),
			},
		};

		assert_eq!(
			result, take.result,
			"{} take {index} ({} at {})",
			scenario.name, take.key, take.at
		);

		if check_size {
			assert_eq!(
				limiter.size(),
				take.size,
				"{} size after take {index}",
				scenario.name
			);
		}
	}

	Ok(())
}

/// With one shard the limiter is the app's, sweeps and caps included.
#[test]
fn one_shard_replays_every_scenario_exactly() -> TestResult {
	let fixture: Fixture = fixture("limits")?;

	for scenario in &fixture.scenarios {
		replay(scenario, &fixture.rules, 1, true)?;
	}

	Ok(())
}

/// Sharded, the caps and sweeps apply per shard and a key lives in its group's shard, so the scenarios
/// that stay under the default caps and give each key one group (as the app always does) agree.
#[test]
fn sixteen_shards_agree_under_the_caps() -> TestResult {
	let fixture: Fixture = fixture("limits")?;
	let mut replayed = 0;

	for scenario in &fixture.scenarios {
		let mut groups = HashMap::new();
		let one_group_per_key = scenario
			.takes
			.iter()
			.all(|take| groups.entry(&take.key).or_insert(&take.group) == &&take.group);

		if scenario.max_buckets.is_none_or(|max| max >= MAX_BUCKETS) && one_group_per_key {
			replay(scenario, &fixture.rules, 16, false)?;
			replayed += 1;
		}
	}

	assert!(replayed >= 4, "only {replayed} scenarios replayed sharded");

	Ok(())
}

fn status_of(refusal: Option<&Refusal>) -> Value {
	refusal.map_or(Value::Null, |refusal| {
		json!({
			"status": refusal.status.as_u16(),
			"retryAfter": refusal.headers.get("retry-after").and_then(|value| value.to_str().ok()),
		})
	})
}

/// The shared state of the app's process: one limiter, its tickets, limit log and quota.
struct Process {
	public_mode: bool,
	tickets: Tickets,
	trusted: TrustedProxies,
	limiter: RateLimiter,
	quota: ProxyQuota,
	log: LimitLog,
	lines: Arc<Mutex<Vec<String>>>,
	handles: Vec<Option<StreamSlot>>,
}

impl Process {
	fn new(env: &GateEnv, shards: usize) -> Result<Self, Box<dyn std::error::Error>> {
		let lines = Arc::new(Mutex::new(Vec::<String>::new()));
		let sink = Arc::clone(&lines);

		Ok(Self {
			public_mode: env.public,
			tickets: Tickets::new(&keyset(&keysets()?, "primary")?),
			trusted: TrustedProxies::from_entries(&env.trust_proxy)?,
			limiter: RateLimiter::with_caps(MAX_BUCKETS, MAX_BUCKETS_PER_GROUP, shards, START_MS),
			quota: ProxyQuota::new(env.proxy_daily_bytes, START_MS),
			log: LimitLog::new(move |line| lines_of(&sink).push(line.to_owned())),
			lines,
			handles: Vec::new(),
		})
	}

	/// Runs `step` and returns its result as the generator recorded it.
	fn run(&mut self, step: &Step) -> Result<Value, String> {
		let now = step.now_ms;
		let client_ip = self.trusted.client_ip(
			step.peer.as_deref().unwrap_or(""),
			step.headers.get("x-forwarded-for").map(String::as_str),
		);
		let ticket = step.headers.get(TICKET_HEADER).map(String::as_str);
		let subject = step.subject.as_deref().unwrap_or("");

		let result = match step.kind.as_str() {
			"anonymous" => {
				let request = AnonymousRequest {
					path: step.path.as_deref().unwrap_or("/"),
					user_id: step.user.as_deref(),
					client_ip: &client_ip,
					ticket,
				};
				let denial = anonymous_budget_denial(
					&request,
					self.public_mode,
					&self.limiter,
					&self.tickets,
					now,
				);
				status_of(denial.as_ref())
			}
			"proxyGate" => {
				let gate = Gate {
					public_mode: self.public_mode,
					limiter: &self.limiter,
					tickets: &self.tickets,
					log: &self.log,
				};
				let caller = Caller {
					user_id: step.user.as_deref(),
					client_ip: &client_ip,
					ticket,
				};
				status_of(gate.proxy_gate(&caller, now).as_ref())
			}
			"slot" => {
				match self
					.quota
					.stream_slot(subject, step.media.unwrap_or(false), &self.log, now)
				{
					Err(refusal) => status_of(Some(&refusal)),
					Ok(None) => json!("none"),
					Ok(Some(slot)) => {
						self.handles.push(Some(slot));
						json!({ "handle": self.handles.len() - 1 })
					}
				}
			}
			"release" => {
				// Releasing twice is a no-op, as the app's release callback is.
				drop(
					self.handles
						.get_mut(step.handle.unwrap_or(0))
						.and_then(Option::take),
				);
				Value::Null
			}
			"count" => {
				let (bytes, limit) = (&self.quota.bytes, self.quota.daily_limit);

				if let Some(warning) = bytes.count(subject, step.bytes.unwrap_or(0), limit, now) {
					lines_of(&self.lines).push(warning.to_string());
				}

				json!(bytes.retry_after(subject, limit, now))
			}
			other => return Err(format!("unknown step {other}")),
		};

		Ok(result)
	}
}

fn lines_of(lines: &Mutex<Vec<String>>) -> std::sync::MutexGuard<'_, Vec<String>> {
	lines.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The app's anonymous budget, proxy gate, stream slots and daily bytes, one ordered sequence on
/// shared state, with the log lines each step wrote.
fn replay_gate(shards: usize) -> TestResult {
	let fixture: Fixture = fixture("limits")?;
	let gate = &fixture.gate;
	let mut process = Process::new(&gate.env, shards)?;

	assert_eq!(
		process
			.tickets
			.sign("DLOQOUWmRpI", "198.51.100.9", START_MS),
		gate.ticket
	);

	for (index, step) in gate.steps.iter().enumerate() {
		assert_eq!(step.now_ms, START_MS + step.at);
		lines_of(&process.lines).clear();

		let result = process.run(step)?;
		let context = format!(
			"step {index}: {} at {} ({:?} {:?})",
			step.kind, step.at, step.path, step.peer
		);
		assert_eq!(result, step.result, "{context}");
		assert_eq!(*lines_of(&process.lines), step.logs, "{context}");
	}

	Ok(())
}

#[test]
fn the_gate_sequence_replays_exactly() -> TestResult {
	replay_gate(1)
}

#[test]
fn the_gate_sequence_replays_sharded() -> TestResult {
	replay_gate(16)
}
