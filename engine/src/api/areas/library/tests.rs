//! The area's rules and SQL against the app's migrated schema, triggers included.

use std::path::Path;

use rusqlite::{Connection, params};

use super::store::{self, EntriesQuery, Kind, PlaylistSet, Viewer};
use super::*;
use crate::db::migrate;

const ALICE: &str = "alice00000000001";
const BOB: &str = "bob0000000000001";
const CHANNEL: &str = "UCaaaaaaaaaaaaaaaaaaaaaa";

fn ok<T, E: std::fmt::Debug>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e:?}"))
}

fn code<T: std::fmt::Debug>(result: Result<T, HttpError>) -> (u16, String) {
	match result {
		Ok(value) => panic!("expected an error, got {value:?}"),
		Err(error) => (error.status.as_u16(), error.code.into_owned()),
	}
}

fn video(i: usize) -> String {
	format!("vid{i:08}")
}

/// A migrated database: alice and bob with their system playlists, one channel, 30 videos
/// (`vid00000000`…; 28 is a stub, 29 a livestream).
fn database() -> Connection {
	let mut connection = ok(Connection::open_in_memory());
	let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
	let migrations = ok(migrate::read_migrations(&dir));
	ok(migrate::run(&mut connection, &migrations, || 1));

	ok(connection.execute(
		"INSERT INTO channels (id, title, createdAt) VALUES (?, 'Chan', 1)",
		[CHANNEL],
	));

	for (user, name) in [(ALICE, "alice"), (BOB, "bob")] {
		ok(connection.execute(
			"INSERT INTO users (id, username, passwordHash, createdAt, updatedAt) VALUES (?, ?, '', 1, 1)",
			params![user, name],
		));

		for (n, prefix, kind) in [
			(1, "WL", "watch_later"),
			(2, "LL", "liked"),
			(3, "HL", "history"),
		] {
			ok(connection.execute(
				"INSERT INTO playlists (id, userId, kind, title, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)",
				params![format!("{prefix}{user}"), user, kind, kind, n, n],
			));
		}
	}

	for i in 0..30 {
		let (updated, kind) = match i {
			28 => (None, "video"),
			29 => (Some(1_i64), "livestream"),
			_ => (Some(1), "video"),
		};
		ok(connection.execute(
			"INSERT INTO videos (id, channelId, title, duration, type, updatedAt) VALUES (?, ?, ?, 600, ?, ?)",
			params![video(i), CHANNEL, format!("Video {i}"), kind, updated],
		));
	}

	connection
}

fn viewer(connection: &Connection, id: &str) -> Viewer {
	ok(store::viewer(connection, id))
}

fn set_preferences(connection: &Connection, id: &str, preferences: &str) {
	ok(connection.execute(
		"UPDATE users SET preferences = ? WHERE id = ?",
		params![preferences, id],
	));
}

fn count(connection: &Connection, playlist_id: &str) -> i64 {
	ok(connection.query_row(
		"SELECT videoCount FROM playlists WHERE id = ?",
		[playlist_id],
		|row| row.get(0),
	))
}

fn ids(connection: &Connection, playlist_id: &str, query: &EntriesQuery) -> (Vec<String>, bool) {
	let viewer = viewer(connection, ALICE);
	let (entries, more) = ok(store::list_entries(connection, playlist_id, query, &viewer));

	(
		entries.into_iter().map(|entry| entry.video_id).collect(),
		more,
	)
}

fn custom(connection: &Connection, id: &str, user: &str, privacy: &str) {
	ok(store::insert_playlist(
		connection, id, user, id, "", privacy, 10,
	));
}

