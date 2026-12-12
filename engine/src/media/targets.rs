//! The hosts and paths the media routes relay to, ported from `ALLOWED_TARGETS`, `matchTarget`,
//! `isMedia` and `allowedRelayTarget` in `features/player/server/proxy.ts`. Checked 2026-10-06 against
//! VOD, SABR, live (`sq/N`) and captions. Only these host/path pairs are relayed, on the default
//! HTTPS port, and redirects are checked against the same table.

use url::Url;

/// One allowed host/path pair.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Rule {
	/// `*.googlevideo.com/videoplayback`, the only target that takes `POST` (the SABR request).
	Videoplayback,
	/// `*.googlevideo.com/videoplayback/…`: live `sq/N` segments, HLS segments and the 302s between
	/// `rr` hosts.
	VideoplaybackPath,
	/// `manifest.googlevideo.com/api/manifest/(dash|hls_variant|hls_playlist)/…`.
	Manifest,
	/// `(www.)youtube.com/api/timedtext`: captions.
	Timedtext,
}

impl Rule {
	/// Whether the rule allows `POST`.
	#[must_use]
	pub fn post(self) -> bool {
		self == Self::Videoplayback
	}
}

/// `/^([a-z0-9-]+\.)*googlevideo\.com$/`.
#[must_use]
pub fn is_googlevideo_host(host: &str) -> bool {
	let Some(labels) = host.strip_suffix("googlevideo.com") else {
		return false;
	};

	if labels.is_empty() {
		return true;
	}

	labels.strip_suffix('.').is_some_and(|labels| {
		labels.split('.').all(|label| {
			!label.is_empty()
				&& label
					.bytes()
					.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
		})
	})
}

fn hostname(url: &Url) -> &str {
	url.host_str().unwrap_or("")
}

/// `matchTarget`: the first rule `target` satisfies, for an `https:` URL on the default port.
#[must_use]
pub fn match_target(target: &Url) -> Option<Rule> {
	if target.scheme() != "https" || target.port().is_some() {
		return None;
	}

	let host = hostname(target);
	let path = target.path();

	if is_googlevideo_host(host) {
		if path == "/videoplayback" {
			return Some(Rule::Videoplayback);
		}

		if path
			.strip_prefix("/videoplayback/")
			.is_some_and(|rest| !rest.is_empty())
		{
			return Some(Rule::VideoplaybackPath);
		}
	}

	if host == "manifest.googlevideo.com"
		&& ["dash", "hls_variant", "hls_playlist"].iter().any(|kind| {
			path.strip_prefix("/api/manifest/")
				.and_then(|rest| rest.strip_prefix(kind))
				.is_some_and(|rest| rest.starts_with('/'))
		}) {
		return Some(Rule::Manifest);
	}

	((host == "youtube.com" || host == "www.youtube.com") && path == "/api/timedtext")
		.then_some(Rule::Timedtext)
}

/// `isMedia`: media bytes (as opposed to manifests and captions), the requests the stream cap and
/// the stream gauge count.
#[must_use]
pub fn is_media(target: &Url) -> bool {
	let path = target.path();

	is_googlevideo_host(hostname(target))
		&& path
			.strip_prefix("/videoplayback")
			.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
}

/// `allowedRelayTarget`: an allowed target, and with `media_only` (live, `AirPlay` and Invidious
/// segments) only a googlevideo media URL without credentials.
#[must_use]
pub fn allowed_relay_target(target: &Url, media_only: bool) -> bool {
	match_target(target).is_some()
		&& (!media_only
			|| (is_media(target)
				&& hostname(target).ends_with(".googlevideo.com")
				&& target.username().is_empty()
				&& target.password().is_none_or(str::is_empty)))
}

#[cfg(test)]
mod tests {
	use super::*;

	fn url(text: &str) -> Url {
		Url::parse(text).unwrap_or_else(|e| panic!("{text}: {e}"))
	}

	#[test]
	fn matches_only_the_allowed_pairs() {
		let cases = [
			(
				"https://rr1---sn-x.googlevideo.com/videoplayback",
				Some(Rule::Videoplayback),
			),
			(
				"https://googlevideo.com/videoplayback",
				Some(Rule::Videoplayback),
			),
			(
				"https://a.b.googlevideo.com/videoplayback/id/1/sq/3",
				Some(Rule::VideoplaybackPath),
			),
			("https://rr1.googlevideo.com/videoplayback/", None),
			("https://rr1.googlevideo.com/videoplaybackx", None),
			(
				"https://manifest.googlevideo.com/api/manifest/dash/expire/1",
				Some(Rule::Manifest),
			),
			(
				"https://manifest.googlevideo.com/api/manifest/hls_variant/x",
				Some(Rule::Manifest),
			),
			(
				"https://manifest.googlevideo.com/api/manifest/hls_playlist/x",
				Some(Rule::Manifest),
			),
			(
				"https://manifest.googlevideo.com/api/manifest/other/x",
				None,
			),
			("https://manifest.googlevideo.com/api/manifest/dash", None),
			(
				"https://www.youtube.com/api/timedtext",
				Some(Rule::Timedtext),
			),
			("https://youtube.com/api/timedtext", Some(Rule::Timedtext)),
			("https://m.youtube.com/api/timedtext", None),
			("https://www.youtube.com/api/timedtext/x", None),
			("https://www.youtube.com/watch", None),
			("http://rr1.googlevideo.com/videoplayback", None),
			("https://rr1.googlevideo.com:8443/videoplayback", None),
			(
				"https://rr1.googlevideo.com:443/videoplayback",
				Some(Rule::Videoplayback),
			),
			("https://evil.com/videoplayback", None),
			("https://googlevideo.com.evil.com/videoplayback", None),
			("https://x_y.googlevideo.com/videoplayback", None),
			("https://.googlevideo.com/videoplayback", None),
		];

		for (target, rule) in cases {
			assert_eq!(match_target(&url(target)), rule, "{target}");
		}
	}

	#[test]
	fn post_is_only_for_the_sabr_endpoint() {
		assert!(Rule::Videoplayback.post());
		assert!(!Rule::VideoplaybackPath.post());
		assert!(!Rule::Manifest.post());
		assert!(!Rule::Timedtext.post());
	}

	#[test]
	fn media_is_googlevideo_videoplayback() {
		assert!(is_media(&url("https://rr1.googlevideo.com/videoplayback")));
		assert!(is_media(&url(
			"https://rr1.googlevideo.com/videoplayback/sq/1"
		)));
		assert!(is_media(&url("https://rr1.googlevideo.com/videoplayback/")));
		assert!(!is_media(&url(
			"https://manifest.googlevideo.com/api/manifest/dash/x"
		)));
		assert!(!is_media(&url("https://www.youtube.com/api/timedtext")));
	}

	#[test]
	fn media_only_needs_a_googlevideo_subdomain_without_credentials() {
		assert!(allowed_relay_target(
			&url("https://rr1.googlevideo.com/videoplayback"),
			true
		));
		assert!(!allowed_relay_target(
			&url("https://googlevideo.com/videoplayback"),
			true
		));
		assert!(!allowed_relay_target(
			&url("https://u:p@rr1.googlevideo.com/videoplayback"),
			true
		));
		assert!(allowed_relay_target(
			&url("https://u:p@rr1.googlevideo.com/videoplayback"),
			false
		));
		assert!(!allowed_relay_target(
			&url("https://manifest.googlevideo.com/api/manifest/dash/x"),
			true
		));
		assert!(allowed_relay_target(
			&url("https://manifest.googlevideo.com/api/manifest/dash/x"),
			false
		));
	}
}
