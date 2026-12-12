//! Which `/api/v1/auth/*` requests an Invidious API token may make: `credentialCovers` and
//! `scopeIncludesScope` (`server/auth/invidious/{route,scopes}.ts`, a port of upstream's
//! `helpers/tokens.cr` at 57cc097).

/// The methods a scope without any (`:path`) allows.
const METHODS: [&str; 7] = ["GET", "POST", "PUT", "HEAD", "DELETE", "PATCH", "OPTIONS"];

/// `value.split(':')[index]`, with `None` where JavaScript reads `undefined`.
fn piece(value: &str, index: usize) -> Option<&str> {
	value.split(':').nth(index)
}

/// `scopeIncludesScope(scope, subset)`: whether a token's `scope` (`GET;POST:playlists*`) covers
/// `subset`, the request's `METHOD:path` below `/api/v1/auth/`. Empty pieces of the method list
/// are dropped, an empty list allows every method, and a trailing `*` makes the path a prefix.
///
/// `None` where the TS throws (a scope without `:`, which `parseScopes` never stores): the route
/// then answers its 500.
#[must_use]
pub fn scope_includes(scope: &str, subset: &str) -> Option<bool> {
	let methods = piece(scope, 0).unwrap_or("");
	let endpoint = piece(scope, 1)?;
	let subset_methods = piece(subset, 0).unwrap_or("");
	let subset_endpoint = piece(subset, 1)?;

	let allowed: Vec<String> = methods
		.to_uppercase()
		.split(';')
		.filter(|method| !method.is_empty())
		.map(str::to_owned)
		.collect();
	let requested: Vec<String> = subset_methods
		.to_uppercase()
		.split(';')
		.map(str::to_owned)
		.collect();
	let accepts = |method: &str| {
		if allowed.is_empty() {
			METHODS.contains(&method)
		} else {
			allowed.iter().any(|allowed| allowed == method)
		}
	};
	let distinct = requested
		.iter()
		.enumerate()
		.all(|(at, method)| !requested[..at].contains(method));
	let target = subset_endpoint.to_lowercase();
	let pattern = endpoint.to_lowercase();
	let path_matches = match pattern.strip_suffix('*') {
		Some(prefix) => target.starts_with(prefix),
		None => target == pattern,
	};

	Some(distinct && requested.iter().all(|method| accepts(method)) && path_matches)
}

/// `credentialCovers` for a token's scopes: whether any covers `subject`. `None` where a scope
/// makes the TS throw, as [`scope_includes`].
#[must_use]
pub fn scopes_cover(scopes: &[String], subject: &str) -> Option<bool> {
	for scope in scopes {
		if scope_includes(scope, subject)? {
			return Some(true);
		}
	}

	Some(false)
}

#[cfg(test)]
mod tests {
	use super::*;

	fn includes(scope: &str, subset: &str) -> bool {
		scope_includes(scope, subset).unwrap_or_else(|| panic!("{scope} threw"))
	}

	#[test]
	fn follows_upstream_s_rules() {
		// Every method, every path
		assert!(includes(":*", "GET:feed"));
		assert!(includes(":*", "DELETE:playlists/abc/videos/6130"));
		// A method list, case-insensitive, empty pieces dropped
		assert!(includes("get;post:playlists*", "POST:playlists/abc"));
		assert!(includes(";GET;:feed", "GET:feed"));
		assert!(!includes("GET:playlists*", "DELETE:playlists/abc"));
		// An exact path, case-insensitive
		assert!(includes("GET:Feed", "GET:feed"));
		assert!(!includes("GET:feed", "GET:feed/x"));
		assert!(!includes("GET:history", "GET:history/abc"));
		// A prefix
		assert!(includes("GET:history*", "GET:history/abc"));
		assert!(includes("GET:*", "GET:"));
		// No method listed covers only the seven known ones
		assert!(!includes(":*", "TRACE:feed"));
		// A path holding `:` is cut there, as `split(':')` cuts it
		assert!(includes("GET:playlists/a", "GET:playlists/a:b"));
	}

	#[test]
	fn a_scope_without_a_path_throws() {
		assert_eq!(scope_includes("GET", "GET:feed"), None);
		assert_eq!(
			scopes_cover(&["GET:feed".to_owned()], "GET:feed"),
			Some(true)
		);
		assert_eq!(
			scopes_cover(&["GET:x".to_owned(), "bad".to_owned()], "GET:feed"),
			None
		);
		assert_eq!(scopes_cover(&[], "GET:feed"), Some(false));
	}
}