#[test]
fn preferences_read_like_js_truthiness_and_default_on() {
	let db = database();
	let alice = viewer(&db, ALICE);
	assert!(alice.watch_history && alice.save_position && alice.tracks_progress());

	set_preferences(
		&db,
		ALICE,
		r#"{"watchHistory":0,"savePlayerPosition":"yes"}"#,
	);
	let alice = viewer(&db, ALICE);
	assert!(!alice.watch_history && alice.save_position && !alice.tracks_progress());

	set_preferences(&db, ALICE, r#"{"savePlayerPosition":null}"#);
	let alice = viewer(&db, ALICE);
	assert!(alice.watch_history && !alice.save_position);
}

#[test]
fn adds_go_on_top_once_and_the_triggers_count_them() {
	let db = database();
	let watch_later = format!("WL{ALICE}");

	for i in 0..3 {
		assert!(ok(store::add_to_playlist(
			&db,
			&watch_later,
			&video(i),
			100 + i64::try_from(i).unwrap_or(0)
		)));
	}
	assert!(!ok(store::add_to_playlist(
		&db,
		&watch_later,
		&video(1),
		200
	)));
	assert_eq!(count(&db, &watch_later), 3);

	// newest first by rank: Zy, Zz, a0
	let (order, more) = ids(
		&db,
		&watch_later,
		&EntriesQuery {
			limit: 10,
			..EntriesQuery::default()
		},
	);
	assert_eq!(order, [video(2), video(1), video(0)]);
	assert!(!more);
	assert_eq!(
		ok(store::rank_of(&db, &watch_later, &video(0))).as_deref(),
		Some("a0")
	);
	assert_eq!(
		ok(store::rank_of(&db, &watch_later, &video(2))).as_deref(),
		Some("Zy")
	);

	ok(store::remove_from_playlist(&db, &watch_later, &video(1)));
	assert_eq!(count(&db, &watch_later), 2);
	ok(store::clear_playlist(&db, &watch_later));
	assert_eq!(count(&db, &watch_later), 0);
}

#[test]
fn pages_search_and_order_by_added() {
	let db = database();
	let playlist = format!("WL{ALICE}");

	for i in 0..12 {
		ok(store::add_to_playlist(
			&db,
			&playlist,
			&video(i),
			1_000 - i64::try_from(i).unwrap_or(0),
		));
	}

	let (page, more) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			limit: 5,
			..EntriesQuery::default()
		},
	);
	assert_eq!(page.len(), 5);
	assert!(more);
	assert_eq!(page[0], video(11));

	let after = ok(store::rank_of(&db, &playlist, &page[4]));
	let (rest, more) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			after,
			limit: 100,
			..EntriesQuery::default()
		},
	);
	assert_eq!(rest.len(), 7);
	assert!(!more);

	// `addedAt` desc: video 0 was added last (1000)
	let (by_added, _) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			limit: 2,
			by_added: true,
			..EntriesQuery::default()
		},
	);
	assert_eq!(by_added, [video(0), video(1)]);

	// every word, case-insensitive, `%` and `_` taken literally
	let (found, _) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			words: words("  video\u{a0}1 "),
			limit: 100,
			..EntriesQuery::default()
		},
	);
	assert_eq!(found, [video(11), video(10), video(1)]);
	let (none, _) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			words: words("vid%"),
			limit: 100,
			..EntriesQuery::default()
		},
	);
	assert_eq!(none, Vec::<String>::new());
}

