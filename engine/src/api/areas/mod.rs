//! The API areas, one `api:<area>` feature each. An area is a module with a `routes()` function and
//! a line in [`AREAS`]; nothing else in the API core changes when one is added.

pub mod account;
pub mod hidden;
pub mod imports;
pub mod invidious_auth;
pub mod library;
pub mod subscriptions;

use super::router::Route;

/// An area: its feature and its routes. `invidious_api` is `SOUSVIDE_ENABLE_INVIDIOUS_API=on`,
/// for areas whose routes exist only then.
pub struct Area {
	pub feature: &'static str,
	pub routes: fn(invidious_api: bool) -> Vec<Route>,
}

/// Every area the engine can serve. Append a line per area.
pub const AREAS: &[Area] = &[
	Area {
		feature: "api:hidden",
		routes: |_| hidden::routes(),
	},
	Area {
		feature: "api:subscriptions",
		routes: |_| subscriptions::routes(),
	},
	Area {
		feature: "api:library",
		routes: |_| library::routes(),
	},
	Area {
		feature: "api:account",
		routes: |_| account::routes(),
	},
	Area {
		feature: "api:imports",
		routes: |_| imports::routes(),
	},
	Area {
		feature: "api:invidious-auth",
		routes: |invidious_api| {
			if invidious_api {
				invidious_auth::routes()
			} else {
				Vec::new()
			}
		},
	},
];

/// The routes of the areas among `features`.
#[must_use]
pub fn routes(features: &[String], invidious_api: bool) -> Vec<Route> {
	AREAS
		.iter()
		.filter(|area| features.iter().any(|feature| feature == area.feature))
		.flat_map(|area| (area.routes)(invidious_api))
		.collect()
}
