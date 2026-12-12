//! `SOUSVIDE_UPSTREAM_OVERRIDE`: a port of `packages/app/src/server/upstream-override.ts`.
//!
//! The value is a comma list of `pattern=base` entries. A pattern is an exact host, `*.domain` (any
//! subdomain of `domain` at any depth, not `domain` itself) or `*`. The most specific rule wins: exact,
//! then the longest suffix, then `*`. The base must be an `http(s)` URL without credentials, query or
//! fragment; a matching URL becomes `base origin + base path (trailing slashes trimmed) + path + query`.
//! The map is honoured only when `SOUSVIDE_BENCH=1`; otherwise it is ignored entirely.

use std::collections::HashMap;

use url::Url;

/// Parsed override rules.
#[derive(Debug, Clone)]
pub struct UpstreamOverride {
	exact: HashMap<String, Url>,
	/// `(".domain", base)`, longest suffix first.
	suffixes: Vec<(String, Url)>,
	any: Option<Url>,
}

fn is_hostname(text: &str) -> bool {
	!text.is_empty()
		&& text.split('.').all(|label| {
			!label.is_empty()
				&& label
					.bytes()
					.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
		})
}

fn parse_base(value: &str, entry: &str) -> Result<Url, String> {
	let base = Url::parse(value)
		.map_err(|_| format!("SOUSVIDE_UPSTREAM_OVERRIDE: \"{entry}\": the base is not a URL"))?;

	if !matches!(base.scheme(), "http" | "https")
		|| !base.username().is_empty()
		|| base.password().is_some()
		|| base.query().is_some()
		|| base.fragment().is_some()
	{
		return Err(format!(
			"SOUSVIDE_UPSTREAM_OVERRIDE: \"{entry}\": the base must be an http(s) URL without credentials, query or fragment"
		));
	}

	Ok(base)
}

impl UpstreamOverride {
	/// Parses the variable's value. Any malformed entry is an error (the server refuses to start).
	pub fn parse(value: &str) -> Result<Self, String> {
		let mut rules = Self {
			exact: HashMap::new(),
			suffixes: Vec::new(),
			any: None,
		};

		for raw in value.split(',') {
			let entry = raw.trim();

			if entry.is_empty() {
				continue;
			}

			let Some(separator) = entry.find('=').filter(|&index| index > 0) else {
				return Err(format!(
					"SOUSVIDE_UPSTREAM_OVERRIDE: \"{entry}\" is not host=base"
				));
			};

			let pattern = entry[..separator].trim().to_lowercase();
			let base = parse_base(entry[separator + 1..].trim(), entry)?;
			rules.add(&pattern, base)?;
		}

		rules
			.suffixes
			.sort_by_key(|(suffix, _)| std::cmp::Reverse(suffix.len()));

		Ok(rules)
	}

	fn add(&mut self, pattern: &str, base: Url) -> Result<(), String> {
		let domain = pattern.strip_prefix("*.").unwrap_or(pattern);

		if pattern != "*" && !is_hostname(domain) {
			return Err(format!(
				"SOUSVIDE_UPSTREAM_OVERRIDE: \"{pattern}\" is not a host pattern"
			));
		}

		let taken = (pattern == "*" && self.any.is_some())
			|| self.exact.contains_key(pattern)
			|| self
				.suffixes
				.iter()
				.any(|(suffix, _)| format!("*{suffix}") == pattern);

		if taken {
			return Err(format!(
				"SOUSVIDE_UPSTREAM_OVERRIDE: \"{pattern}\" appears more than once"
			));
		}

		if pattern == "*" {
			self.any = Some(base);
		} else if pattern.starts_with("*.") {
			self.suffixes.push((format!(".{domain}"), base));
		} else {
			self.exact.insert(pattern.to_owned(), base);
		}

		Ok(())
	}

	/// Reads the override from an environment: `None` unless `SOUSVIDE_BENCH=1` and the value is set.
	pub fn from_env(get: impl Fn(&str) -> Option<String>) -> Result<Option<Self>, String> {
		if get("SOUSVIDE_BENCH").as_deref() != Some("1") {
			return Ok(None);
		}

		match get("SOUSVIDE_UPSTREAM_OVERRIDE") {
			Some(value) if !value.trim().is_empty() => Self::parse(&value).map(Some),
			_ => Ok(None),
		}
	}

	/// The URL to actually fetch for `url`, or `None` when no rule matches.
	#[must_use]
	pub fn rewrite(&self, url: &Url) -> Option<Url> {
		let host = url.host_str()?;
		let base = self.exact.get(host).or_else(|| {
			self.suffixes
				.iter()
				.find(|(suffix, _)| host.ends_with(suffix.as_str()))
				.map(|(_, base)| base)
		});
		let base = base.or(self.any.as_ref())?;
		let origin = base.origin().ascii_serialization();
		let prefix = base.path().trim_end_matches('/');
		let query = url
			.query()
			.map_or_else(String::new, |query| format!("?{query}"));

		Url::parse(&format!("{origin}{prefix}{}{query}", url.path())).ok()
	}

	/// [`Self::rewrite`], or the URL unchanged.
	#[must_use]
	pub fn target(&self, url: &Url) -> Url {
		self.rewrite(url).unwrap_or_else(|| url.clone())
	}
}

#[cfg(test)]
mod tests {
	use super::UpstreamOverride;
	use url::Url;

	fn rewrite(rules: &str, url: &str) -> Option<String> {
		let rules = UpstreamOverride::parse(rules).ok()?;
		rules
			.rewrite(&Url::parse(url).ok()?)
			.map(|url| url.to_string())
	}

	#[test]
	fn most_specific_rule_wins() {
		let rules = "*=http://127.0.0.1:1,*.googlevideo.com=http://127.0.0.1:2/gv/,rr1.googlevideo.com=http://127.0.0.1:3";
		assert_eq!(
			rewrite(rules, "https://rr1.googlevideo.com/videoplayback?a=1").as_deref(),
			Some("http://127.0.0.1:3/videoplayback?a=1")
		);
		assert_eq!(
			rewrite(rules, "https://rr2---sn.c.googlevideo.com/videoplayback").as_deref(),
			Some("http://127.0.0.1:2/gv/videoplayback")
		);
		assert_eq!(
			rewrite(rules, "https://googlevideo.com/x").as_deref(),
			Some("http://127.0.0.1:1/x")
		);
	}

	#[test]
	fn no_rule_no_rewrite() {
		assert_eq!(
			rewrite("i.ytimg.com=http://127.0.0.1:1", "https://yt3.ggpht.com/a"),
			None
		);
	}

	#[test]
	fn rejects_malformed_entries() {
		for bad in [
			"nohost",
			"=http://a",
			"a.com=ftp://x",
			"a.com=http://u:p@x",
			"a.com=http://x?q",
			"A_B=http://x",
			"a.com=http://x,a.com=http://y",
			"*=http://x,*=http://y",
		] {
			assert!(UpstreamOverride::parse(bad).is_err(), "{bad}");
		}
	}

	#[test]
	fn only_in_bench_mode() {
		let value = "*=http://127.0.0.1:1".to_owned();
		let off = UpstreamOverride::from_env(|name| {
			(name == "SOUSVIDE_UPSTREAM_OVERRIDE").then(|| value.clone())
		});
		assert!(matches!(off, Ok(None)));
		let on = UpstreamOverride::from_env(|name| match name {
			"SOUSVIDE_BENCH" => Some("1".to_owned()),
			"SOUSVIDE_UPSTREAM_OVERRIDE" => Some(value.clone()),
			_ => None,
		});
		assert!(matches!(on, Ok(Some(_))));
	}
}
