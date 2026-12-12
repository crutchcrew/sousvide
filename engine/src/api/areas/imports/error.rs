//! The errors of an import, as the TS classes tell them apart (`format-errors.ts`, `failure()`).

use crate::api::HttpError;

/// Which `TakeoutFormatError` subclass a format error is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FormatKind {
	/// `TakeoutFormatError`: a parser claimed the content and could not read it.
	Takeout,
	/// `UnrecognizedFormatError`: no parser claims the content.
	Unrecognized,
	/// `NoTakeoutDataError`: a ZIP without one YouTube Takeout file; `from_takeout` when it is laid
	/// out as a Google Takeout all the same.
	NoTakeoutData { from_takeout: bool },
	/// `MissingNewPipeDatabaseError`: a ZIP without `newpipe.db`.
	MissingNewPipe,
}

#[derive(Debug)]
pub enum ImportError {
	Format {
		kind: FormatKind,
		message: String,
	},
	/// An `HttpError` thrown on the way (the body cap).
	Http(HttpError),
	/// The client went away or a newer read replaced this one (`AbortError`): 499.
	Aborted,
	/// Anything else: the 500 `IMPORT_FAILED`.
	Internal(String),
}

impl ImportError {
	pub fn format(message: impl Into<String>) -> Self {
		Self::Format {
			kind: FormatKind::Takeout,
			message: message.into(),
		}
	}

	pub fn of_kind(kind: FormatKind, message: impl Into<String>) -> Self {
		Self::Format {
			kind,
			message: message.into(),
		}
	}

	pub fn internal(error: impl std::fmt::Display) -> Self {
		Self::Internal(error.to_string())
	}
}

impl From<rusqlite::Error> for ImportError {
	fn from(error: rusqlite::Error) -> Self {
		Self::internal(error)
	}
}

impl From<std::io::Error> for ImportError {
	fn from(error: std::io::Error) -> Self {
		Self::internal(error)
	}
}

impl From<HttpError> for ImportError {
	fn from(error: HttpError) -> Self {
		Self::Http(error)
	}
}
