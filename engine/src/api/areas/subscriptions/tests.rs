use std::cmp::Ordering;

use super::*;

fn database() -> Connection {
	let connection = Connection::open_in_memory().unwrap_or_else(|e| panic!("{e}"));
	connection
		.execute_batch(
			r"
			CREATE TABLE channels (id TEXT PRIMARY KEY, title TEXT NOT NULL, handle TEXT, avatarUrl TEXT);
			CREATE TABLE subscriptions (userId TEXT NOT NULL, channelId TEXT NOT NULL, createdAt INTEGER NOT NULL, PRIMARY KEY (userId, channelId));
			CREATE TABLE feed_events (id INTEGER PRIMARY KEY AUTOINCREMENT, userId TEXT NOT NULL, videoId TEXT NOT NULL, channelId TEXT NOT NULL, source TEXT NOT NULL, position INTEGER NOT NULL, shownAt INTEGER NOT NULL, clickedAt INTEGER);
			CREATE INDEX feed_events_click ON feed_events (userId, videoId, shownAt);
			CREATE TABLE feed_metrics_daily (day INTEGER NOT NULL, source TEXT NOT NULL, positionBucket INTEGER NOT NULL, impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, source, positionBucket));
			",
		)
		.unwrap_or_else(|e| panic!("{e}"));
	connection
}

fn ok<T, E: std::fmt::Display>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e}"))
}

fn subscribe(db: &Connection, user: &str, index: usize, title: &str, at: i64) -> String {
	let id = format!("UC{index:022}");
	ok(db.execute(
		"INSERT OR REPLACE INTO channels (id, title, handle, avatarUrl) VALUES (?, ?, NULL, NULL)",
		params![id, title],
	));
	ok(db.execute(
		"INSERT INTO subscriptions (userId, channelId, createdAt) VALUES (?, ?, ?)",
		params![user, id, at],
	));
	id
}

#[test]
fn lists_sort_like_bun_s_locale_compare() {
	let db = database();
	// Bun 1.3: `[…].toSorted((a, b) => a.localeCompare(b))` gives
	// `_x 1 10 2 a A ä Ä b B e é o ö z Ω`, whatever `LANG` says
	let titles = [
		"b", "A", "a", "B", "é", "e", "z", "ä", "Ä", "_x", "1", "10", "2", "Ω", "ö", "o",
	];

	for (index, title) in titles.iter().enumerate() {
		subscribe(&db, "u1", index, title, 1_000);
	}

	subscribe(&db, "u2", 99, "other user", 1_000);

	let names: Vec<String> = ok(subscription_list(&db, "u1"))
		.into_iter()
		.map(|subscription| subscription.display_name)
		.collect();

	assert_eq!(
		names.join(" "),
		"_x 1 10 2 a A ä Ä b B e é o ö z Ω",
		"{names:?}"
	);
}

#[test]
fn sort_keys_order_as_compare_does() {
	let Some(collator) = COLLATOR.as_ref() else {
		panic!("no collator");
	};
	let names = [
		"b", "A", "a", "B", "é", "e", "E\u{301}", "ǅ", "Ǆ", "dž", "_x", "-x", " x", "x", "1", "10",
		"2", "Ω", "ö", "o\u{308}", "ß", "ss", "SS", "日本", "😀", "", "\u{fffd}", "Straße",
		"strasse",
	];
	let key = |name: &str| {
		let mut key = Vec::new();
		let Ok(()) = collator.write_sort_key_to(name, &mut key);
		key
	};

	for a in names {
		for b in names {
			assert_eq!(key(a).cmp(&key(b)), collator.compare(a, b), "{a:?} {b:?}");
		}
	}

	// Bun 1.3's `a.localeCompare(b)` for each pair
	for (a, b, bun) in [
		("\u{e9}", "e\u{301}", Ordering::Equal),
		("\u{f6}", "o\u{308}", Ordering::Equal),
		("ß", "ss", Ordering::Greater),
		("ǅ", "Ǆ", Ordering::Less),
		("", "\u{fffd}", Ordering::Less),
		("x", " x", Ordering::Greater),
		("-x", "_x", Ordering::Greater),
	] {
		assert_eq!(collator.compare(a, b), bun, "{a:?} {b:?}");
	}
}

#[test]
fn names_that_collate_equal_keep_the_sql_order() {
	let db = database();
	let first = subscribe(&db, "u1", 1, "Same", 5);
	let second = subscribe(&db, "u1", 2, "Same", 6);

	let listed = ok(subscription_list(&db, "u1"));
	let ids: Vec<&str> = listed
		.iter()
		.map(|subscription| subscription.channel_id.as_str())
		.collect();
	assert_eq!(ids, [first.as_str(), second.as_str()]);
	assert_eq!(listed[0].subscribed_at, 5);
	assert!(listed[0].handle.is_none() && listed[0].avatar_url.is_none());
}

