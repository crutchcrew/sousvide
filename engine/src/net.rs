//! Client addresses and the `SOUSVIDE_TRUST_PROXY` rules, ported from `clientIp` in
//! `packages/app/src/server/limits.ts`, plus a constant-time comparison for secrets.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

use sha2::{Digest, Sha256};

/// An address or network, held as IPv6 so IPv4 and IPv4-mapped IPv6 match each other, as Node's
/// `BlockList` does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Range {
	network: u128,
	prefix: u32,
}

impl Range {
	fn new(address: IpAddr, prefix: u32) -> Self {
		let prefix = match address {
			IpAddr::V4(_) => 96 + prefix,
			IpAddr::V6(_) => prefix,
		};

		Self {
			network: mapped(address) & mask(prefix),
			prefix,
		}
	}

	fn contains(self, address: IpAddr) -> bool {
		mapped(address) & mask(self.prefix) == self.network
	}
}

fn mapped(address: IpAddr) -> u128 {
	match address {
		IpAddr::V4(v4) => u128::from(v4.to_ipv6_mapped()),
		IpAddr::V6(v6) => u128::from(v6),
	}
}

fn mask(prefix: u32) -> u128 {
	u128::MAX.checked_shl(128 - prefix).unwrap_or(0)
}

/// The trusted proxies of `SOUSVIDE_TRUST_PROXY`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct TrustList(Vec<Range>);

impl TrustList {
	pub fn push(&mut self, range: Range) {
		self.0.push(range);
	}

	#[cfg(test)]
	#[must_use]
	pub fn is_empty(&self) -> bool {
		self.0.is_empty()
	}

	/// Whether `address` is an IP address inside one of the trusted ranges (`isTrusted`).
	#[must_use]
	pub fn trusts(&self, address: &str) -> bool {
		parse_ip(address).is_some_and(|ip| self.0.iter().any(|range| range.contains(ip)))
	}
}

/// One `SOUSVIDE_TRUST_PROXY` entry as `config.ts` accepts it: an IPv4 or IPv6 address (without a
/// zone), or one with a `/prefix` written without leading zeros.
#[must_use]
pub fn parse_trusted_proxy(entry: &str) -> Option<Range> {
	let parts: Vec<&str> = entry.split('/').collect();

	match parts.as_slice() {
		[address] => {
			let ip = parse_plain_ip(address)?;
			Some(Range::new(ip, if ip.is_ipv4() { 32 } else { 128 }))
		}
		[address, prefix] => {
			let ip = parse_plain_ip(address)?;
			let well_formed = *prefix == "0"
				|| (!prefix.is_empty()
					&& !prefix.starts_with('0')
					&& prefix.bytes().all(|byte| byte.is_ascii_digit()));
			let bits: u32 = prefix.parse().ok().filter(|_| well_formed)?;
			let max = if ip.is_ipv4() { 32 } else { 128 };

			(bits <= max).then(|| Range::new(ip, bits))
		}
		_ => None,
	}
}

fn parse_plain_ip(text: &str) -> Option<IpAddr> {
	text.parse::<Ipv4Addr>()
		.map(IpAddr::V4)
		.or_else(|_| text.parse::<Ipv6Addr>().map(IpAddr::V6))
		.ok()
}

/// Node's `isIP`: also accepts an IPv6 address with a `%zone`, which only names an interface.
#[must_use]
pub fn parse_ip(text: &str) -> Option<IpAddr> {
	parse_plain_ip(text).or_else(|| {
		let (address, zone) = text.split_once('%')?;
		let ip = address.parse::<Ipv6Addr>().ok()?;

		(!zone.is_empty()).then_some(IpAddr::V6(ip))
	})
}

/// The address to treat as the client: the socket peer, or, when the peer is a trusted proxy, the
/// nearest `X-Forwarded-For` hop that isn't itself trusted. Reading from the right means a client
/// can't spoof the header by prepending addresses of its own. `forwarded_for` is every
/// `X-Forwarded-For` value joined with `, `, as `Headers.get` joins them.
#[must_use]
pub fn client_ip<'a>(
	peer: &'a str,
	forwarded_for: Option<&'a str>,
	trusted: &TrustList,
) -> &'a str {
	if !trusted.trusts(peer) {
		return peer;
	}

	let hops: Vec<&str> = forwarded_for
		.unwrap_or("")
		.split(',')
		.map(str::trim)
		.filter(|hop| !hop.is_empty())
		.collect();

	for hop in hops.iter().rev() {
		if parse_ip(hop).is_none() {
			return peer;
		}

		if !trusted.trusts(hop) {
			return hop;
		}
	}

	peer
}

/// Compares two secrets in time that doesn't depend on where they differ (`constantTimeEqual`).
#[must_use]
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
	let left = Sha256::digest(a);
	let right = Sha256::digest(b);

	left.iter()
		.zip(right.iter())
		.fold(0_u8, |difference, (x, y)| difference | (x ^ y))
		== 0
}

