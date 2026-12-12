//! The engine's own Prometheus series, in the format `packages/app/src/server/metrics.ts` renders,
//! and the merge of those series into the child's exposition.
//!
//! Names are prefixed with `sousvide_` like the TS registry's. The HTTP series keep the names and
//! labels the middleware uses (`sousvide_http_requests_total{method,route,status}` and
//! `sousvide_http_request_duration_seconds{route}`), so dashboards see engine-served routes beside
//! the child's.

use std::fmt::Write as _;
use std::sync::Mutex;

/// The default histogram buckets of `metrics.ts`.
pub const DURATION_BUCKETS: [f64; 11] = [
	0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0,
];

pub const HTTP_REQUESTS: &str = "sousvide_http_requests_total";
pub const HTTP_DURATION: &str = "sousvide_http_request_duration_seconds";
pub const CHILD_RESTARTS: &str = "sousvide_engine_child_restarts_total";
pub const CHILD_UP: &str = "sousvide_engine_child_up";
pub const PROXY_ERRORS: &str = "sousvide_engine_proxy_errors_total";
pub const IN_FLIGHT: &str = "sousvide_engine_in_flight_requests";
/// `proxy.ts`'s byte counter; with the `proxy` feature the engine relays (and counts) most of them.
pub const PROXY_BYTES: &str = "sousvide_proxy_bytes_total";
/// `proxy.ts`'s open media streams.
pub const PROXY_STREAMS: &str = "sousvide_proxy_streams";
pub const LIVENESS_FAILURES: &str = "sousvide_engine_child_liveness_failures_total";
pub const CHILD_HANGS: &str = "sousvide_engine_child_hangs_total";
/// `db/index.ts`'s file size gauges. With the `migrations` feature the engine owns the database and
/// reports them; Bun then leaves them unset, so the merged exposition has each sample once.
pub const SQLITE_BYTES: &str = "sousvide_sqlite_bytes";
pub const SQLITE_WAL_BYTES: &str = "sousvide_sqlite_wal_bytes";
/// `runner.ts`'s job series, labelled `job`. Bun's registry has the jobs it still runs, the engine's
/// the jobs it took over, so the merged exposition has each job once.
pub const JOB_RUNS: &str = "sousvide_job_runs_total";
pub const JOB_FAILURES: &str = "sousvide_job_failures_total";
pub const JOB_CONSECUTIVE_FAILURES: &str = "sousvide_job_consecutive_failures";
pub const JOB_LAST_DURATION: &str = "sousvide_job_last_duration_seconds";
pub const JOB_RUNNING: &str = "sousvide_job_running";
/// `prune-cache.ts`'s counter, for the engine's `cache-prune` job (reported through `JobReport`).
pub const CACHE_PRUNED_ROWS: &str = "sousvide_cache_pruned_rows_total";
/// Cache invalidations the web process didn't take at once, by `outcome` (`api::Undelivered`).
pub const INVALIDATIONS_UNDELIVERED: &str = "sousvide_engine_invalidations_undelivered_total";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
	Counter,
	Gauge,
	Histogram,
}

impl Kind {
	fn name(self) -> &'static str {
		match self {
			Self::Counter => "counter",
			Self::Gauge => "gauge",
			Self::Histogram => "histogram",
		}
	}
}

#[derive(Debug)]
struct Series {
	/// Sorted by name, as `metrics.ts` sorts them.
	labels: Vec<(String, String)>,
	value: f64,
	count: u64,
	buckets: Vec<u64>,
}

#[derive(Debug)]
struct Family {
	name: &'static str,
	help: &'static str,
	kind: Kind,
	bounds: &'static [f64],
	series: Vec<Series>,
}

impl Family {
	fn series(&mut self, labels: &[(&str, &str)]) -> &mut Series {
		let mut sorted: Vec<(String, String)> = labels
			.iter()
			.map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
			.collect();
		sorted.sort_by(|a, b| a.0.cmp(&b.0));

		let index = if let Some(index) = self
			.series
			.iter()
			.position(|series| series.labels == sorted)
		{
			index
		} else {
			self.series.push(Series {
				labels: sorted,
				value: 0.0,
				count: 0,
				buckets: vec![0; self.bounds.len()],
			});
			self.series.len() - 1
		};

		&mut self.series[index]
	}
}