#[test]
fn unsubscribing_is_idempotent_and_per_user() {
	let db = database();
	let channel = subscribe(&db, "u1", 1, "One", 1);
	subscribe(&db, "u2", 1, "One", 1);

	ok(unsubscribe_from_channel(&db, "u1", &channel));
	ok(unsubscribe_from_channel(&db, "u1", &channel));

	assert_eq!(ok(subscription_list(&db, "u1")).len(), 0);
	assert_eq!(ok(subscription_list(&db, "u2")).len(), 1);
}

fn impression(db: &Connection, video: &str, source: &str, position: i64, shown_at: i64) -> i64 {
	ok(db.execute(
		"INSERT INTO feed_events (userId, videoId, channelId, source, position, shownAt) VALUES ('u1', ?, 'UC', ?, ?, ?)",
		params![video, source, position, shown_at],
	));
	db.last_insert_rowid()
}

fn clicked_at(db: &Connection, id: i64) -> Option<i64> {
	ok(db.query_row(
		"SELECT clickedAt FROM feed_events WHERE id = ?",
		[id],
		|row| row.get(0),
	))
}

fn metrics(db: &Connection) -> Vec<(i64, String, i64, i64, i64)> {
	ok(ok(db.prepare("SELECT day, source, positionBucket, impressions, clicks FROM feed_metrics_daily ORDER BY day, source, positionBucket"))
		.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?)))
		.and_then(Iterator::collect))
}

#[test]
fn a_click_lands_on_the_latest_unclicked_impression() {
	let db = database();
	let day = 20_000 * 86_400_000;
	let older = impression(&db, "dQw4w9WgXcQ", "subscription", 2, day + 10);
	let newer = impression(&db, "dQw4w9WgXcQ", "recommendation", 12, day + 20);
	ok(db.execute(
		"INSERT INTO feed_metrics_daily VALUES (20000, 'recommendation', 2, 40, 3)",
		[],
	));

	assert!(ok(record_click(&db, "u1", "dQw4w9WgXcQ", 7)));
	assert_eq!(clicked_at(&db, newer), Some(7));
	assert_eq!(clicked_at(&db, older), None);

	assert!(ok(record_click(&db, "u1", "dQw4w9WgXcQ", 8)));
	assert_eq!(clicked_at(&db, older), Some(8));

	// Every impression clicked, another user's or another video's: nothing to write
	assert!(!ok(record_click(&db, "u1", "dQw4w9WgXcQ", 9)));
	assert!(!ok(record_click(&db, "u2", "dQw4w9WgXcQ", 9)));
	assert!(!ok(record_click(&db, "u1", "perf0000000", 9)));

	assert_eq!(
		metrics(&db),
		[
			(20_000, "recommendation".to_owned(), 2, 40, 4),
			(20_000, "subscription".to_owned(), 0, 0, 1),
		]
	);
}

#[test]
fn buckets_and_days_match_the_app() {
	assert_eq!(
		[0, 3, 4, 11, 12, 59, -1].map(position_bucket),
		[0, 0, 1, 1, 2, 2, 0]
	);
	assert_eq!(day_key(0), 0);
	assert_eq!(day_key(86_399_999), 0);
	assert_eq!(day_key(86_400_000), 1);
	// `Math.floor` rounds down before the epoch too
	assert_eq!(day_key(-1), -1);
}

fn body(text: &str) -> Result<Option<String>, (String, String)> {
	parse_click(text.as_bytes())
		.map(|body| body.video_id)
		.map_err(|error| (error.code.into_owned(), error.message.into_owned()))
}

fn invalid_body(message: &str) -> Result<Option<String>, (String, String)> {
	Err(("INVALID_BODY".to_owned(), message.to_owned()))
}

fn invalid_json() -> Result<Option<String>, (String, String)> {
	Err(("INVALID_JSON".to_owned(), "Invalid JSON body".to_owned()))
}

