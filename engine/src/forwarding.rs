//! Small pieces the front door's routes share: a constant-time comparison for secrets, the loopback
//! check of `/metrics`, and how Node prints a peer. The client address itself and the
//! `SOUSVIDE_TRUST_PROXY` rules are the library's ([`sousvide_engine::net::client_addr`]), which the
//! media and image routes use too.

use std::net::IpAddr;

use sha2::{Digest, Sha256};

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
