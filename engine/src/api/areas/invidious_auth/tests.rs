//! The area's reads against the app's migrated schema, its envelope, and its query parsing.

use std::path::Path;

use rusqlite::{Connection, params};

use super::*;
use crate::db::migrate;

const ALICE: &str = "alice00000000001";
const BOB: &str = "bob0000000000001";
const CHANNEL: &str = "UCaaaaaaaaaaaaaaaaaaaaaa";
const OTHER: &str = "UCbbbbbbbbbbbbbbbbbbbbbb";
const NOW: i64 = 1_700_000_000_000;
const DAY: i64 = 86_400_000;

fn ok<T, E: std::fmt::Debug>(result: Result<T, E>) -> T {
	result.unwrap_or_else(|e| panic!("{e:?}"))
}

fn video(i: usize) -> String {
	format!("vid{i:08}")
}

/// A migrated database: alice and bob with their system playlists, two channels alice subscribes
/// to, and 20 videos of the first, one a day back from `NOW`.
fn database() -> Connection {
	let mut connection = ok(Connection::open_in_memory());
	let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../packages/app/src/db/migrations");
	let migrations = ok(migrate::read_migrations(&dir));
	ok(migrate::run(&mut connection, &migrations, || 1));

	for (id, title) in [(CHANNEL, "Chan"), (OTHER, "Other")] {
		ok(connection.execute(
			"INSERT INTO channels (id, title, createdAt) VALUES (?, ?, 1)",
			params![id, title],
		));
	}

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

	for id in [CHANNEL, OTHER] {
		ok(connection.execute(
			"INSERT INTO subscriptions (userId, channelId, createdAt) VALUES (?, ?, 1)",
			params![ALICE, id],
		));
	}

	for i in 0..20_i64 {
		let published = NOW - i * DAY - 1000;
		ok(connection.execute(
			"INSERT INTO videos (id, channelId, title, duration, views, type, publishedAt, updatedAt) VALUES (?, ?, ?, 600, ?, 'video', ?, 1)",
			params![video(usize::try_from(i).unwrap_or(0)), CHANNEL, format!("Video {i}"), i * 10, published],
		));
	}

	connection
}

/// A signer with a fixed secret.
fn media_urls() -> crate::auth::media_url::MediaUrls {
	let secrets = ok(crate::auth::secrets::AuthSecrets::new(vec!["x".repeat(32)]));
	crate::auth::media_url::MediaUrls::new(&secrets)
}

fn ids(videos: &[store::FeedVideo]) -> Vec<String> {
	videos.iter().map(|video| video.id.clone()).collect()
}

#[test]
fn the_feed_filters_and_pages_as_bun_s_query() {
	let connection = database();
	let since = NOW - 30 * DAY;

	let page = ok(store::feed(&connection, ALICE, since, 5, 0));
	// `limit + 1` rows, newest first
	assert_eq!(ids(&page), (0..6).map(video).collect::<Vec<_>>());
	assert_eq!(
		page[0].channel,
		Some((CHANNEL.to_owned(), Some("Chan".to_owned())))
	);

	let next = ok(store::feed(&connection, ALICE, since, 5, 5));
	assert_eq!(next[0].id, video(5));

	// Hidden videos and channels, members-only, unavailable, other types and old videos are out
	ok(connection.execute(
		"INSERT INTO hidden_videos (userId, videoId, createdAt) VALUES (?, ?, 1)",
		params![ALICE, video(0)],
	));
	ok(connection.execute("UPDATE videos SET membersOnly = 1 WHERE id = ?", [video(1)]));
	ok(connection.execute("UPDATE videos SET unavailable = 1 WHERE id = ?", [video(2)]));
	ok(connection.execute("UPDATE videos SET type = 'short' WHERE id = ?", [video(3)]));
	ok(connection.execute(
		"UPDATE videos SET publishedAt = ? WHERE id = ?",
		params![since - 1, video(4)],
	));
	let page = ok(store::feed(&connection, ALICE, since, 3, 0));
	assert_eq!(ids(&page), [video(5), video(6), video(7), video(8)]);

	ok(connection.execute(
		"INSERT INTO hidden_channels (userId, channelId, createdAt) VALUES (?, ?, 1)",
		params![ALICE, CHANNEL],
	));
	assert_eq!(ok(store::feed(&connection, ALICE, since, 3, 0)).len(), 0);
	// Bob subscribes to nothing
	assert_eq!(ok(store::feed(&connection, BOB, since, 3, 0)).len(), 0);
}

