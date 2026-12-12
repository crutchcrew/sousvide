//! Account preferences, ported from `features/account/server.ts` (`toStoredPreferences`,
//! `updatePreferences`, `publicPreferences`), `server/user.ts` (`toUser`), `lib/sponsorblock.ts`
//! and the schemas of `PATCH /api/account/preferences` (`_save-preferences.ts`,
//! `features/account/preferences.ts`, `features/player/preferences.ts`).
//!
//! The stored column is JSON the app spreads (`{ ...DEFAULT_PREFERENCES, ...stored }`), so it is
//! kept in [`Js`] to write the keys back in JavaScript's order. The request body is validated by
//! arktype in Bun; the engine accepts only values it can judge exactly as arktype does (see
//! [`parse_changes`]) and hands anything else to Bun, which answers with arktype's own message.

use std::sync::OnceLock;

use super::js_value::{Js, JsObject};

/// `JSON.stringify(DEFAULT_PREFERENCES)`, what drizzle writes for a new account.
pub const DEFAULT_JSON: &str = r#"{"autoplay":false,"playbackDiagnostics":false,"quality":"auto","cellularQuality":"auto","minimumQuality":"144p","speed":1,"volume":100,"captions":[],"relatedVideos":true,"watchHistory":true,"savePlayerPosition":true,"seekStep":10,"showDislikes":true,"sponsorblock":true,"sponsorblockSegmentsOnHover":false,"sponsorblockCategories":{"sponsor":{"segment":false,"button":true},"selfpromo":{"segment":false,"button":false},"interaction":{"segment":false,"button":false},"intro":{"segment":false,"button":true},"outro":{"segment":false,"button":true},"preview":{"segment":false,"button":false},"music_offtopic":{"segment":false,"button":true},"filler":{"segment":false,"button":false},"poi_highlight":{"segment":false,"button":false},"exclusive_access":{"segment":false,"button":true}},"colorScheme":"system","defaultHome":"home","onboarded":false,"recommendVods":true,"recommendLive":false,"recommendStations":true,"hideAiChannels":true,"hideWatched":false}"#;

/// `SPONSORBLOCK_CATEGORIES`, with whether the category's default choice shows the on-video prompt
/// (`{ segment: false, button: true }`) or nothing.
const CATEGORIES: [(&str, bool); 10] = [
	("sponsor", true),
	("selfpromo", false),
	("interaction", false),
	("intro", true),
	("outro", true),
	("preview", false),
	("music_offtopic", true),
	("filler", false),
	("poi_highlight", false),
	("exclusive_access", true),
];

/// `publicPreferences`' keys, in its order.
const PUBLIC_KEYS: [&str; 21] = [
	"autoplay",
	"playbackDiagnostics",
	"seekStep",
	"showDislikes",
	"sponsorblock",
	"sponsorblockSegmentsOnHover",
	"sponsorblockCategories",
	"quality",
	"cellularQuality",
	"minimumQuality",
	"colorScheme",
	"recommendVods",
	"recommendLive",
	"recommendStations",
	"hideAiChannels",
	"watchHistory",
	"savePlayerPosition",
	"hideWatched",
	"onboarded",
	"captions",
	"speed",
];

const QUALITY_PREFERENCES: [&str; 10] = [
	"auto", "144p", "240p", "360p", "480p", "720p", "1080p", "1440p", "2160p", "max",
];

const MINIMUM_QUALITIES: [&str; 8] = [
	"144p", "240p", "360p", "480p", "720p", "1080p", "1440p", "2160p",
];

const COLOR_SCHEMES: [&str; 3] = ["light", "dark", "system"];

const SPEEDS: [f64; 8] = [0.25, 0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0];

const MAX_CAPTION_LANGUAGES: usize = 8;

/// `DEFAULT_PREFERENCES`.
pub fn defaults() -> &'static JsObject {
	static DEFAULTS: OnceLock<JsObject> = OnceLock::new();

	DEFAULTS.get_or_init(|| match Js::parse(DEFAULT_JSON) {
		Some(Js::Object(object)) => object,
		_ => JsObject::new(),
	})
}