/// Whether a peer is the loopback interface, as `src/pages/metrics.ts` lists it.
#[must_use]
pub fn is_loopback_peer(peer: &str) -> bool {
	matches!(peer, "127.0.0.1" | "::1" | "::ffff:127.0.0.1")
}

/// How Node prints a socket peer: IPv4 as dotted quad, IPv6 (IPv4-mapped included) in its
/// compressed form.
#[must_use]
pub fn peer_text(ip: IpAddr) -> String {
	match ip {
		IpAddr::V4(v4) => v4.to_string(),
		IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
			Some(v4) => format!("::ffff:{v4}"),
			None => v6.to_string(),
		},
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	fn list(entries: &[&str]) -> TrustList {
		let mut list = TrustList::default();

		for entry in entries {
			list.push(parse_trusted_proxy(entry).unwrap_or_else(|| panic!("{entry}")));
		}

		list
	}

	// The cases of `describe('clientIp')` in `src/server/limits.spec.ts`
	#[test]
	fn uses_the_socket_address_without_a_trusted_proxy() {
		assert_eq!(client_ip("1.2.3.4", Some("9.9.9.9"), &list(&[])), "1.2.3.4");
	}

	#[test]
	fn ignores_x_forwarded_for_from_an_untrusted_peer() {
		assert_eq!(
			client_ip("1.2.3.4", Some("9.9.9.9"), &list(&["10.0.0.1"])),
			"1.2.3.4"
		);
	}

	#[test]
	fn reads_the_forwarded_client_when_the_peer_is_trusted() {
		assert_eq!(
			client_ip("10.0.0.1", Some("9.9.9.9"), &list(&["10.0.0.1"])),
			"9.9.9.9"
		);
	}

	#[test]
	fn takes_the_first_untrusted_hop_from_the_right() {
		assert_eq!(
			client_ip(
				"10.0.0.2",
				Some("6.6.6.6, 9.9.9.9, 10.1.1.1"),
				&list(&["10.0.0.0/8"])
			),
			"9.9.9.9"
		);
	}

	#[test]
	fn falls_back_to_the_peer_on_a_missing_or_malformed_header() {
		assert_eq!(
			client_ip("10.0.0.1", None, &list(&["10.0.0.0/8"])),
			"10.0.0.1"
		);
		assert_eq!(
			client_ip("10.0.0.1", Some("garbage"), &list(&["10.0.0.0/8"])),
			"10.0.0.1"
		);
	}

	#[test]
	fn handles_ipv6_and_mapped_ipv4() {
		assert_eq!(
			client_ip("::1", Some("2001:db8::5"), &list(&["::1"])),
			"2001:db8::5"
		);
		assert_eq!(
			client_ip("fd12::1", Some("9.9.9.9"), &list(&["fd00::/8"])),
			"9.9.9.9"
		);
		assert_eq!(
			client_ip("::ffff:10.0.0.1", Some("9.9.9.9"), &list(&["10.0.0.0/8"])),
			"9.9.9.9"
		);
	}

	#[test]
	fn returns_the_peer_when_every_hop_is_trusted() {
		assert_eq!(
			client_ip("10.0.0.1", Some("10.0.0.5"), &list(&["10.0.0.0/8"])),
			"10.0.0.1"
		);
	}

	#[test]
	fn parses_trusted_proxies_like_config_ts() {
		for valid in [
			"127.0.0.1",
			"2001:db8::1",
			"10.0.0.0/8",
			"2001:db8::/64",
			"0.0.0.0/0",
			"::/0",
		] {
			assert!(parse_trusted_proxy(valid).is_some(), "{valid}");
		}

		for invalid in [
			"10.0.0.0/33",
			"2001:db8::/129",
			"10.0.0.0/08",
			"fe80::1%eth0",
			"fe80::1%eth0/64",
			"1.2.3.4/",
			"1.2.3.4/8/8",
			"bad",
			"01.2.3.4",
		] {
			assert!(parse_trusted_proxy(invalid).is_none(), "{invalid}");
		}
	}

	#[test]
	fn is_ip_accepts_zones_like_node() {
		assert!(parse_ip("fe80::1%eth0").is_some());
		assert!(parse_ip("1.2.3.4%eth0").is_none());
		assert!(parse_ip("1.2.3.4:80").is_none());
	}

	#[test]
	fn compares_secrets() {
		assert!(constant_time_eq(b"Bearer abc", b"Bearer abc"));
		assert!(!constant_time_eq(b"Bearer abc", b"Bearer abd"));
		assert!(!constant_time_eq(b"", b"x"));
	}

	#[test]
	fn prints_peers_like_node() {
		assert_eq!(
			peer_text("127.0.0.1".parse().unwrap_or_else(|_| panic!())),
			"127.0.0.1"
		);
		assert_eq!(
			peer_text("::ffff:10.0.0.1".parse().unwrap_or_else(|_| panic!())),
			"::ffff:10.0.0.1"
		);
		assert_eq!(peer_text("::1".parse().unwrap_or_else(|_| panic!())), "::1");
	}
}