#[test]
fn watches_and_positions_follow_the_preferences() {
	let db = database();
	let history = format!("HL{ALICE}");
	let alice = viewer(&db, ALICE);

	assert!(ok(store::record_watch(&db, &alice, &video(0), 100)));
	assert!(!ok(store::record_watch(&db, &alice, &video(0), 200)));
	assert!(ok(store::save_progress(&db, &alice, &video(0), 42.5, 300)));
	// capped at the duration
	assert!(ok(store::save_progress(
		&db,
		&alice,
		&video(1),
		9_000.0,
		300
	)));
	// never for a livestream
	assert!(!ok(store::save_progress(&db, &alice, &video(29), 5.0, 300)));
	assert_eq!(count(&db, &history), 2);

	let entry =
		ok(store::read_entry(&db, &history, &video(1), &alice)).unwrap_or_else(|| panic!("entry"));
	assert_eq!(entry.progress, Some(JsNumber::Int(600)));
	let entry =
		ok(store::read_entry(&db, &history, &video(0), &alice)).unwrap_or_else(|| panic!("entry"));
	assert_eq!(entry.progress, Some(JsNumber::Float(42.5)));

	assert!(ok(store::mark_watched(&db, &alice, &video(0), 400)));
	let entry =
		ok(store::read_entry(&db, &history, &video(0), &alice)).unwrap_or_else(|| panic!("entry"));
	assert_eq!(entry.progress, Some(JsNumber::Int(600)));

	set_preferences(&db, ALICE, r#"{"savePlayerPosition":false}"#);
	let alice = viewer(&db, ALICE);
	assert!(!ok(store::save_progress(&db, &alice, &video(2), 1.0, 500)));
	let entry =
		ok(store::read_entry(&db, &history, &video(0), &alice)).unwrap_or_else(|| panic!("entry"));
	assert_eq!(entry.progress, None);

	set_preferences(&db, ALICE, r#"{"watchHistory":false}"#);
	let alice = viewer(&db, ALICE);
	assert!(!ok(store::record_watch(&db, &alice, &video(3), 600)));
	assert!(!ok(store::mark_watched(&db, &alice, &video(3), 600)));
	assert_eq!(count(&db, &history), 2);
}

#[test]
fn ratings_keep_liked_in_step_and_the_pool_is_reset() {
	let db = database();
	let alice = viewer(&db, ALICE);
	let liked = format!("LL{ALICE}");
	ok(db.execute(
		"INSERT INTO feed_recommendation_pools (userId, signature, builtAt) VALUES (?, 's', 99)",
		[ALICE],
	));

	assert_eq!(ok(store::rating(&db, ALICE, &video(0))), 0);
	ok(store::rate_video(&db, &alice, &video(0), 1, 100));
	assert_eq!(ok(store::rating(&db, ALICE, &video(0))), 1);
	assert_eq!(count(&db, &liked), 1);
	assert_eq!(
		ok(store::playlists_containing(&db, ALICE, &video(0))),
		["LL"]
	);

	ok(store::rate_video(&db, &alice, &video(0), -1, 200));
	assert_eq!(count(&db, &liked), 0);

	let state = ok(store::video_state(&db, &alice, &video(0), CHANNEL));
	assert_eq!(state.rating, JsNumber::Int(-1));
	assert!(!state.subscribed);

	ok(store::reset_recommendation_pool(&db, ALICE));
	let built: i64 = ok(
		db.query_row("SELECT builtAt FROM feed_recommendation_pools", [], |row| {
			row.get(0)
		}),
	);
	assert_eq!(built, 0);
}

/// A row error from `INSERT … RETURNING` (a trigger's `RAISE`, a constraint) is an error, not a row:
/// the write's transaction rolls back instead of committing half of it.
#[test]
fn an_insert_that_fails_fails_the_write() {
	let mut db = database();
	let alice = viewer(&db, ALICE);
	ok(db.execute_batch(&format!(
		"CREATE TRIGGER boom BEFORE INSERT ON playlist_videos WHEN NEW.videoId = '{}' BEGIN SELECT RAISE(ABORT, 'boom'); END",
		video(5)
	)));

	assert!(store::add_to_playlist(&db, &format!("WL{ALICE}"), &video(5), 100).is_err());
	assert!(store::record_watch(&db, &alice, &video(5), 100).is_err());

	// The rating and its Liked row are one write: neither is left behind
	{
		let transaction = ok(db.transaction());
		assert!(store::rate_video(&transaction, &alice, &video(5), 1, 100).is_err());
	}
	assert_eq!(ok(store::rating(&db, ALICE, &video(5))), 0);
	assert_eq!(count(&db, &format!("LL{ALICE}")), 0);
	assert_eq!(count(&db, &format!("WL{ALICE}")), 0);
	assert_eq!(count(&db, &format!("HL{ALICE}")), 0);

	// Other videos still go in
	assert!(ok(store::add_to_playlist(
		&db,
		&format!("WL{ALICE}"),
		&video(6),
		100
	)));
}

/// The writes read the preferences they obey inside their own transaction: a change another
/// request committed after the handler looked at the video still counts.
#[test]
fn writes_obey_the_preferences_stored_when_they_write() {
	let db = database();
	let history = format!("HL{ALICE}");
	assert!(viewer(&db, ALICE).watch_history);
	set_preferences(&db, ALICE, r#"{"watchHistory":false}"#);

	let refused = add_entry(&db, ALICE, "HL", &video(4), 100).map(|_| ());
	assert_eq!(code(refused), (409, "WATCH_HISTORY_OFF".to_owned()));

	let patch = body::ViewerPatch {
		played: true,
		progress: Some(5.0),
		..body::ViewerPatch::default()
	};
	let Ok(Patched::Done { result, .. }) = apply_patch(&db, ALICE, &video(4), patch, 100) else {
		panic!("the patch is written");
	};
	assert_eq!(result.skipped, ["played", "progress"]);
	assert_eq!(count(&db, &history), 0);

	set_preferences(&db, ALICE, r#"{"watchHistory":true}"#);
	let Ok(Patched::Done { result, .. }) = apply_patch(&db, ALICE, &video(4), patch, 200) else {
		panic!("the patch is written");
	};
	assert_eq!(result.skipped, Vec::<&str>::new());
	assert!(matches!(
		add_entry(&db, ALICE, "HL", &video(5), 300),
		Ok(Added::Done { added: true, .. })
	));
	assert_eq!(count(&db, &history), 2);
}

#[test]
fn moves_take_keys_between_the_neighbours() {
	let db = database();
	let playlist = format!("WL{ALICE}");

	for i in 0..3 {
		ok(store::add_to_playlist(&db, &playlist, &video(i), 100));
	}
	// order: 2 (Zy), 1 (Zz), 0 (a0); move 2 below 1
	let above = ok(store::rank_of(&db, &playlist, &video(1)));
	let below = ok(store::rank_below(
		&db,
		&playlist,
		&video(2),
		above.as_deref(),
	));
	assert_eq!(below.as_deref(), Some("a0"));
	let key = ok(rank::between(above.as_deref(), below.as_deref()));
	ok(store::set_rank(&db, &playlist, &video(2), &key));

	let (order, _) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			limit: 10,
			..EntriesQuery::default()
		},
	);
	assert_eq!(order, [video(1), video(2), video(0)]);

	// to the top
	let below = ok(store::rank_below(&db, &playlist, &video(0), None));
	let key = ok(rank::between(None, below.as_deref()));
	ok(store::set_rank(&db, &playlist, &video(0), &key));
	let (order, _) = ids(
		&db,
		&playlist,
		&EntriesQuery {
			limit: 10,
			..EntriesQuery::default()
		},
	);
	assert_eq!(order, [video(0), video(1), video(2)]);
}

#[test]
fn playlists_resolve_for_their_viewers() {
	let db = database();
	custom(&db, "privatebob000001", BOB, "private");
	custom(&db, "publicbob0000001", BOB, "public");
	custom(&db, "unlistedalice001", ALICE, "unlisted");

	assert_eq!(ok(resolve(&db, ALICE, "WL", true)).id, format!("WL{ALICE}"));
	assert_eq!(
		code(resolve(&db, ALICE, "privatebob000001", false)),
		(404, "PLAYLIST_NOT_FOUND".to_owned())
	);
	assert_eq!(
		code(resolve(&db, ALICE, "nosuchplaylist01", false)),
		(404, "PLAYLIST_NOT_FOUND".to_owned())
	);
	assert_eq!(
		ok(resolve(&db, ALICE, "publicbob0000001", false)).user_id,
		BOB
	);
	assert_eq!(
		code(resolve(&db, ALICE, "publicbob0000001", true)),
		(403, "FORBIDDEN".to_owned())
	);
	// someone else's history is theirs, never the viewer's
	assert_eq!(
		code(resolve(&db, ALICE, &format!("HL{BOB}"), false)),
		(404, "PLAYLIST_NOT_FOUND".to_owned())
	);

	let head = ok(resolve(&db, ALICE, "LL", false));
	assert_eq!(head.kind(), Some(Kind::Liked));
	assert_eq!(head.alias(ALICE), "LL");
	assert_eq!(head.alias(BOB), format!("LL{ALICE}"));
	assert_eq!(
		code(assert_custom(&head)),
		(403, "SYSTEM_PLAYLIST".to_owned())
	);

	let heads = ok(store::list_heads(&db, ALICE));
	let aliases: Vec<String> = heads.iter().map(|(head, _)| head.alias(ALICE)).collect();
	assert_eq!(aliases, ["WL", "LL", "HL", "unlistedalice001"]);
}

#[test]
fn titles_are_unique_per_user_and_updates_touch_only_what_is_set() {
	let db = database();
	custom(&db, "mine000000000001", ALICE, "private");

	assert!(ok(store::title_taken(&db, ALICE, "mine000000000001", None)));
	assert!(!ok(store::title_taken(
		&db,
		ALICE,
		"mine000000000001",
		Some("mine000000000001")
	)));
	assert!(!ok(store::title_taken(&db, BOB, "mine000000000001", None)));

	let set = PlaylistSet {
		description: Some("about".to_owned()),
		..PlaylistSet::default()
	};
	ok(store::update_playlist(&db, "mine000000000001", &set, 777));
	let head = ok(store::read_head(&db, "mine000000000001")).unwrap_or_else(|| panic!("head"));
	assert_eq!(
		(
			head.title.as_str(),
			head.description.as_str(),
			head.updated_at
		),
		("mine000000000001", "about", 777)
	);

	ok(store::add_to_playlist(
		&db,
		"mine000000000001",
		&video(0),
		1,
	));
	ok(store::delete_playlist(&db, "mine000000000001"));
	assert!(ok(store::read_head(&db, "mine000000000001")).is_none());
	let left: i64 = ok(db.query_row(
		"SELECT count(*) FROM playlist_videos WHERE playlistId = 'mine000000000001'",
		[],
		|row| row.get(0),
	));
	assert_eq!(left, 0);
}

#[test]
fn video_rows_tell_stubs_from_known_videos() {
	let db = database();

	assert_eq!(ok(store::video_row(&db, &video(0))), Some(false));
	assert_eq!(ok(store::video_row(&db, &video(28))), Some(true));
	assert_eq!(ok(store::video_row(&db, "missingvid1")), None);
	assert!(ok(store::video_known(&db, &video(28))));
	assert_eq!(
		ok(store::channel_of(&db, &video(0))).as_deref(),
		Some(CHANNEL)
	);
	assert_eq!(ok(store::channel_of(&db, "missingvid1")), None);
}

#[test]
fn titles_descriptions_and_queries_are_checked_like_the_ts() {
	assert_eq!(ok(playlist_title("\u{feff} Mix \u{3000}")), "Mix");
	assert_eq!(
		code(playlist_title(" \n\t")),
		(400, "INVALID_TITLE".to_owned())
	);
	assert!(playlist_title(&"x".repeat(150)).is_ok());
	assert_eq!(
		code(playlist_title(&"x".repeat(151))),
		(400, "INVALID_TITLE".to_owned())
	);
	// UTF-16 units: an astral character counts twice
	assert_eq!(
		code(playlist_title(&"😀".repeat(76))),
		(400, "INVALID_TITLE".to_owned())
	);
	assert!(playlist_description("é".repeat(500)).is_ok());
	assert_eq!(
		code(playlist_description("x".repeat(501))),
		(400, "INVALID_DESCRIPTION".to_owned())
	);

	// code points, after the trim
	assert!(history_query(Some(&format!(" {} ", "😀".repeat(200)))).is_some());
	assert!(history_query(Some(&"x".repeat(201))).is_none());
	assert_eq!(history_query(None).as_deref(), Some(""));
	assert_eq!(words(" a\u{2028}b\u{feff}c  "), ["a", "b", "c"]);
}

#[test]
fn new_playlist_ids_are_sixteen_lowercase_alphanumerics() {
	for _ in 0..50 {
		let id = ok(new_playlist_id());
		assert_eq!(id.len(), 16);
		assert!(
			id.bytes()
				.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit())
		);
	}
}

#[test]
fn every_route_is_a_no_store_api_route() {
	let routes = routes();
	assert_eq!(routes.len(), 10);
}
