//! The image routes end to end through [`ImageService`], with a fake upstream in place of Google: what
//! each route answers, what it leaves to Bun, the transform cache (miss, hit, single flight, eviction),
//! `304`s and the error mapping.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::time::Duration;

use axum::body::Body;
use bytes::Bytes;
use http::{HeaderMap, HeaderName, HeaderValue, Method, Response, StatusCode, Uri};
use http_body_util::BodyExt as _;
use sousvide_engine::auth::media_url::MediaUrls;
use sousvide_engine::auth::secrets::AuthSecrets;
use sousvide_engine::images::cache::hash_key;
use sousvide_engine::images::fetch::{BoxFuture, FetchError, ImageUpstream, UpstreamResponse};
use sousvide_engine::images::{Handled, ImageRequest, ImageService, ImageSettings};
use url::Url;

const SECRET: &str = "an-image-route-test-secret-of-plenty-length";
const SOURCE: &str = "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg";

// ---------- fixtures ----------

/// A directory under the system temp dir, removed on drop.
struct TempDir(PathBuf);

impl TempDir {
	fn new() -> Self {
		let mut suffix = [0u8; 8];
		getrandom::fill(&mut suffix).unwrap_or_else(|e| panic!("{e}"));
		let path = std::env::temp_dir().join(format!(
			"sousvide-images-{:016x}",
			u64::from_le_bytes(suffix)
		));
		std::fs::create_dir_all(&path).unwrap_or_else(|e| panic!("{e}"));
		Self(path)
	}
}

impl Drop for TempDir {
	fn drop(&mut self) {
		let _ = std::fs::remove_dir_all(&self.0);
	}
}

/// A 640×360 JPEG with some detail in it.
fn jpeg() -> Bytes {
	let image = image::RgbImage::from_fn(640, 360, |x, y| {
		let x = u8::try_from(x % 256).unwrap_or(0);
		let y = u8::try_from(y % 256).unwrap_or(0);
		image::Rgb([x, y, x ^ y])
	});
	let mut out = std::io::Cursor::new(Vec::new());
	image
		.write_to(&mut out, image::ImageFormat::Jpeg)
		.unwrap_or_else(|e| panic!("{e}"));
	Bytes::from(out.into_inner())
}

#[derive(Clone)]
struct Canned {
	status: StatusCode,
	headers: Vec<(&'static str, String)>,
	body: Bytes,
}

impl Canned {
	fn ok(content_type: &str, body: Bytes) -> Self {
		Self {
			status: StatusCode::OK,
			headers: vec![
				("content-type", content_type.to_owned()),
				("content-length", body.len().to_string()),
			],
			body,
		}
	}

	fn status(status: StatusCode) -> Self {
		Self {
			status,
			headers: Vec::new(),
			body: Bytes::new(),
		}
	}

	fn redirect(location: &str) -> Self {
		Self {
			status: StatusCode::FOUND,
			headers: vec![("location", location.to_owned())],
			body: Bytes::new(),
		}
	}
}

/// Answers from a table (404 for anything else) and counts what it was asked for.
#[derive(Default)]
struct FakeUpstream {
	answers: Mutex<HashMap<String, Canned>>,
	calls: Mutex<Vec<String>>,
	delay: Option<Duration>,
	total: AtomicUsize,
}

impl FakeUpstream {
	fn with(answers: &[(&str, Canned)]) -> Arc<Self> {
		Self::delayed(answers, None)
	}

	fn delayed(answers: &[(&str, Canned)], delay: Option<Duration>) -> Arc<Self> {
		Arc::new(Self {
			answers: Mutex::new(
				answers
					.iter()
					.map(|(url, canned)| ((*url).to_owned(), canned.clone()))
					.collect(),
			),
			delay,
			..Self::default()
		})
	}

	fn calls_to(&self, url: &str) -> usize {
		self.calls
			.lock()
			.unwrap_or_else(PoisonError::into_inner)
			.iter()
			.filter(|called| *called == url)
			.count()
	}