#[test]
fn a_feed_video_prints_as_channel_video() {
	let connection = database();
	ok(connection.execute(
		"UPDATE videos SET scheduledAt = 5, duration = NULL, views = NULL WHERE id = ?",
		[video(0)],
	));
	let mut page = ok(store::feed(&connection, ALICE, NOW - 30 * DAY, 1, 0));
	let urls = media_urls();
	let links = Links {
		urls: &urls,
		origin: "http://sousvide.test",
		now_s: NOW / 1000,
	};
	let document = ok(docs::channel_video(links, page.remove(0), NOW));
	let json = ok(serde_json::to_value(&document));

	let keys: Vec<&str> = json.as_object().map_or_else(Vec::new, |object| {
		object.keys().map(String::as_str).collect()
	});
	let mut expected = vec![
		"type",
		"title",
		"videoId",
		"videoThumbnails",
		"lengthSeconds",
		"author",
		"authorId",
		"authorUrl",
		"published",
		"publishedText",
		"viewCount",
		"liveNow",
		"premium",
		"isUpcoming",
	];
	expected.sort_unstable();
	let mut sorted = keys.clone();
	sorted.sort_unstable();
	assert_eq!(sorted, expected);

	assert_eq!(json["type"], "shortVideo");
	assert_eq!(json["lengthSeconds"], 0);
	assert_eq!(json["viewCount"], 0);
	assert_eq!(json["author"], "Chan");
	assert_eq!(json["authorUrl"], format!("/channel/{CHANNEL}"));
	assert_eq!(json["published"], (NOW - 1000) / 1000);
	assert_eq!(json["publishedText"], "1 second ago");
	assert_eq!(json["isUpcoming"], true);
	assert_eq!(json["videoThumbnails"].as_array().map(Vec::len), Some(9));
	assert_eq!(json["videoThumbnails"][3]["quality"], "high");
}

#[test]
fn entries_page_by_offset_in_rank_order() {
	let connection = database();
	let playlist = format!("WL{ALICE}");

	for (i, rank) in ["a3", "a1", "a2", "a0"].iter().enumerate() {
		ok(connection.execute(
			"INSERT INTO playlist_videos (playlistId, videoId, rank, addedAt) VALUES (?, ?, ?, 1)",
			params![playlist, video(i), rank],
		));
	}

	let all = ok(store::entries(&connection, &playlist, 0, 100));
	let order: Vec<&str> = all.iter().map(|entry| entry.rank.as_str()).collect();
	assert_eq!(order, ["a0", "a1", "a2", "a3"]);
	assert_eq!(all[0].video_id, video(3));
	assert_eq!(all[0].channel_title.as_deref(), Some("Chan"));

	let page = ok(store::entries(&connection, &playlist, 1, 2));
	assert_eq!(page.len(), 2);
	assert_eq!(page[0].rank, "a1");
	assert_eq!(ok(store::entries(&connection, &playlist, 0, 0)).len(), 0);

	assert_eq!(
		ok(store::entry_ids(&connection, &playlist, 2, 40)),
		[video(2), video(0)]
	);
	assert_eq!(ok(store::entry_index(&connection, &playlist, "a2")), 2);
	assert_eq!(ok(store::entry_index(&connection, &playlist, "a0")), 0);
	assert_eq!(
		ok(store::entry_video_id(&connection, &playlist, "a1")),
		Some(video(1))
	);
	assert_eq!(
		ok(store::entry_video_id(&connection, &playlist, "zz")),
		None
	);
	assert_eq!(
		ok(store::entry(&connection, &playlist, &video(2))).map(|entry| entry.rank),
		Some("a2".to_owned())
	);
}

#[test]
fn the_playlist_list_leaves_history_out() {
	let connection = database();
	ok(connection.execute(
		"INSERT INTO playlists (id, userId, kind, title, description, privacy, createdAt, updatedAt) VALUES ('mine', ?, NULL, 'Mine', '<b>', 'public', 9, 1700000000999)",
		[ALICE],
	));
	ok(connection.execute(
		"UPDATE users SET displayName = 'Alice A.' WHERE id = ?",
		[ALICE],
	));

	let heads = ok(store::playlists(&connection, ALICE));
	let listed: Vec<&str> = heads.iter().map(|head| head.id.as_str()).collect();
	assert_eq!(
		listed,
		[
			format!("WL{ALICE}"),
			format!("LL{ALICE}"),
			"mine".to_owned()
		]
	);

	let urls = media_urls();
	let links = Links {
		urls: &urls,
		origin: "http://sousvide.test",
		now_s: NOW / 1000,
	};
	let mine = heads
		.into_iter()
		.find(|head| head.id == "mine")
		.unwrap_or_else(|| panic!("no playlist"));
	let json = ok(serde_json::to_string(&ok(docs::playlist(
		links,
		mine,
		Vec::new(),
		0,
	))));
	assert_eq!(
		json,
		r#"{"type":"invidiousPlaylist","title":"Mine","playlistId":"mine","author":"Alice A.","authorId":null,"authorUrl":null,"authorThumbnails":[],"description":"<b>","descriptionHtml":"&lt;b&gt;","videoCount":0,"viewCount":0,"updated":1700000000,"isListed":true,"privacy":"Public","videos":[]}"#
	);
}

