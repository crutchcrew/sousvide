//! The client address and the keys derived from it, ported from `clientIp`, `ipKey`, `ipKey48`,
//! `clientKey`, `subjectKey` and `subjectGroup` in `server/limits.ts`, the trusted-proxy list of
//! `server/config.ts`, and `closedResponse` in `server/client-address.ts`.
//!
//! The TypeScript side works on strings, and so does this module: the client address is the
//! socket peer or an `X-Forwarded-For` hop exactly as written, and the keys are computed from that
//! text. This matters because the client key is signed into playback tickets that Bun mints and the
//! engine verifies, and because the engine forwards the address it settles on to Bun in
//! `X-Forwarded-For`, where Bun derives its own keys from it.
//!
//! Trust matching follows Bun's `node:net` `BlockList`, as measured on Bun 1.4.5: every address and
//! rule lives in IPv6 space (IPv4 as `::ffff:a.b.c.d`), an IPv6 zone id is ignored, and host bits in
//! a rule's network are masked off.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use http::{HeaderMap, StatusCode};

use crate::js;

/// `isIP`: 4 or 6 for an address `node:net` accepts, 0 otherwise. IPv4 takes no leading zeros; an
/// IPv6 address may carry a non-empty zone id (`%[0-9A-Za-z.:-]+`).
#[must_use]
pub fn ip_version(address: &str) -> u8 {
	if parse_v4(address).is_some() {
		return 4;
	}

	if parse_v6(address).is_some() { 6 } else { 0 }
}

fn parse_v4(address: &str) -> Option<Ipv4Addr> {
	// Rust's parser already refuses leading zeros, as `isIP` does.
	address.parse().ok()
}

/// An IPv6 address without its zone id, if the text is one.
fn parse_v6(address: &str) -> Option<Ipv6Addr> {
	let (host, zone) = match address.split_once('%') {
		Some((host, zone)) => (host, Some(zone)),
		None => (address, None),
	};

	let zone_ok = zone.is_none_or(|zone| {
		!zone.is_empty()
			&& zone
				.bytes()
				.all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b':'))
	});

	if !zone_ok {
		return None;
	}

	host.parse().ok()
}

/// An address as a point in IPv6 space, the way `BlockList` compares it.
fn as_v6_bits(address: &str) -> Option<u128> {
	if let Some(v4) = parse_v4(address) {
		return Some(u128::from(v4.to_ipv6_mapped()));
	}

	parse_v6(address).map(u128::from)
}

/// A trusted-proxy entry that doesn't parse.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InvalidTrustedProxy {
	/// The entry as written.
	pub entry: String,
}

impl std::fmt::Display for InvalidTrustedProxy {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		write!(f, "SOUSVIDE_TRUST_PROXY: invalid entry {:?}", self.entry)
	}
}

impl std::error::Error for InvalidTrustedProxy {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Rule {
	network: u128,
	mask: u128,
}

/// The proxies whose `X-Forwarded-For` is believed (`SOUSVIDE_TRUST_PROXY`).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrustedProxies {
	rules: Vec<Rule>,
	entries: Vec<String>,
}

fn prefix_mask(prefix: u32) -> u128 {
	if prefix == 0 {
		0
	} else {
		u128::MAX << (128 - prefix)
	}
}

/// The entries of a `SOUSVIDE_TRUST_PROXY` value as `config.ts`'s `commaSeparated` splits it: on
/// commas, each trimmed (`String.trim`), empty ones dropped.
#[must_use]
pub fn env_entries(value: &str) -> Vec<&str> {
	value
		.split(',')
		.map(js::trim)
		.filter(|entry| !entry.is_empty())
		.collect()
}

impl TrustedProxies {
	/// Parses `SOUSVIDE_TRUST_PROXY`: comma-separated, each entry trimmed and empty ones dropped;
	/// an IPv4 or IPv6 address (no zone id) or a CIDR whose prefix is a plain decimal within the
	/// family's width. The app answers an invalid value by failing in production and ignoring it
	/// otherwise; that choice belongs to the config layer.
	pub fn parse_env(value: Option<&str>) -> Result<Self, InvalidTrustedProxy> {
		Self::from_entries(&env_entries(value.unwrap_or("")))
	}

	/// The list from entries that are already split.
	pub fn from_entries<S: AsRef<str>>(entries: &[S]) -> Result<Self, InvalidTrustedProxy> {
		let mut rules = Vec::with_capacity(entries.len());

		for entry in entries {
			let entry = entry.as_ref();
			let rule = parse_rule(entry).ok_or_else(|| InvalidTrustedProxy {
				entry: entry.to_owned(),
			})?;
			rules.push(rule);
		}

		Ok(Self {
			rules,
			entries: entries
				.iter()
				.map(|entry| entry.as_ref().to_owned())
				.collect(),
		})
	}