#[test]
fn click_bodies_read_like_parse_json_and_arktype() {
	let string = |text: &str| Ok(Some(text.to_owned()));

	// Messages as `firstValidationMessage` gives them for `type({ videoId: 'string' })`
	for (text, expected) in [
		(r#"{"videoId":"perf0000000"}"#, string("perf0000000")),
		(
			"\u{feff} {\"videoId\" : \"x\", \"other\": [1, {\"a\": null}]}\n",
			string("x"),
		),
		(r#"{"videoId":"a","videoId":"b"}"#, string("b")),
		(
			r#"{"video\u0049d":"perf000000\u0030"}"#,
			string("perf0000000"),
		),
		(r#"{"videoId":"\ud83d\ude00\n\/"}"#, string("\u{1f600}\n/")),
		(r#"{"videoId":"\ud800"}"#, Ok(None)),
		(
			"null",
			invalid_body("Invalid input: expected object, received null"),
		),
		(
			r#""x""#,
			invalid_body("Invalid input: expected object, received string"),
		),
		(
			"-5e3",
			invalid_body("Invalid input: expected object, received number"),
		),
		(
			"true",
			invalid_body("Invalid input: expected object, received boolean"),
		),
		("{}", invalid_body("videoId must be a string (was missing)")),
		("[]", invalid_body("videoId must be a string (was missing)")),
		(
			r#"[{"videoId":"x"}]"#,
			invalid_body("videoId must be a string (was missing)"),
		),
		(
			r#"{"videoid":"x"}"#,
			invalid_body("videoId must be a string (was missing)"),
		),
		(
			r#"{"__proto__":{"videoId":"x"}}"#,
			invalid_body("videoId must be a string (was missing)"),
		),
		(
			r#"{"videoId":5}"#,
			invalid_body("Invalid input: expected string, received number"),
		),
		(
			r#"{"videoId":null}"#,
			invalid_body("Invalid input: expected string, received null"),
		),
		(
			r#"{"videoId":[]}"#,
			invalid_body("Invalid input: expected string, received object"),
		),
		(
			r#"{"videoId":{}}"#,
			invalid_body("Invalid input: expected string, received object"),
		),
		(
			r#"{"videoId":false}"#,
			invalid_body("Invalid input: expected string, received boolean"),
		),
		(
			r#"{"videoId":"perf0000000","videoId":1}"#,
			invalid_body("Invalid input: expected string, received number"),
		),
	] {
		assert_eq!(body(text), expected, "{text}");
	}
}

#[test]
fn click_bodies_serde_json_would_refuse() {
	// `JSON.parse` takes these: Infinity, a lone surrogate, nesting past serde's 128 levels
	let deep = format!(
		r#"{{"videoId":"x","n":{}1{}}}"#,
		"[".repeat(200),
		"]".repeat(200)
	);

	for text in [
		r#"{"videoId":"x","n":1e400}"#,
		r#"{"videoId":"x","n":"\udfff"}"#,
		deep.as_str(),
	] {
		assert_eq!(body(text), Ok(Some("x".to_owned())), "{text}");
	}

	// The deepest the 256-byte cap allows, which serde_json already refuses
	let deepest = format!("{}{}", "[".repeat(128), "]".repeat(128));
	assert!(serde_json::from_str::<serde_json::Value>(&deepest).is_err());
	assert_eq!(
		body(&deepest),
		invalid_body("videoId must be a string (was missing)")
	);

	// arktype names an infinity by its value; `f64::MAX` rounds down, a hair more rounds up
	for (text, expected) in [
		(
			r#"{"videoId":1e400}"#,
			"Invalid input: expected string, received Infinity",
		),
		(
			r#"{"videoId":-1e400}"#,
			"Invalid input: expected string, received -Infinity",
		),
		(
			"-1e400",
			"Invalid input: expected object, received -Infinity",
		),
		(
			r#"{"videoId":1.7976931348623159e308}"#,
			"Invalid input: expected string, received Infinity",
		),
		(
			r#"{"videoId":17976931348623158e292}"#,
			"Invalid input: expected string, received number",
		),
		(
			r#"{"videoId":1e-400}"#,
			"Invalid input: expected string, received number",
		),
		(
			r#"{"videoId":-0}"#,
			"Invalid input: expected string, received number",
		),
	] {
		assert_eq!(body(text), invalid_body(expected), "{text}");
	}
}

#[test]
fn malformed_click_bodies_are_invalid_json() {
	for text in [
		"",
		" ",
		"{",
		"{\"videoId\":\"x\"",
		"{\"videoId\":\"x\",}",
		"[1,]",
		"{'videoId':'x'}",
		"{videoId:\"x\"}",
		"{\"videoId\":\"a\tb\"}",
		"{\"videoId\":\"\\x\"}",
		"{\"videoId\":\"\\u12\"}",
		"01",
		"1.",
		".5",
		"+1",
		"1e",
		"-",
		"NaN",
		"Infinity",
		"tru",
		"nul",
		"{} {}",
		"\u{feff}\u{feff}{}",
		"\u{a0}{}",
	] {
		assert_eq!(body(text), invalid_json(), "{text:?}");
	}

	// Invalid UTF-8 decodes to U+FFFD, which a string may hold
	assert_eq!(
		parse_click(b"{\"videoId\":\"\xff\"}")
			.ok()
			.and_then(|body| body.video_id),
		Some("\u{fffd}".to_owned())
	);
}