fn flag(value: Option<&Js>) -> Option<bool> {
	match value {
		Some(Js::Bool(value)) => Some(*value),
		_ => None,
	}
}

/// `resolveSponsorBlockPreferences(stored)`: every category, a stored `{ segment, button }` of two
/// booleans kept, anything else its default.
#[must_use]
pub fn resolve_sponsorblock(stored: Option<&Js>) -> Js {
	let stored = stored.and_then(Js::as_object);
	let mut resolved = JsObject::new();

	for (category, prompt) in CATEGORIES {
		let choice = stored
			.and_then(|stored| stored.get(category))
			.and_then(Js::as_object);
		let kept = choice
			.and_then(|choice| Some((flag(choice.get("segment"))?, flag(choice.get("button"))?)));
		let (segment, button) = kept.unwrap_or((false, prompt));
		let mut entry = JsObject::new();
		entry.set("segment", Js::Bool(segment));
		entry.set("button", Js::Bool(button));
		resolved.set(category, Js::Object(entry));
	}

	Js::Object(resolved)
}

/// `toStoredPreferences(stored)`: the defaults, every stored key (unknown ones too), and the
/// `SponsorBlock` choices resolved. `None` for a stored value that isn't an object, which the TS
/// spreads in ways not worth porting: the route hands the request to Bun.
#[must_use]
pub fn to_stored(stored: &Js) -> Option<JsObject> {
	let stored = stored.as_object()?;
	let mut merged = defaults().clone();
	merged.spread(stored);
	merged.set(
		"sponsorblockCategories",
		resolve_sponsorblock(stored.get("sponsorblockCategories")),
	);

	Some(merged)
}

/// `toUser(row).preferences`: like [`to_stored`] without the keys that are no longer preferences.
#[must_use]
pub fn to_user(stored: &Js) -> Option<JsObject> {
	let stored = stored.as_object()?;
	let mut merged = defaults().clone();

	for (key, value) in stored.iter() {
		if defaults().contains(key) {
			merged.set(key, value.clone());
		}
	}

	merged.set(
		"sponsorblockCategories",
		resolve_sponsorblock(stored.get("sponsorblockCategories")),
	);

	Some(merged)
}

/// `publicPreferences(preferences)`.
#[must_use]
pub fn public(preferences: &JsObject) -> Js {
	let mut picked = JsObject::new();

	for key in PUBLIC_KEYS {
		// A key the object lacks is `undefined`, which `JSON.stringify` leaves out
		if let Some(value) = preferences.get(key) {
			picked.set(key, value.clone());
		}
	}

	Js::Object(picked)
}

/// A player field's boolean: `true`, `false`, or the strings a form posts.
fn player_boolean(value: &Js) -> Option<Js> {
	match value {
		Js::Bool(value) => Some(Js::Bool(*value)),
		Js::String(text) if text == "true" => Some(Js::Bool(true)),
		Js::String(text) if text == "false" => Some(Js::Bool(false)),
		_ => None,
	}
}

fn plain_boolean(value: &Js) -> Option<Js> {
	matches!(value, Js::Bool(_)).then(|| value.clone())
}

fn one_of(value: &Js, allowed: &[&str]) -> Option<Js> {
	match value {
		Js::String(text) if allowed.contains(&text.as_str()) => Some(value.clone()),
		_ => None,
	}
}

/// `seekStep`: `Number(value)`, an integer from 5 to 60 divisible by 5. Only a JSON number is
/// taken here; Bun answers the rest (a numeric string, `true`).
fn seek_step(value: &Js) -> Option<Js> {
	match value {
		Js::Number(step)
			if step.fract() == 0.0 && (5.0..=60.0).contains(step) && step % 5.0 == 0.0 =>
		{
			Some(Js::Number(*step))
		}
		_ => None,
	}
}