	/// The entries as configured.
	#[must_use]
	pub fn entries(&self) -> &[String] {
		&self.entries
	}

	/// Whether no proxy is trusted.
	#[must_use]
	pub fn is_empty(&self) -> bool {
		self.rules.is_empty()
	}

	/// `isTrusted`: whether `address` is an IP address inside one of the rules.
	#[must_use]
	pub fn is_trusted(&self, address: &str) -> bool {
		as_v6_bits(address).is_some_and(|bits| {
			self.rules
				.iter()
				.any(|rule| bits & rule.mask == rule.network)
		})
	}

	/// `clientIp`: the address to rate-limit by. The socket `peer`, or, when the peer is a trusted
	/// proxy, the nearest `X-Forwarded-For` hop from the right that isn't itself trusted, so a client
	/// can't spoof the header by prepending addresses of its own. A hop that isn't an IP address
	/// ends the walk at the peer. `forwarded_for` is the header's value, several headers joined with
	/// `, `.
	#[must_use]
	pub fn client_ip(&self, peer: &str, forwarded_for: Option<&str>) -> String {
		if !self.is_trusted(peer) {
			return peer.to_owned();
		}

		let hops = forwarded_for
			.unwrap_or("")
			.split(',')
			.map(js::trim)
			.filter(|hop| !hop.is_empty());

		for hop in hops.rev() {
			if ip_version(hop) == 0 {
				return peer.to_owned();
			}

			if !self.is_trusted(hop) {
				return hop.to_owned();
			}
		}

		peer.to_owned()
	}

	/// [`client_ip`](Self::client_ip) for a request: the peer as the socket reports it and the
	/// request's `X-Forwarded-For` headers.
	#[must_use]
	pub fn client_ip_of(&self, peer: IpAddr, headers: &HeaderMap) -> String {
		self.client_ip_for(&peer_string(peer), headers)
	}

	/// [`client_ip`](Self::client_ip) for a request whose peer is already text (as Node prints it).
	/// Repeated `X-Forwarded-For` headers are joined with `, ` and read as Latin-1, as
	/// `Headers.get` reads them, so a non-ASCII byte makes its hop invalid rather than vanish.
	#[must_use]
	pub fn client_ip_for(&self, peer: &str, headers: &HeaderMap) -> String {
		self.client_ip(peer, js::header(headers, "x-forwarded-for").as_deref())
	}
}

/// The peer as Node and Bun print `remoteAddress`: an IPv4 client of a dual-stack socket as
/// `::ffff:a.b.c.d`, IPv6 in the compressed lowercase form.
#[must_use]
pub fn peer_string(peer: IpAddr) -> String {
	peer.to_string()
}

fn parse_rule(entry: &str) -> Option<Rule> {
	let (address, prefix) = match entry.split_once('/') {
		Some((address, prefix)) => (address, Some(prefix)),
		None => (entry, None),
	};

	// The config schema takes no zone id in a rule.
	if address.contains('%') {
		return None;
	}

	let (bits, width) = match (parse_v4(address), parse_v6(address)) {
		(Some(v4), _) => (u128::from(v4.to_ipv6_mapped()), 32),
		(None, Some(v6)) => (u128::from(v6), 128),
		(None, None) => return None,
	};

	let prefix = match prefix {
		None => width,
		Some(text) => {
			let plain = text == "0"
				|| (!text.starts_with('0')
					&& !text.is_empty()
					&& text.bytes().all(|byte| byte.is_ascii_digit()));
			let value: u32 = if plain {
				text.parse().ok()?
			} else {
				return None;
			};

			if value > width {
				return None;
			}

			value
		}
	};

	// An IPv4 rule covers its addresses inside `::ffff:0:0/96`.
	let mask = prefix_mask(prefix + (128 - width));

	Some(Rule {
		network: bits & mask,
		mask,
	})
}

/// The 8 groups of an IPv6 address, the way the app gets them from `new URL('http://[…]')`.
fn groups_of(address: &str) -> Option<[u16; 8]> {
	if ip_version(address) != 6 {
		return None;
	}

	parse_v6(address).map(|v6| v6.segments())
}

fn mapped_v4(groups: [u16; 8]) -> Option<String> {
	if groups[..5].iter().any(|group| *group != 0) || groups[5] != 0xFFFF {
		return None;
	}

	let [hi_a, hi_b] = groups[6].to_be_bytes();
	let [lo_a, lo_b] = groups[7].to_be_bytes();

	Some(format!("{hi_a}.{hi_b}.{lo_a}.{lo_b}"))
}

