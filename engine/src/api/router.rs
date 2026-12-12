//! The table of API routes the engine answers: method, path pattern, Astro route name, access,
//! limit, `no-store`, and the handler. An area lists its routes once ([`super::areas`]).
//!
//! Matching is deliberately narrow: a request the table doesn't match exactly goes to Bun, which
//! answers it as before. That covers other methods (Bun's 404 or 405 and `OPTIONS`), `HEAD`, a
//! trailing slash, and any path with a `%` (Astro decodes it before matching; the engine doesn't try).

use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

use http::Method;

use super::call::Call;
use super::error::HttpError;
use super::limits::RouteLimit;
use super::reply::Reply;

/// Who may call a route (`route.public`, `route.authorized('user' | 'admin')`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Access {
	/// Anyone the instance's access mode lets through; the viewer may be anonymous.
	Public,
	/// A signed-in user, else 401 `UNAUTHENTICATED`.
	User,
	/// An admin: 401 without a user, 403 `FORBIDDEN` for anyone else.
	Admin,
}

/// What a handler's future resolves to.
pub type HandlerFuture = Pin<Box<dyn Future<Output = Result<Reply, HttpError>> + Send>>;

/// A route handler: takes the request's [`Call`] and answers.
pub type Handler = Arc<dyn Fn(Call) -> HandlerFuture + Send + Sync>;

/// One method on one path.
#[derive(Clone)]
pub struct Route {
	pub method: Method,
	/// The path with `{name}` segments, as axum writes them: `/api/hidden/videos/{id}`.
	pub pattern: &'static str,
	/// Astro's route pattern, the `route` label of the request metrics: `/api/hidden/videos/[id]`.
	pub astro: &'static str,
	pub access: Access,
	pub limit: Option<RouteLimit>,
	/// `RouteOptions.noStore`: every answer `Cache-Control: no-store`, errors included.
	pub no_store: bool,
	pub(crate) handler: Handler,
	segments: Vec<Segment>,
}

impl std::fmt::Debug for Route {
	fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
		f.debug_struct("Route")
			.field("method", &self.method)
			.field("pattern", &self.pattern)
			.field("access", &self.access)
			.finish_non_exhaustive()
	}
}

#[derive(Debug, Clone, PartialEq, Eq)]
enum Segment {
	Literal(&'static str),
	Param(&'static str),
}

impl Route {
	/// A route answering `method` on `pattern` with `handler`; public, no limit, cacheable until
	/// the builder methods say otherwise.
	pub fn new<F, Fut>(
		method: Method,
		pattern: &'static str,
		astro: &'static str,
		handler: F,
	) -> Self
	where
		F: Fn(Call) -> Fut + Send + Sync + 'static,
		Fut: Future<Output = Result<Reply, HttpError>> + Send + 'static,
	{
		let segments = pattern
			.trim_start_matches('/')
			.split('/')
			.map(|segment| {
				segment
					.strip_prefix('{')
					.and_then(|rest| rest.strip_suffix('}'))
					.map_or(Segment::Literal(segment), Segment::Param)
			})
			.collect();

		Self {
			method,
			pattern,
			astro,
			access: Access::Public,
			limit: None,
			no_store: false,
			handler: Arc::new(move |call| Box::pin(handler(call))),
			segments,
		}
	}

	/// `route.authorized('user', …)`.
	#[must_use]
	pub fn user(self) -> Self {
		Self {
			access: Access::User,
			..self
		}
	}

	/// `route.authorized('admin', …)`.
	#[must_use]
	pub fn admin(self) -> Self {
		Self {
			access: Access::Admin,
			..self
		}
	}

	/// `{ noStore: true }`.
	#[must_use]
	pub fn no_store(self) -> Self {
		Self {
			no_store: true,
			..self
		}
	}

	/// `{ limit }`.
	#[must_use]
	pub fn limit(self, limit: RouteLimit) -> Self {
		Self {
			limit: Some(limit),
			..self
		}
	}

	/// The path's parameters when it matches this route's pattern.
	fn matches(&self, path: &str) -> Option<Vec<(&'static str, String)>> {
		let mut params = Vec::new();
		let mut parts = path.strip_prefix('/')?.split('/');

		for segment in &self.segments {
			let part = parts.next()?;

			match segment {
				Segment::Literal(literal) if *literal == part => {}
				Segment::Param(name) if !part.is_empty() => params.push((*name, part.to_owned())),
				_ => return None,
			}
		}

		parts.next().is_none().then_some(params)
	}
}

/// The routes of the enabled areas.
#[derive(Debug, Default, Clone)]
pub struct Router {
	routes: Vec<Route>,
}

impl Router {
	#[must_use]
	pub fn new(routes: Vec<Route>) -> Self {
		Self { routes }
	}

	/// The route for `method` and `path`, with its parameters, or `None` for Bun.
	#[must_use]
	pub fn find(
		&self,
		method: &Method,
		path: &str,
	) -> Option<(&Route, Vec<(&'static str, String)>)> {
		if path.contains('%') || !path.starts_with("/api/") {
			return None;
		}

		self.routes
			.iter()
			.filter(|route| route.method == *method)
			.find_map(|route| route.matches(path).map(|params| (route, params)))
	}

	/// Every route, for docs and tests.
	#[must_use]
	pub fn routes(&self) -> &[Route] {
		&self.routes
	}
}

#[cfg(test)]
mod tests {
	use super::*;

	async fn ok(_call: Call) -> Result<Reply, HttpError> {
		Ok(Reply::no_content())
	}

	#[test]
	fn matches_exact_paths_only() {
		let router = Router::new(vec![
			Route::new(Method::GET, "/api/hidden", "/api/hidden", ok),
			Route::new(
				Method::PUT,
				"/api/hidden/videos/{id}",
				"/api/hidden/videos/[id]",
				ok,
			),
		]);

		assert!(router.find(&Method::GET, "/api/hidden").is_some());
		assert!(router.find(&Method::GET, "/api/hidden/").is_none());
		assert!(router.find(&Method::HEAD, "/api/hidden").is_none());
		assert!(router.find(&Method::POST, "/api/hidden").is_none());

		let (route, params) = router
			.find(&Method::PUT, "/api/hidden/videos/abc")
			.unwrap_or_else(|| panic!("no match"));
		assert_eq!(route.astro, "/api/hidden/videos/[id]");
		assert_eq!(params, [("id", "abc".to_owned())]);

		assert!(router.find(&Method::PUT, "/api/hidden/videos/").is_none());
		assert!(
			router
				.find(&Method::PUT, "/api/hidden/videos/a/b")
				.is_none()
		);
		assert!(
			router
				.find(&Method::PUT, "/api/hidden/videos/a%41")
				.is_none()
		);
	}
}
