use std::net::IpAddr;

use http::{HeaderMap, HeaderValue, StatusCode};
use serde::Deserialize;
use sousvide_engine::net::client_addr::{
	TrustedProxies, closed_status, ip_key, ip_key48, peer_string, subject_group, subject_key,
};

use crate::{TestResult, fixture};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Fixture {
	client_ip: Vec<ClientIpCase>,
	keys: Vec<KeyCase>,
	closed: Vec<ClosedCase>,
}

#[derive(Deserialize)]
struct ClientIpCase {
	trusted: Vec<String>,
	peer: String,
	forwarded: Option<String>,
	client: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeyCase {
	address: String,
	ip_key: String,
	ip_key48: String,
	subject_key: String,
	subject_group: String,
	user_subject_key: String,
	user_subject_group: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClosedCase {
	name: String,
	is_prerendered: bool,
	aborted: bool,
	address_known: bool,
	status: Option<u16>,
}

#[test]
fn the_client_address_walks_x_forwarded_for_like_the_app() -> TestResult {
	let fixture: Fixture = fixture("client-address")?;

	for case in &fixture.client_ip {
		let trusted = TrustedProxies::from_entries(&case.trusted)?;
		let client = trusted.client_ip(&case.peer, case.forwarded.as_deref());
		assert_eq!(
			client, case.client,
			"{:?} peer {} XFF {:?}",
			case.trusted, case.peer, case.forwarded
		);

		// The same through a socket address and a header map, the way a server calls it.
		let peer: IpAddr = case.peer.parse()?;
		assert_eq!(peer_string(peer), case.peer);

		let mut headers = HeaderMap::new();
		if let Some(forwarded) = &case.forwarded {
			headers.insert("x-forwarded-for", HeaderValue::from_str(forwarded)?);
		}
		assert_eq!(
			trusted.client_ip_of(peer, &headers),
			case.client,
			"{:?} via headers",
			case.forwarded
		);
	}

	Ok(())
}

#[test]
fn limiter_keys_match() -> TestResult {
	let fixture: Fixture = fixture("client-address")?;

	for case in &fixture.keys {
		assert_eq!(ip_key(&case.address), case.ip_key, "{}", case.address);
		assert_eq!(ip_key48(&case.address), case.ip_key48, "{}", case.address);
		assert_eq!(
			subject_key(None, &case.address),
			case.subject_key,
			"{}",
			case.address
		);
		assert_eq!(
			subject_group(None, &case.address),
			case.subject_group,
			"{}",
			case.address
		);
		assert_eq!(
			subject_key(Some("alice"), &case.address),
			case.user_subject_key,
			"{}",
			case.address
		);
		assert_eq!(
			subject_group(Some("alice"), &case.address),
			case.user_subject_group,
			"{}",
			case.address
		);
	}

	Ok(())
}

#[test]
fn closed_requests_answer_499() -> TestResult {
	let fixture: Fixture = fixture("client-address")?;

	for case in &fixture.closed {
		let status = closed_status(case.is_prerendered, case.aborted, case.address_known);
		assert_eq!(
			status.map(|status| status.as_u16()),
			case.status,
			"{}",
			case.name
		);
	}

	assert_eq!(
		closed_status(false, true, false),
		Some(StatusCode::from_u16(499)?)
	);

	Ok(())
}