fn join_groups(groups: &[u16]) -> String {
	groups
		.iter()
		.map(|group| format!("{group:x}"))
		.collect::<Vec<_>>()
		.join(":")
}

/// `ipKey`: IPv4 (including IPv4-mapped IPv6) per address, IPv6 per /64 (`2001:db8:0:1::/64`).
/// Anything that isn't an IPv6 address comes back as it is.
#[must_use]
pub fn ip_key(address: &str) -> String {
	if ip_version(address) != 6 {
		return address.to_owned();
	}

	match groups_of(address) {
		None => address.to_lowercase(),
		Some(groups) => {
			mapped_v4(groups).unwrap_or_else(|| format!("{}::/64", join_groups(&groups[..4])))
		}
	}
}

/// `ipKey48`: the /48 of an IPv6 address (`2001:db8:0::/48`), [`ip_key`] for anything else.
#[must_use]
pub fn ip_key48(address: &str) -> String {
	match groups_of(address) {
		Some(groups) if mapped_v4(groups).is_none() => {
			format!("{}::/48", join_groups(&groups[..3]))
		}
		_ => ip_key(address),
	}
}

/// `clientKey`: the client address canonicalized by [`ip_key`]. Tickets are bound to it.
#[must_use]
pub fn client_key(client_ip: &str) -> String {
	ip_key(client_ip)
}

/// `subjectKey`: who a request counts against, `user:<id>` or `ip:<client key>`.
#[must_use]
pub fn subject_key(user_id: Option<&str>, client_ip: &str) -> String {
	match user_id {
		Some(id) => format!("user:{id}"),
		None => format!("ip:{}", ip_key(client_ip)),
	}
}

/// `subjectGroup`: the limiter group of a request, its user or its client's /48 (IPv4 address).
#[must_use]
pub fn subject_group(user_id: Option<&str>, client_ip: &str) -> String {
	match user_id {
		Some(id) => format!("user:{id}"),
		None => format!("ip:{}", ip_key48(client_ip)),
	}
}

/// `closedResponse`: 499 for a request whose client closed the connection before it was served and
/// left no address (nginx's "client closed request", seen only by the request metrics), otherwise
/// `None`. A prerendered page has no address by design and is never closed this way; an open
/// request without an address is a bug and must fail where its limits read the address.
#[must_use]
pub fn closed_status(prerendered: bool, aborted: bool, peer_known: bool) -> Option<StatusCode> {
	(!prerendered && aborted && !peer_known)
		.then(|| StatusCode::from_u16(499).unwrap_or(StatusCode::BAD_REQUEST))
}

#[cfg(test)]
mod tests {
	use http::HeaderValue;

	use super::*;

	fn headers(values: &[&[u8]]) -> HeaderMap {
		let mut map = HeaderMap::new();

		for value in values {
			map.append(
				"x-forwarded-for",
				HeaderValue::from_bytes(value).unwrap_or_else(|e| panic!("{e}")),
			);
		}

		map
	}

	#[test]
	fn requests_join_repeated_headers_and_read_them_as_latin_1() {
		let trusted =
			TrustedProxies::parse_env(Some("10.0.0.0/8")).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			trusted.client_ip_for("10.0.0.1", &headers(&[b"6.6.6.6", b"9.9.9.9, 10.1.1.1"])),
			"9.9.9.9"
		);
		// A hop with a byte outside ASCII is not an address: the walk stops at the peer, as in Bun,
		// instead of skipping the header and believing the one before it
		assert_eq!(
			trusted.client_ip_for("10.0.0.1", &headers(&[b"9.9.9.9", b"\xe9"])),
			"10.0.0.1"
		);
		assert_eq!(
			trusted.client_ip_for("10.0.0.1", &HeaderMap::new()),
			"10.0.0.1"
		);
	}

	#[test]
	fn zones_follow_is_ip() {
		let trusted =
			TrustedProxies::parse_env(Some("10.0.0.0/8")).unwrap_or_else(|e| panic!("{e}"));

		assert_eq!(
			trusted.client_ip_for("10.0.0.1", &headers(&[b"fe80::1%eth0"])),
			"fe80::1%eth0"
		);
		// `isIP` takes only `[0-9A-Za-z.:-]` in a zone id
		assert_eq!(
			trusted.client_ip_for("10.0.0.1", &headers(&[b"fe80::1%e$h0"])),
			"10.0.0.1"
		);
	}

	#[test]
	fn env_entries_split_like_comma_separated() {
		assert_eq!(env_entries(" 1.2.3.4 ,, ::1,\u{a0}"), ["1.2.3.4", "::1"]);
		assert!(TrustedProxies::parse_env(Some(" , ")).is_ok_and(|list| list.is_empty()));
	}
}