/// Every family the engine exports: name, help, kind, histogram bounds.
const FAMILIES: [(&str, &str, Kind, &[f64]); 19] = [
	(
		HTTP_REQUESTS,
		"HTTP requests by route, method and status",
		Kind::Counter,
		&[],
	),
	(
		HTTP_DURATION,
		"HTTP response duration by route",
		Kind::Histogram,
		&DURATION_BUCKETS,
	),
	(
		CHILD_RESTARTS,
		"Times the engine restarted the Bun web process after it exited",
		Kind::Counter,
		&[],
	),
	(
		CHILD_UP,
		"Whether the Bun web process is accepting requests (1) or not (0)",
		Kind::Gauge,
		&[],
	),
	(
		PROXY_ERRORS,
		"Requests the engine answered itself because the web process could not (unavailable: starting or restarting; upstream: connection failed)",
		Kind::Counter,
		&[],
	),
	(
		IN_FLIGHT,
		"Requests the engine is serving now",
		Kind::Gauge,
		&[],
	),
	(
		PROXY_BYTES,
		"Proxy response bytes relayed to clients",
		Kind::Counter,
		&[],
	),
	(
		PROXY_STREAMS,
		"Concurrent videoplayback response streams",
		Kind::Gauge,
		&[],
	),
	(
		LIVENESS_FAILURES,
		"Liveness checks of the Bun web process that got no answer in time",
		Kind::Counter,
		&[],
	),
	(
		CHILD_HANGS,
		"Times the engine stopped the Bun web process because it stopped answering",
		Kind::Counter,
		&[],
	),
	(
		SQLITE_BYTES,
		"SQLite database file size in bytes",
		Kind::Gauge,
		&[],
	),
	(
		SQLITE_WAL_BYTES,
		"SQLite WAL file size in bytes",
		Kind::Gauge,
		&[],
	),
	(JOB_RUNS, "Job runs started", Kind::Counter, &[]),
	(JOB_FAILURES, "Failed job runs", Kind::Counter, &[]),
	(
		JOB_CONSECUTIVE_FAILURES,
		"Consecutive failed job runs",
		Kind::Gauge,
		&[],
	),
	(
		JOB_LAST_DURATION,
		"Duration of the last completed job run",
		Kind::Gauge,
		&[],
	),
	(
		JOB_RUNNING,
		"Whether a job is currently running",
		Kind::Gauge,
		&[],
	),
	(
		CACHE_PRUNED_ROWS,
		"Rows deleted by the cache pruning job, by table",
		Kind::Counter,
		&[],
	),
	(
		INVALIDATIONS_UNDELIVERED,
		"Cache invalidations the web process did not take on the first attempt, by outcome (retrying: queued for a retry; recovered: delivered by one; abandoned: given up)",
		Kind::Counter,
		&[],
	),
];

/// The engine's registry. Its families are fixed at construction.
#[derive(Debug)]
pub struct Metrics {
	families: Mutex<Vec<Family>>,
}

impl Default for Metrics {
	fn default() -> Self {
		Self::new()
	}
}

impl Metrics {
	#[must_use]
	pub fn new() -> Self {
		Self {
			families: Mutex::new(
				FAMILIES
					.iter()
					.map(|&(name, help, kind, bounds)| Family {
						name,
						help,
						kind,
						bounds,
						series: Vec::new(),
					})
					.collect(),
			),
		}
	}

	fn with_family(&self, name: &str, update: impl FnOnce(&mut Family)) {
		// A poisoned lock only means another request panicked mid-update; the numbers are still usable.
		let mut families = self
			.families
			.lock()
			.unwrap_or_else(std::sync::PoisonError::into_inner);

		if let Some(family) = families.iter_mut().find(|family| family.name == name) {
			update(family);
		}
	}

	/// Adds to a counter or gauge.
	pub fn inc(&self, name: &str, labels: &[(&str, &str)], value: f64) {
		if !value.is_finite() {
			return;
		}

		self.with_family(name, |family| {
			if family.kind == Kind::Counter && value < 0.0 {
				return;
			}

			family.series(labels).value += value;
		});
	}

	/// Sets a gauge.
	pub fn set(&self, name: &str, labels: &[(&str, &str)], value: f64) {
		if !value.is_finite() {
			return;
		}

		self.with_family(name, |family| family.series(labels).value = value);
	}

