use std::collections::HashMap;

use serde::Deserialize;
use sousvide_engine::auth::ticket::{
	TICKET_MAX_LIFETIME_SECONDS, TICKET_TTL_SECONDS, Tickets, ticket_expiry, ticket_video_id,
};

use crate::{TestResult, fixture, keyset};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
	keysets: HashMap<String, Vec<String>>,
	ttl_seconds: u64,
	max_lifetime_seconds: u64,
	signing: Vec<Case>,
	verify: Vec<Case>,
	renew: Vec<Case>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Case {
	#[serde(default)]
	name: String,
	keyset: String,
	now_ms: u64,
	ticket: Option<String>,
	video_id: Option<String>,
	client_key: String,
	valid: Option<bool>,
	renewed: Option<String>,
}

fn tickets(fixture: &Fixture, case: &Case) -> Result<Tickets, Box<dyn std::error::Error>> {
	Ok(Tickets::new(&keyset(&fixture.keysets, &case.keyset)?))
}

#[test]
fn constants_match() -> TestResult {
	let fixture: Fixture = fixture("tickets")?;

	assert_eq!(TICKET_TTL_SECONDS, fixture.ttl_seconds);
	assert_eq!(TICKET_MAX_LIFETIME_SECONDS, fixture.max_lifetime_seconds);

	Ok(())
}

#[test]
fn signing_matches() -> TestResult {
	let fixture: Fixture = fixture("tickets")?;

	for case in &fixture.signing {
		let video = case.video_id.as_deref().ok_or("no video")?;
		let ticket = tickets(&fixture, case)?.sign(video, &case.client_key, case.now_ms);
		assert_eq!(
			Some(&ticket),
			case.ticket.as_ref(),
			"{video} for {}",
			case.client_key
		);
		assert_eq!(ticket_video_id(&ticket), video);

		#[expect(
			clippy::cast_precision_loss,
			reason = "the expiry is a small whole number of seconds"
		)]
		let expected_expiry = (case.now_ms / 1000 + TICKET_TTL_SECONDS) as f64;
		assert!((ticket_expiry(&ticket) - expected_expiry).abs() < f64::EPSILON);
	}

	Ok(())
}

#[test]
fn verification_matches() -> TestResult {
	let fixture: Fixture = fixture("tickets")?;

	for case in &fixture.verify {
		let valid = tickets(&fixture, case)?.verify(
			case.ticket.as_deref(),
			case.video_id.as_deref(),
			&case.client_key,
			case.now_ms,
		);
		assert_eq!(Some(valid), case.valid, "{}", case.name);
	}

	Ok(())
}

#[test]
fn renewal_matches() -> TestResult {
	let fixture: Fixture = fixture("tickets")?;

	for case in &fixture.renew {
		let video = case.video_id.as_deref().ok_or("no video")?;
		let renewed = tickets(&fixture, case)?.renew(
			case.ticket.as_deref(),
			video,
			&case.client_key,
			case.now_ms,
		);
		assert_eq!(renewed, case.renewed, "{}", case.name);
	}

	Ok(())
}