	fn total(&self) -> usize {
		self.total.load(Ordering::SeqCst)
	}
}

impl ImageUpstream for FakeUpstream {
	fn get(&self, url: &Url) -> BoxFuture<'_, Result<UpstreamResponse, FetchError>> {
		let url = url.to_string();
		Box::pin(async move {
			self.total.fetch_add(1, Ordering::SeqCst);
			self.calls
				.lock()
				.unwrap_or_else(PoisonError::into_inner)
				.push(url.clone());

			if let Some(delay) = self.delay {
				tokio::time::sleep(delay).await;
			}

			let canned = self
				.answers
				.lock()
				.unwrap_or_else(PoisonError::into_inner)
				.get(&url)
				.cloned()
				.unwrap_or_else(|| Canned::status(StatusCode::NOT_FOUND));

			if canned.status == StatusCode::IM_A_TEAPOT {
				return Err(FetchError("connection refused".to_owned()));
			}

			let headers = canned
				.headers
				.iter()
				.map(|(name, value)| {
					(
						HeaderName::from_static(name),
						HeaderValue::from_str(value).unwrap_or_else(|e| panic!("{e}")),
					)
				})
				.collect();

			Ok(UpstreamResponse {
				status: canned.status,
				headers,
				body: Body::from(canned.body),
			})
		})
	}
}

struct Setup {
	dir: TempDir,
	public: bool,
	cache_bytes: u64,
}

impl Setup {
	fn public() -> Self {
		Self {
			dir: TempDir::new(),
			public: true,
			cache_bytes: 64 * 1024 * 1024,
		}
	}

	fn private() -> Self {
		Self {
			public: false,
			..Self::public()
		}
	}

	fn cache_dir(&self) -> PathBuf {
		self.dir.0.join("image-cache")
	}

	fn database(&self) -> PathBuf {
		self.dir.0.join("sousvide.db")
	}

	fn service(&self, upstream: Arc<dyn ImageUpstream>) -> ImageService {
		let settings = ImageSettings {
			cache_dir: self.cache_dir(),
			cache_bytes: self.cache_bytes,
			database_path: self.database(),
			data_dir: self.dir.0.clone(),
			public_mode: self.public,
			invidious_api: true,
			https: false,
			auth_secrets: vec![SECRET.to_owned()],
			upstream_override: None,
		};
		ImageService::new(settings, upstream)
	}
}

fn cache_files(dir: &Path) -> Vec<String> {
	let mut names: Vec<String> = std::fs::read_dir(dir).map_or_else(
		|_| Vec::new(),
		|entries| {
			entries
				.filter_map(Result::ok)
				.map(|entry| entry.file_name().to_string_lossy().into_owned())
				.collect()
		},
	);
	names.sort();
	names
}

/// `/_image` for `src` at `width`×`height`, as Astro's `<Image>` writes it.
fn transform_uri(src: &str, width: u32, height: u32) -> String {
	let href: String = url::form_urlencoded::byte_serialize(src.as_bytes()).collect();
	format!("/_image?href={href}&w={width}&h={height}&f=webp")
}

/// What the service did, with the body read.
enum Outcome {
	Served {
		status: StatusCode,
		headers: HeaderMap,
		body: Bytes,
		route: &'static str,
	},
	Forwarded,
}

impl Outcome {
	#[track_caller]
	fn served(self) -> (StatusCode, HeaderMap, Bytes, &'static str) {
		match self {
			Self::Served {
				status,
				headers,
				body,
				route,
			} => (status, headers, body, route),
			Self::Forwarded => panic!("forwarded to Bun"),
		}
	}

	fn forwarded(&self) -> bool {
		matches!(self, Self::Forwarded)
	}
}

async fn send(
	service: &ImageService,
	method: Method,
	uri: &str,
	headers: &[(&str, &str)],
) -> Outcome {
	send_from(service, method, uri, headers, "203.0.113.7").await
}

async fn send_from(
	service: &ImageService,
	method: Method,
	uri: &str,
	headers: &[(&str, &str)],
	client_ip: &str,
) -> Outcome {
	let uri: Uri = uri.parse().unwrap_or_else(|e| panic!("{e}"));
	let headers: HeaderMap = headers
		.iter()
		.map(|(name, value)| {
			(
				HeaderName::from_bytes(name.as_bytes()).unwrap_or_else(|e| panic!("{e}")),
				HeaderValue::from_str(value).unwrap_or_else(|e| panic!("{e}")),
			)
		})
		.collect();

	match service
		.handle(ImageRequest {
			method: &method,
			uri: &uri,
			headers: &headers,
			client_ip,
		})
		.await
	{
		Handled::Respond { response, route } => {
			let (parts, body) = response.into_parts();
			Outcome::Served {
				status: parts.status,
				headers: parts.headers,
				body: read(Response::new(body)).await,
				route,
			}
		}
		Handled::Forward => Outcome::Forwarded,
	}
}