	/// Records one histogram observation.
	pub fn observe(&self, name: &str, labels: &[(&str, &str)], value: f64) {
		if !value.is_finite() || value < 0.0 {
			return;
		}

		self.with_family(name, |family| {
			let bounds = family.bounds;
			let series = family.series(labels);
			series.value += value;
			series.count += 1;

			for (index, bound) in bounds.iter().enumerate() {
				if value <= *bound {
					series.buckets[index] += 1;
				}
			}
		});
	}

	/// Prometheus text exposition format 0.0.4, line for line as `render()` in `metrics.ts` writes it.
	#[must_use]
	pub fn render(&self) -> String {
		let families = self
			.families
			.lock()
			.unwrap_or_else(std::sync::PoisonError::into_inner);
		let mut lines: Vec<String> = Vec::new();

		for family in families.iter() {
			lines.push(format!("# HELP {} {}", family.name, escape(family.help)));
			lines.push(format!("# TYPE {} {}", family.name, family.kind.name()));

			for series in &family.series {
				let labels = label_text(&series.labels);

				if family.kind != Kind::Histogram {
					lines.push(format!("{}{labels} {}", family.name, number(series.value)));
					continue;
				}

				for (index, bound) in family.bounds.iter().enumerate() {
					let mut with_le = series.labels.clone();
					with_le.push(("le".to_owned(), number(*bound)));
					lines.push(format!(
						"{}_bucket{} {}",
						family.name,
						label_text(&with_le),
						series.buckets[index]
					));
				}

				let mut with_inf = series.labels.clone();
				with_inf.push(("le".to_owned(), "+Inf".to_owned()));
				lines.push(format!(
					"{}_bucket{} {}",
					family.name,
					label_text(&with_inf),
					series.count
				));
				lines.push(format!(
					"{}_sum{labels} {}",
					family.name,
					number(series.value)
				));
				lines.push(format!("{}_count{labels} {}", family.name, series.count));
			}
		}

		format!("{}\n", lines.join("\n"))
	}
}

/// A number as JavaScript's `String(number)` prints the values these series hold.
fn number(value: f64) -> String {
	format!("{value}")
}

fn escape(value: &str) -> String {
	value.replace('\\', r"\\").replace('\n', r"\n")
}

fn label_text(labels: &[(String, String)]) -> String {
	if labels.is_empty() {
		return String::new();
	}

	let mut text = String::from("{");

	for (index, (name, value)) in labels.iter().enumerate() {
		if index > 0 {
			text.push(',');
		}

		let _ = write!(text, "{name}=\"{}\"", escape(value).replace('"', "\\\""));
	}

	text.push('}');
	text
}

/// One metric family of an exposition: its `# HELP`/`# TYPE` lines and its samples.
#[derive(Debug, Default)]
struct Block {
	name: String,
	header: Vec<String>,
	/// `(series, value)`: everything before a sample's last space, and its value.
	samples: Vec<(String, String)>,
}

fn blocks(text: &str) -> Vec<Block> {
	let mut blocks: Vec<Block> = Vec::new();

	for line in text.lines().filter(|line| !line.trim().is_empty()) {
		if let Some(rest) = line.strip_prefix("# HELP ") {
			let name = rest.split(' ').next().unwrap_or_default().to_owned();
			blocks.push(Block {
				name,
				header: vec![line.to_owned()],
				samples: Vec::new(),
			});
			continue;
		}

		if blocks.is_empty() {
			blocks.push(Block::default());
		}

		let block = blocks.last_mut();

		if let Some(block) = block {
			if line.starts_with('#') {
				block.header.push(line.to_owned());
			} else if let Some((series, value)) = line.rsplit_once(' ') {
				block.samples.push((series.to_owned(), value.to_owned()));
			} else {
				block.header.push(line.to_owned());
			}
		}
	}

	blocks
}