#[test]
fn feed_pagination_reads_numbers_as_javascript() {
	assert_eq!(feed_pagination(None), (40, 0));
	assert_eq!(feed_pagination(Some("max_results=10&page=3")), (10, 20));
	// `Number('')` is 0, clamped up to 1; NaN and fractions fall back
	assert_eq!(feed_pagination(Some("max_results=")), (1, 0));
	assert_eq!(feed_pagination(Some("max_results=abc&page=1.5")), (40, 0));
	assert_eq!(
		feed_pagination(Some("max_results=1e3&page=0x2")),
		(100, 100)
	);
	assert_eq!(feed_pagination(Some("max_results=-5&page=-2")), (1, 0));
	// The offset stops at 1000
	assert_eq!(
		feed_pagination(Some("max_results=100&page=99")),
		(100, 1000)
	);
	assert_eq!(feed_pagination(Some("page=9007199254740991")), (40, 1000));
}

fn body(reply: &Reply) -> String {
	String::from_utf8_lossy(reply.body.as_deref().unwrap_or_default()).into_owned()
}

#[test]
fn errors_take_upstream_s_envelope() {
	let reply = envelope(Err(HttpError::new(
		StatusCode::NOT_FOUND,
		"PLAYLIST_NOT_FOUND",
		"Playlist does not exist.",
	)));
	assert_eq!(reply.status, StatusCode::NOT_FOUND);
	assert_eq!(body(&reply), r#"{"error":"Playlist does not exist."}"#);
	assert_eq!(
		reply.headers.get(header::CONTENT_TYPE),
		Some(&HeaderValue::from_static("application/json; charset=utf-8"))
	);
	assert_eq!(
		reply.headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN),
		Some(&HeaderValue::from_static("*"))
	);

	let internal = envelope(Err(HttpError::internal("boom")));
	assert_eq!(internal.status, StatusCode::INTERNAL_SERVER_ERROR);
	assert_eq!(body(&internal), r#"{"error":"Internal server error"}"#);

	let done = envelope(Ok(Reply::no_content()));
	assert_eq!(done.status, StatusCode::NO_CONTENT);
	assert!(done.body.is_none());
	assert_eq!(
		done.headers.get(header::ACCESS_CONTROL_ALLOW_ORIGIN),
		Some(&HeaderValue::from_static("*"))
	);

	let limited = too_many_requests(7);
	assert_eq!(
		body(&limited),
		r#"{"error":"Too many requests. Try again later"}"#
	);
	assert_eq!(
		limited.headers.get(header::RETRY_AFTER),
		Some(&HeaderValue::from(7))
	);
}

#[test]
fn a_title_already_taken_is_a_bad_request() {
	let error = title_error(library::title_taken());
	assert_eq!(error.status, StatusCode::BAD_REQUEST);
	assert_eq!(error.message, "A playlist with this title already exists.");
	assert_eq!(
		title_error(HttpError::not_found()).status,
		StatusCode::NOT_FOUND
	);
	assert_eq!(
		checked_title("  <> ").map_err(|error| error.message),
		Err("Invalid title.".into())
	);
	assert_eq!(ok(checked_title(" a<b> ")), " ab ");
}

#[test]
fn routes_exist_once_per_method_and_path() {
	let routes = routes();
	assert_eq!(routes.len(), 17);

	for (at, route) in routes.iter().enumerate() {
		assert!(route.pattern.starts_with(PREFIX), "{}", route.pattern);
		assert!(route.no_store, "{}", route.pattern);
		assert!(
			!routes[..at]
				.iter()
				.any(|other| other.method == route.method && other.pattern == route.pattern),
			"{} {}",
			route.method,
			route.pattern
		);
	}
}

/// The playlist bodies report their first invalid key in the schemas' declaration order, as
/// arktype 3.0.5 does for the app's `bodySchema` and `patchSchema`.
#[test]
fn playlist_bodies_check_keys_in_declaration_order() {
	fn message<T: std::fmt::Debug>(result: Result<T, HttpError>) -> String {
		match result {
			Ok(value) => format!("OK {value:?}"),
			Err(error) => error.message.into_owned(),
		}
	}
	let js = |text: &str| ok(crate::api::body::decode(text.as_bytes())).value;
	let number = "Invalid input: expected string, received number";
	let boolean = "Invalid input: expected string, received boolean";

	assert_eq!(
		message(create_fields(&js(r#"{"privacy":1,"title":true}"#))),
		boolean
	);
	assert_eq!(
		message(create_fields(&js(r#"{"title":1,"privacy":true}"#))),
		number
	);
	assert_eq!(
		message(patch_fields(&js(r#"{"privacy":1,"title":true}"#))),
		boolean
	);
	assert_eq!(
		message(patch_fields(&js(r#"{"description":1,"title":true}"#))),
		boolean
	);
	assert_eq!(
		message(patch_fields(&js(r#"{"privacy":1,"description":true}"#))),
		boolean
	);
	assert_eq!(
		message(patch_fields(&js(
			r#"{"privacy":true,"description":1,"title":"x"}"#
		))),
		number
	);
}