fn speed(value: &Js) -> Option<Js> {
	match value {
		// `Set.has` compares with SameValueZero: 1 and 1.0 are one number
		#[expect(
			clippy::float_cmp,
			reason = "the player's speeds are exact binary fractions"
		)]
		Js::Number(rate) if SPEEDS.iter().any(|allowed| allowed == rate) => Some(value.clone()),
		_ => None,
	}
}

/// `/^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u`.
fn is_caption_language(language: &str) -> bool {
	let mut parts = language.split('-');
	let primary = parts.next().unwrap_or_default();

	(2..=3).contains(&primary.len())
		&& primary.bytes().all(|byte| byte.is_ascii_alphabetic())
		&& parts.all(|part| {
			(2..=8).contains(&part.len()) && part.bytes().all(|byte| byte.is_ascii_alphanumeric())
		})
}

fn captions(value: &Js) -> Option<Js> {
	match value {
		Js::Array(items)
			if items.len() <= MAX_CAPTION_LANGUAGES
				&& items.iter().all(
					|item| matches!(item, Js::String(language) if is_caption_language(language)),
				) =>
		{
			Some(value.clone())
		}
		_ => None,
	}
}

/// The validator of a declared key, or `None` for an undeclared one (which arktype deletes).
fn field(key: &str) -> Option<fn(&Js) -> Option<Js>> {
	let validator: fn(&Js) -> Option<Js> = match key {
		"playbackDiagnostics"
		| "autoplay"
		| "showDislikes"
		| "sponsorblock"
		| "sponsorblockSegmentsOnHover" => player_boolean,
		"seekStep" => seek_step,
		"quality" | "cellularQuality" => |value| one_of(value, &QUALITY_PREFERENCES),
		"minimumQuality" => |value| one_of(value, &MINIMUM_QUALITIES),
		"colorScheme" => |value| one_of(value, &COLOR_SCHEMES),
		"recommendVods" | "recommendLive" | "recommendStations" | "hideAiChannels"
		| "watchHistory" | "savePlayerPosition" | "hideWatched" | "onboarded" => plain_boolean,
		"speed" => speed,
		"captions" => captions,
		_ if sponsorblock_field(key).is_some() => player_boolean,
		_ => return None,
	};

	Some(validator)
}

/// `sponsorblock_<category>_<segment|button>`: the category's index and whether it is `segment`.
fn sponsorblock_field(key: &str) -> Option<(usize, bool)> {
	let rest = key.strip_prefix("sponsorblock_")?;
	let (category, segment) = if let Some(category) = rest.strip_suffix("_segment") {
		(category, true)
	} else {
		(rest.strip_suffix("_button")?, false)
	};

	CATEGORIES
		.iter()
		.position(|(name, _)| *name == category)
		.map(|index| (index, segment))
}

/// The validated body, keys in the order they came, or `None` when arktype could judge it
/// differently or would refuse it (no declared key, a value this doesn't accept): Bun answers.
#[must_use]
pub fn parse_changes(body: &Js) -> Option<JsObject> {
	let body = body.as_object()?;
	let mut changes = JsObject::new();

	for (key, value) in body.iter() {
		if key == "__proto__" {
			return None;
		}

		if let Some(validate) = field(key) {
			changes.set(key, validate(value)?);
		}
	}

	(!changes.is_empty()).then_some(changes)
}