/// The child's exposition with the engine's series merged in. A family both define is written once,
/// with the engine's samples added to it (a series both have is summed), so the result never has the
/// duplicate `# TYPE` lines Prometheus rejects. Families only the engine has come last.
#[must_use]
pub fn merge(child: &str, engine: &str) -> String {
	let mut merged = blocks(child);

	for block in blocks(engine) {
		let Some(existing) = merged
			.iter_mut()
			.find(|existing| existing.name == block.name)
		else {
			merged.push(block);
			continue;
		};

		for (series, value) in block.samples {
			let same = existing
				.samples
				.iter_mut()
				.find(|(name, _)| *name == series);

			match same {
				Some((_, current)) => {
					let sum =
						current.parse::<f64>().unwrap_or(0.0) + value.parse::<f64>().unwrap_or(0.0);
					*current = number(sum);
				}
				None => existing.samples.push((series, value)),
			}
		}
	}

	let mut out = String::new();

	for block in merged {
		for line in block.header {
			out.push_str(&line);
			out.push('\n');
		}

		for (series, value) in block.samples {
			out.push_str(&series);
			out.push(' ');
			out.push_str(&value);
			out.push('\n');
		}
	}

	out
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn renders_like_metrics_ts() {
		let metrics = Metrics::new();
		metrics.inc(
			HTTP_REQUESTS,
			&[("route", "/healthz"), ("method", "GET"), ("status", "200")],
			1.0,
		);
		metrics.observe(HTTP_DURATION, &[("route", "/healthz")], 0.003);
		let text = metrics.render();

		assert!(text.starts_with(
			"# HELP sousvide_http_requests_total HTTP requests by route, method and status\n# TYPE sousvide_http_requests_total counter\nsousvide_http_requests_total{method=\"GET\",route=\"/healthz\",status=\"200\"} 1\n"
		));
		assert!(text.contains(
			"sousvide_http_request_duration_seconds_bucket{route=\"/healthz\",le=\"0.005\"} 1\n"
		));
		assert!(text.contains(
			"sousvide_http_request_duration_seconds_bucket{route=\"/healthz\",le=\"10\"} 1\n"
		));
		assert!(text.contains(
			"sousvide_http_request_duration_seconds_bucket{route=\"/healthz\",le=\"+Inf\"} 1\n"
		));
		assert!(
			text.contains("sousvide_http_request_duration_seconds_sum{route=\"/healthz\"} 0.003\n")
		);
		assert!(
			text.contains("sousvide_http_request_duration_seconds_count{route=\"/healthz\"} 1\n")
		);
		assert!(text.contains("# TYPE sousvide_engine_child_up gauge\n"));
		assert!(text.ends_with('\n'));
	}

	#[test]
	fn ignores_negative_counter_increments() {
		let metrics = Metrics::new();
		metrics.inc(CHILD_RESTARTS, &[], -1.0);
		metrics.inc(CHILD_RESTARTS, &[], 2.0);

		assert!(
			metrics
				.render()
				.contains("sousvide_engine_child_restarts_total 2\n")
		);
	}

	#[test]
	fn escapes_label_values() {
		let metrics = Metrics::new();
		metrics.inc(PROXY_ERRORS, &[("reason", "a\"b\\c\nd")], 1.0);

		assert!(metrics.render().contains(r#"{reason="a\"b\\c\nd"}"#));
	}

	#[test]
	fn merges_families_without_duplicate_type_lines() {
		let child = "# HELP sousvide_http_requests_total HTTP requests by route, method and status\n# TYPE sousvide_http_requests_total counter\nsousvide_http_requests_total{method=\"GET\",route=\"/\",status=\"200\"} 4\n# HELP sousvide_cache_hits_total Hits\n# TYPE sousvide_cache_hits_total counter\nsousvide_cache_hits_total 7\n";
		let engine = "# HELP sousvide_http_requests_total HTTP requests by route, method and status\n# TYPE sousvide_http_requests_total counter\nsousvide_http_requests_total{method=\"GET\",route=\"/healthz\",status=\"200\"} 2\nsousvide_http_requests_total{method=\"GET\",route=\"/\",status=\"200\"} 1\n# HELP sousvide_engine_child_up Up\n# TYPE sousvide_engine_child_up gauge\nsousvide_engine_child_up 1\n";

		assert_eq!(
			merge(child, engine),
			"# HELP sousvide_http_requests_total HTTP requests by route, method and status\n# TYPE sousvide_http_requests_total counter\nsousvide_http_requests_total{method=\"GET\",route=\"/\",status=\"200\"} 5\nsousvide_http_requests_total{method=\"GET\",route=\"/healthz\",status=\"200\"} 2\n# HELP sousvide_cache_hits_total Hits\n# TYPE sousvide_cache_hits_total counter\nsousvide_cache_hits_total 7\n# HELP sousvide_engine_child_up Up\n# TYPE sousvide_engine_child_up gauge\nsousvide_engine_child_up 1\n"
		);
	}

	#[test]
	fn merges_into_an_empty_child() {
		let metrics = Metrics::new();
		metrics.set(CHILD_UP, &[], 0.0);
		let engine = metrics.render();

		assert_eq!(merge("", &engine), engine);
	}
}