async fn read(response: Response<Body>) -> Bytes {
	response
		.into_body()
		.collect()
		.await
		.unwrap_or_else(|e| panic!("{e}"))
		.to_bytes()
}

fn header<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
	headers.get(name).and_then(|value| value.to_str().ok())
}

// ---------- /_image ----------

#[tokio::test]
async fn a_transform_is_produced_once_then_served_from_the_cache() {
	let setup = Setup::public();
	let upstream = FakeUpstream::with(&[(SOURCE, Canned::ok("image/jpeg", jpeg()))]);
	let service = setup.service(upstream.clone());
	let uri = transform_uri(SOURCE, 480, 270);

	let (status, headers, body, route) = send(&service, Method::GET, &uri, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(route, "/_image");
	assert_eq!(header(&headers, "content-type"), Some("image/webp"));
	assert_eq!(
		header(&headers, "cache-control"),
		Some("public, max-age=31536000")
	);
	assert_eq!(
		header(&headers, "content-length"),
		Some(body.len().to_string().as_str())
	);
	assert_eq!(header(&headers, "x-content-type-options"), Some("nosniff"));
	assert_eq!(header(&headers, "referrer-policy"), Some("same-origin"));
	assert_eq!(header(&headers, "cross-origin-resource-policy"), None);
	assert_eq!(&body[..4], b"RIFF");
	assert_eq!(&body[8..12], b"WEBP");
	let size = image::load_from_memory(&body).unwrap_or_else(|e| panic!("{e}"));
	assert_eq!((size.width(), size.height()), (480, 270));
	let etag = header(&headers, "etag")
		.unwrap_or_else(|| panic!("no ETag"))
		.to_owned();

	// The file the app's cache would name.
	let key = format!("{SOURCE}|480|270|webp|");
	assert_eq!(
		cache_files(&setup.cache_dir()),
		vec![format!("{}.webp", hash_key(&key))]
	);

	// A hit: same bytes, no new fetch.
	let (status, headers, again, _) = send(&service, Method::GET, &uri, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(again, body);
	assert_eq!(header(&headers, "etag"), Some(etag.as_str()));
	assert_eq!(upstream.calls_to(SOURCE), 1);

	// A revalidation.
	let (status, headers, empty, _) = send(
		&service,
		Method::GET,
		&uri,
		&[("if-none-match", etag.as_str())],
	)
	.await
	.served();
	assert_eq!(status, StatusCode::NOT_MODIFIED);
	assert!(empty.is_empty());
	assert_eq!(header(&headers, "etag"), Some(etag.as_str()));
	assert_eq!(header(&headers, "content-type"), None);

	// HEAD: the headers without the body.
	let (status, headers, empty, _) = send(&service, Method::HEAD, &uri, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert!(empty.is_empty());
	assert_eq!(
		header(&headers, "content-length"),
		Some(body.len().to_string().as_str())
	);

	// A new service over the same directory (a restart) still has it.
	let restarted = setup.service(upstream.clone());
	let (status, _, again, _) = send(&restarted, Method::GET, &uri, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(again, body);
	assert_eq!(upstream.calls_to(SOURCE), 1);
}

#[tokio::test]
async fn concurrent_requests_for_one_transform_share_one_fetch() {
	let setup = Setup::public();
	let upstream = FakeUpstream::delayed(
		&[(SOURCE, Canned::ok("image/jpeg", jpeg()))],
		Some(Duration::from_millis(100)),
	);
	let service = Arc::new(setup.service(upstream.clone()));
	let uri = transform_uri(SOURCE, 320, 180);

	let tasks: Vec<_> = (0..8)
		.map(|_| {
			let service = Arc::clone(&service);
			let uri = uri.clone();
			tokio::spawn(async move { send(&service, Method::GET, &uri, &[]).await.served() })
		})
		.collect();

	let mut bodies = Vec::new();
	for task in tasks {
		let (status, _, body, _) = task.await.unwrap_or_else(|e| panic!("{e}"));
		assert_eq!(status, StatusCode::OK);
		bodies.push(body);
	}

	assert!(bodies.windows(2).all(|pair| pair[0] == pair[1]));
	assert_eq!(upstream.calls_to(SOURCE), 1);
}

#[tokio::test]
async fn the_cache_evicts_the_least_recently_used_transform() {
	let first = "https://i.ytimg.com/vi/aaaaaaaaaaa/hqdefault.jpg";
	let second = "https://i.ytimg.com/vi/bbbbbbbbbbb/hqdefault.jpg";
	let source = jpeg();
	let upstream = FakeUpstream::with(&[
		(first, Canned::ok("image/jpeg", source.clone())),
		(second, Canned::ok("image/jpeg", source)),
	]);

	// Learn one result's size, then allow a little more than one.
	let probe = Setup::public();
	let (_, _, body, _) = send(
		&probe.service(upstream.clone()),
		Method::GET,
		&transform_uri(first, 640, 360),
		&[],
	)
	.await
	.served();

	let setup = Setup {
		cache_bytes: u64::try_from(body.len() * 3 / 2).unwrap_or(u64::MAX),
		..Setup::public()
	};
	let service = setup.service(upstream.clone());

	for uri in [
		transform_uri(first, 640, 360),
		transform_uri(second, 640, 360),
	] {
		let (status, ..) = send(&service, Method::GET, &uri, &[]).await.served();
		assert_eq!(status, StatusCode::OK);
	}
	assert_eq!(cache_files(&setup.cache_dir()).len(), 1);
	assert_eq!(service.cache().size().await, body.len() as u64);

	// `first` was evicted: it is produced again.
	send(&service, Method::GET, &transform_uri(first, 640, 360), &[])
		.await
		.served();
	assert_eq!(upstream.calls_to(first), 3);
	assert_eq!(upstream.calls_to(second), 1);
}

#[tokio::test]
async fn transform_errors_map_to_astros_statuses() {
	let setup = Setup::public();
	let elsewhere = "https://i.ytimg.com/vi/ccccccccccc/hqdefault.jpg";
	let upstream = FakeUpstream::with(&[
		(
			"https://i.ytimg.com/vi/notanimage0/hqdefault.jpg",
			Canned::ok("image/jpeg", Bytes::from_static(b"not an image")),
		),
		(
			"https://i.ytimg.com/vi/redirectoff/hqdefault.jpg",
			Canned::redirect("https://example.com/x.jpg"),
		),
		(
			"https://i.ytimg.com/vi/redirecton0/hqdefault.jpg",
			Canned::redirect(elsewhere),
		),
		(elsewhere, Canned::ok("image/jpeg", jpeg())),
		(
			"https://i.ytimg.com/vi/unreachable/hqdefault.jpg",
			Canned::status(StatusCode::IM_A_TEAPOT),
		),
	]);
	let service = setup.service(upstream.clone());

	let cases: [(String, StatusCode, &[u8]); 9] = [
		(
			transform_uri("https://example.com/a.jpg", 480, 270),
			StatusCode::FORBIDDEN,
			b"Forbidden",
		),
		(
			transform_uri("http://i.ytimg.com/vi/x/a.jpg", 480, 270),
			StatusCode::FORBIDDEN,
			b"Forbidden",
		),
		(
			transform_uri(SOURCE, 481, 270),
			StatusCode::BAD_REQUEST,
			b"Unsupported image size",
		),
		(
			format!(
				"/_image?href={}&w=480&h=270&f=avif",
				url::form_urlencoded::byte_serialize(SOURCE.as_bytes()).collect::<String>()
			),
			StatusCode::BAD_REQUEST,
			b"Unsupported image size",
		),
		(
			"/_image?w=480&f=webp".to_owned(),
			StatusCode::INTERNAL_SERVER_ERROR,
			b"Internal Server Error",
		),
		(
			transform_uri(SOURCE, 480, 270),
			StatusCode::NOT_FOUND,
			b"Not Found",
		),
		(
			transform_uri("https://i.ytimg.com/vi/redirectoff/hqdefault.jpg", 480, 270),
			StatusCode::NOT_FOUND,
			b"Not Found",
		),
		(
			transform_uri("https://i.ytimg.com/vi/unreachable/hqdefault.jpg", 480, 270),
			StatusCode::NOT_FOUND,
			b"Not Found",
		),
		(
			transform_uri("https://i.ytimg.com/vi/notanimage0/hqdefault.jpg", 480, 270),
			StatusCode::INTERNAL_SERVER_ERROR,
			b"Internal Server Error",
		),
	];

	for (uri, expected, text) in cases {
		let (status, headers, body, _) = send(&service, Method::GET, &uri, &[]).await.served();
		assert_eq!(status, expected, "{uri}");
		assert_eq!(&body[..], text, "{uri}");
		assert_eq!(header(&headers, "content-type"), None, "{uri}");
	}

	// Refused sources are never fetched; the redirect off the allow-list is not followed.
	assert_eq!(upstream.calls_to("https://example.com/a.jpg"), 0);
	assert_eq!(upstream.calls_to("https://example.com/x.jpg"), 0);

	// A redirect that stays on the allow-list is followed.
	let (status, headers, ..) = send(
		&service,
		Method::GET,
		&transform_uri("https://i.ytimg.com/vi/redirecton0/hqdefault.jpg", 480, 270),
		&[],
	)
	.await
	.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(header(&headers, "content-type"), Some("image/webp"));

	// Nothing failed into the cache.
	assert_eq!(cache_files(&setup.cache_dir()).len(), 1);
}

#[tokio::test]
async fn bun_answers_what_the_engine_does_not_own() {
	let setup = Setup::public();
	let service = setup.service(FakeUpstream::with(&[]));

	for (method, uri, headers) in [
		(Method::POST, transform_uri(SOURCE, 480, 270), &[][..]),
		(
			Method::GET,
			"/_image?href=%2Fbanner.png&w=480&f=webp".to_owned(),
			&[][..],
		),
		(
			Method::GET,
			"/vi/dQw4w9WgXcQ/default%2Ejpg".to_owned(),
			&[][..],
		),
		(Method::GET, "/vi/dQw4w9WgXcQ/".to_owned(), &[][..]),
		(Method::GET, "/img/usr/a//b".to_owned(), &[][..]),
		(Method::GET, "/avatars/aaaaaaaaaaaaaaaa".to_owned(), &[][..]),
		(Method::GET, "/elsewhere".to_owned(), &[][..]),
		(
			Method::GET,
			format!("{}&next=/watch", transform_uri(SOURCE, 480, 270)),
			&[("sec-fetch-site", "cross-site")][..],
		),
		// Invidious credentials on its routes: Bun resolves the token.
		(
			Method::GET,
			"/vi/dQw4w9WgXcQ/default.jpg".to_owned(),
			&[("authorization", "Bearer svt_x")][..],
		),
		(
			Method::GET,
			"/vi/dQw4w9WgXcQ/default.jpg".to_owned(),
			&[("cookie", "SID=svt_x")][..],
		),
	] {
		assert!(
			send(&service, method.clone(), &uri, headers)
				.await
				.forwarded(),
			"{method} {uri}"
		);
	}
}

#[tokio::test]
async fn the_anonymous_budget_limits_signed_out_transforms() {
	let setup = Setup::public();
	let service = setup.service(FakeUpstream::with(&[]));
	// Refused sources are cheap, and still spend the budget.
	let uri = transform_uri("https://example.com/a.jpg", 480, 270);

	for _ in 0..300 {
		let (status, ..) = send(&service, Method::GET, &uri, &[]).await.served();
		assert_eq!(status, StatusCode::FORBIDDEN);
	}

	let (status, headers, ..) = send(&service, Method::GET, &uri, &[]).await.served();
	assert_eq!(status, StatusCode::TOO_MANY_REQUESTS);
	assert!(header(&headers, "retry-after").is_some());

	// Another client has its own bucket.
	let (status, ..) = send_from(&service, Method::GET, &uri, &[], "198.51.100.9")
		.await
		.served();
	assert_eq!(status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn a_private_instance_leaves_signed_out_transforms_to_bun() {
	let setup = Setup::private();
	let upstream = FakeUpstream::with(&[(SOURCE, Canned::ok("image/jpeg", jpeg()))]);
	let service = setup.service(upstream.clone());

	assert!(
		send(&service, Method::GET, &transform_uri(SOURCE, 480, 270), &[])
			.await
			.forwarded()
	);
	assert_eq!(upstream.total(), 0);
}

// ---------- the thumbnail proxies ----------

#[tokio::test]
async fn thumbnails_stream_from_google_with_the_routes_headers() {
	let setup = Setup::public();
	let thumbnail = Bytes::from_static(b"\xff\xd8\xff thumbnail bytes");
	let upstream = FakeUpstream::with(&[
		(
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
			Canned::ok("image/jpeg", thumbnail.clone()),
		),
		(
			"https://i.ytimg.com/vi_webp/dQw4w9WgXcQ/hqdefault.webp",
			Canned::ok("image/webp", thumbnail.clone()),
		),
		(
			"https://yt3.ggpht.com/ytc/abc=s88-c-k",
			Canned::ok("image/png; charset=binary", thumbnail.clone()),
		),
	]);
	let service = setup.service(upstream.clone());

	// `/vi`, with the Invidious alias and the media CORS headers.
	let (status, headers, body, route) =
		send(&service, Method::GET, "/vi/dQw4w9WgXcQ/maxres.jpg", &[])
			.await
			.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(route, "/vi/[id]/[file]");
	assert_eq!(body, thumbnail);
	assert_eq!(header(&headers, "content-type"), Some("image/jpeg"));
	assert_eq!(
		header(&headers, "cache-control"),
		Some("public, max-age=86400, immutable")
	);
	assert_eq!(
		header(&headers, "content-security-policy"),
		Some("default-src 'none'; sandbox")
	);
	assert_eq!(header(&headers, "access-control-allow-origin"), Some("*"));
	assert_eq!(
		header(&headers, "access-control-expose-headers"),
		Some("Content-Length, Content-Range, Accept-Ranges")
	);
	assert_eq!(
		header(&headers, "content-length"),
		Some(thumbnail.len().to_string().as_str())
	);
	assert_eq!(header(&headers, "cross-origin-resource-policy"), None);

	// `/img`: WebP from `vi_webp`, and the same-origin resource policy.
	let (status, headers, body, route) = send(
		&service,
		Method::GET,
		"/img/dQw4w9WgXcQ/hqdefault.webp",
		&[],
	)
	.await
	.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(route, "/img/[id]/[filename]");
	assert_eq!(body, thumbnail);
	assert_eq!(header(&headers, "content-type"), Some("image/webp"));
	assert_eq!(
		header(&headers, "cross-origin-resource-policy"),
		Some("same-origin")
	);
	assert_eq!(header(&headers, "access-control-allow-origin"), None);

	// `/img/usr` and `/ggpht` go to yt3.ggpht.com; the content type is passed on as sent.
	for (uri, pattern) in [
		("/img/usr/ytc/abc=s88-c-k", "/img/usr/[...path]"),
		("/ggpht/ytc/abc=s88-c-k", "/ggpht/[...path]"),
	] {
		let (status, headers, body, route) = send(&service, Method::GET, uri, &[]).await.served();
		assert_eq!(status, StatusCode::OK, "{uri}");
		assert_eq!(route, pattern);
		assert_eq!(body, thumbnail);
		assert_eq!(
			header(&headers, "content-type"),
			Some("image/png; charset=binary")
		);
	}

	// HEAD keeps the length and drops the body.
	let (status, headers, body, _) =
		send(&service, Method::HEAD, "/vi/dQw4w9WgXcQ/maxres.jpg", &[])
			.await
			.served();
	assert_eq!(status, StatusCode::OK);
	assert!(body.is_empty());
	assert_eq!(
		header(&headers, "content-length"),
		Some(thumbnail.len().to_string().as_str())
	);
}

#[tokio::test]
async fn thumbnail_upstream_failures_are_404_or_502() {
	let setup = Setup::public();
	let upstream = FakeUpstream::with(&[
		(
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/sddefault.jpg",
			Canned::ok("text/html", Bytes::from_static(b"<html>")),
		),
		(
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg",
			Canned::status(StatusCode::SERVICE_UNAVAILABLE),
		),
		(
			"https://i.ytimg.com/vi/dQw4w9WgXcQ/default.jpg",
			Canned::status(StatusCode::IM_A_TEAPOT),
		),
	]);
	let service = setup.service(upstream);

	// Upstream failures: 404 stays 404, a non-image or any other failure is a 502.
	for (uri, expected) in [
		("/vi/dQw4w9WgXcQ/hq720.jpg", StatusCode::NOT_FOUND),
		("/vi/dQw4w9WgXcQ/sddefault.jpg", StatusCode::BAD_GATEWAY),
		("/vi/dQw4w9WgXcQ/mqdefault.jpg", StatusCode::BAD_GATEWAY),
		("/vi/dQw4w9WgXcQ/default.jpg", StatusCode::BAD_GATEWAY),
		("/img/dQw4w9WgXcQ/hq720.jpg", StatusCode::NOT_FOUND),
	] {
		let (status, headers, body, _) = send(&service, Method::GET, uri, &[]).await.served();
		assert_eq!(status, expected, "{uri}");
		assert!(body.is_empty(), "{uri}");
		assert_eq!(header(&headers, "content-type"), None, "{uri}");
	}
}

#[tokio::test]
async fn invalid_thumbnail_paths_are_refused_without_a_fetch() {
	let setup = Setup::public();
	let upstream = FakeUpstream::with(&[]);
	let service = setup.service(upstream.clone());

	let invidious_404 = r#"{"error":"Invalid image"}"#;

	for (uri, expected, content_type, body) in [
		(
			"/vi/short/default.jpg",
			StatusCode::NOT_FOUND,
			Some("application/json; charset=utf-8"),
			invidious_404,
		),
		(
			"/vi/dQw4w9WgXcQ/evil.jpg",
			StatusCode::NOT_FOUND,
			Some("application/json; charset=utf-8"),
			invidious_404,
		),
		(
			"/ggpht/a/../b",
			StatusCode::NOT_FOUND,
			Some("application/json; charset=utf-8"),
			invidious_404,
		),
		("/img/short/default.jpg", StatusCode::BAD_REQUEST, None, ""),
		(
			"/img/dQw4w9WgXcQ/evil.jpg",
			StatusCode::BAD_REQUEST,
			None,
			"",
		),
		(
			"/img/usr/a/../b",
			StatusCode::BAD_REQUEST,
			Some("application/json;charset=utf-8"),
			r#"{"errorMessage":"invalid image path"}"#,
		),
	] {
		let (status, headers, got, _) = send(&service, Method::GET, uri, &[]).await.served();
		assert_eq!(status, expected, "{uri}");
		assert_eq!(header(&headers, "content-type"), content_type, "{uri}");
		assert_eq!(&got[..], body.as_bytes(), "{uri}");
	}

	assert_eq!(upstream.total(), 0);
}

#[tokio::test]
async fn a_private_instance_serves_signed_thumbnail_urls_only() {
	let setup = Setup::private();
	let thumbnail = Bytes::from_static(b"\xff\xd8\xff thumbnail");
	let upstream = FakeUpstream::with(&[(
		"https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
		Canned::ok("image/jpeg", thumbnail.clone()),
	)]);
	let service = setup.service(upstream.clone());

	for uri in [
		"/vi/dQw4w9WgXcQ/hqdefault.jpg",
		"/img/dQw4w9WgXcQ/hqdefault.jpg",
		"/avatars/aaaaaaaaaaaaaaaa/0123456789abcdef.webp",
		"/vi/dQw4w9WgXcQ/hqdefault.jpg?sve=1&sigh=forged",
	] {
		assert!(
			send(&service, Method::GET, uri, &[]).await.forwarded(),
			"{uri}"
		);
	}
	assert_eq!(upstream.total(), 0);

	let secrets = AuthSecrets::new(vec![SECRET.to_owned()]).unwrap_or_else(|e| panic!("{e}"));
	let now_s = i64::try_from(sousvide_engine::unix_ms() / 1000).unwrap_or(i64::MAX);
	let signed = MediaUrls::new(&secrets)
		.aux_url("http://localhost", "/vi/dQw4w9WgXcQ/hqdefault.jpg", now_s)
		.unwrap_or_else(|e| panic!("{e:?}"));
	let signed = signed
		.strip_prefix("http://localhost")
		.unwrap_or_else(|| panic!("{signed}"));

	let (status, _, body, _) = send(&service, Method::GET, signed, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(body, thumbnail);
}

// ---------- avatars ----------

fn avatar_database(path: &Path) {
	let writer = rusqlite::Connection::open(path).unwrap_or_else(|e| panic!("{e}"));
	writer
		.execute_batch(
			"PRAGMA journal_mode = WAL;
			CREATE TABLE users (id text PRIMARY KEY, role text NOT NULL DEFAULT 'user');
			CREATE TABLE sessions (id text PRIMARY KEY, userId text NOT NULL, revokedAt integer);
			CREATE TABLE user_avatars (userId text PRIMARY KEY, source text NOT NULL, etag text NOT NULL,
				large blob NOT NULL, small blob NOT NULL, updatedAt integer NOT NULL);
			INSERT INTO user_avatars VALUES
				('aaaaaaaaaaaaaaaa', 'upload', '0123456789abcdef', x'4c41524745', x'534d414c4c', 0);",
		)
		.unwrap_or_else(|e| panic!("{e}"));
}

#[tokio::test]
async fn avatars_come_from_the_database() {
	let setup = Setup::public();
	avatar_database(&setup.database());
	let service = setup.service(FakeUpstream::with(&[]));
	let path = "/avatars/aaaaaaaaaaaaaaaa/0123456789abcdef.webp";

	let (status, headers, body, route) = send(&service, Method::GET, path, &[]).await.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(route, "/avatars/[userId]/[etag].webp");
	assert_eq!(&body[..], b"LARGE");
	assert_eq!(header(&headers, "content-type"), Some("image/webp"));
	assert_eq!(header(&headers, "etag"), Some("\"0123456789abcdef\""));
	assert_eq!(
		header(&headers, "cache-control"),
		Some("public, max-age=31536000, immutable")
	);
	assert_eq!(
		header(&headers, "cross-origin-resource-policy"),
		Some("same-origin")
	);

	let (status, _, body, _) = send(&service, Method::GET, &format!("{path}?s=64"), &[])
		.await
		.served();
	assert_eq!(status, StatusCode::OK);
	assert_eq!(&body[..], b"SMALL");

	let (status, headers, body, _) = send(
		&service,
		Method::GET,
		path,
		&[("if-none-match", "W/\"0123456789abcdef\"")],
	)
	.await
	.served();
	assert_eq!(status, StatusCode::NOT_MODIFIED);
	assert!(body.is_empty());
	assert_eq!(header(&headers, "etag"), Some("\"0123456789abcdef\""));

	let (status, headers, body, _) = send(
		&service,
		Method::GET,
		"/avatars/aaaaaaaaaaaaaaaa/fedcba9876543210.webp",
		&[],
	)
	.await
	.served();
	assert_eq!(status, StatusCode::NOT_FOUND);
	assert_eq!(
		header(&headers, "content-type"),
		Some("application/json;charset=utf-8")
	);
	assert_eq!(
		&body[..],
		br#"{"error":{"code":"NOT_FOUND","message":"No such avatar"}}"#
	);

	for uri in [
		"/avatars/AAAAAAAAAAAAAAAA/0123456789abcdef.webp",
		"/avatars/aaaaaaaaaaaaaaaa/0123456789ABCDEF.webp",
		"/avatars/aaaaaaaaaaaaaaaa/0123456789abcdef.webp?s=128",
	] {
		let (status, _, body, _) = send(&service, Method::GET, uri, &[]).await.served();
		assert_eq!(status, StatusCode::BAD_REQUEST, "{uri}");
		assert_eq!(
			&body[..],
			br#"{"error":{"code":"INVALID_AVATAR_PATH","message":"Invalid avatar path"}}"#
		);
	}
}

#[tokio::test]
async fn a_database_the_engine_cannot_read_leaves_avatars_to_bun() {
	let setup = Setup::public();
	// No database file at all: the read-only open fails.
	let service = setup.service(FakeUpstream::with(&[]));

	assert!(
		send(
			&service,
			Method::GET,
			"/avatars/aaaaaaaaaaaaaaaa/0123456789abcdef.webp",
			&[]
		)
		.await
		.forwarded()
	);
}