/// What `savePreferences` merges into the stored preferences (`requested` before the known-key
/// filter, which every declared key passes): the changes without the flat `sponsorblock_*` fields,
/// and the posted categories over the stored ones. `current` is the request's snapshot of the
/// resolved categories (`user.preferences.sponsorblockCategories`), `stored` the row's.
#[must_use]
pub fn requested(changes: &JsObject, current: &Js, stored: &JsObject) -> JsObject {
	let mut requested = JsObject::new();

	for (key, value) in changes.iter() {
		if !key.starts_with("sponsorblock_") {
			requested.set(key, value.clone());
		}
	}

	let current = current.as_object();
	let mut posted = JsObject::new();

	for (category, _) in CATEGORIES {
		let segment = changes.get(&format!("sponsorblock_{category}_segment"));
		let button = changes.get(&format!("sponsorblock_{category}_button"));

		if segment.is_none() && button.is_none() {
			continue;
		}

		let held = current
			.and_then(|current| current.get(category))
			.and_then(Js::as_object);
		let pick = |posted: Option<&Js>, name: &str| {
			posted
				.cloned()
				.or_else(|| held.and_then(|held| held.get(name)).cloned())
				.unwrap_or(Js::Bool(false))
		};
		let mut choice = JsObject::new();
		choice.set("segment", pick(segment, "segment"));
		choice.set("button", pick(button, "button"));
		posted.set(category, Js::Object(choice));
	}

	if !posted.is_empty() {
		let mut categories = stored
			.get("sponsorblockCategories")
			.and_then(Js::as_object)
			.cloned()
			.unwrap_or_default();
		categories.spread(&posted);
		requested.set("sponsorblockCategories", Js::Object(categories));
	}

	let mut known = JsObject::new();

	for (key, value) in requested.iter() {
		if defaults().contains(key) {
			known.set(key, value.clone());
		}
	}

	known
}

#[cfg(test)]
mod tests {
	use super::*;

	fn js(text: &str) -> Js {
		Js::parse(text).unwrap_or_else(|| panic!("{text}"))
	}

	#[test]
	fn the_defaults_match_the_app_s() {
		assert_eq!(Js::Object(defaults().clone()).stringify(), DEFAULT_JSON);
	}

	#[test]
	fn stored_preferences_keep_unknown_keys_and_fill_categories() {
		let stored = js(
			r#"{"style":"flat","autoplay":true,"sponsorblockCategories":{"sponsor":"skip","intro":{"segment":true,"button":false}}}"#,
		);
		let merged = to_stored(&stored).unwrap_or_default();
		let text = Js::Object(merged.clone()).stringify();
		assert!(text.starts_with(r#"{"autoplay":true,"playbackDiagnostics":false"#));
		assert!(text.ends_with(r#""hideWatched":false,"style":"flat"}"#));
		assert!(text.contains(r#""sponsor":{"segment":false,"button":true}"#));
		assert!(text.contains(r#""intro":{"segment":true,"button":false}"#));
		assert!(
			!Js::Object(to_user(&stored).unwrap_or_default())
				.stringify()
				.contains("style")
		);
		assert!(
			public(&merged)
				.stringify()
				.starts_with(r#"{"autoplay":true,"playbackDiagnostics":false,"seekStep":10,"#)
		);
	}

	#[test]
	fn takes_only_values_arktype_takes() {
		let changes = parse_changes(&js(
			r#"{"colorScheme":"dark","autoplay":"true","x":1,"seekStep":15,"captions":["en","pt-BR"],"speed":1.5}"#,
		))
		.unwrap_or_default();
		assert_eq!(
			Js::Object(changes).stringify(),
			r#"{"colorScheme":"dark","autoplay":true,"seekStep":15,"captions":["en","pt-BR"],"speed":1.5}"#
		);

		for body in [
			"{}",
			r#"{"x":1}"#,
			r#"{"seekStep":"10"}"#,
			r#"{"seekStep":12}"#,
			r#"{"speed":3}"#,
			r#"{"onboarded":"true"}"#,
			r#"{"captions":["english"]}"#,
			r#"{"quality":null}"#,
			"[]",
		] {
			assert!(parse_changes(&js(body)).is_none(), "{body}");
		}
	}

	#[test]
	fn posted_categories_keep_the_other_half() {
		let changes = parse_changes(&js(
			r#"{"sponsorblock_intro_segment":true,"sponsorblock":"false"}"#,
		))
		.unwrap_or_default();
		let stored = to_stored(&js("{}")).unwrap_or_default();
		let current = stored
			.get("sponsorblockCategories")
			.cloned()
			.unwrap_or(Js::Null);
		let known = requested(&changes, &current, &stored);
		let text = Js::Object(known).stringify();
		assert!(text.starts_with(r#"{"sponsorblock":false,"sponsorblockCategories":{"sponsor":"#));
		assert!(text.contains(r#""intro":{"segment":true,"button":true}"#));
	}
}
