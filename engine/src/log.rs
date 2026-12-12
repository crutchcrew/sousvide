//! The engine's log lines, in the app's format: one line per event, `[engine] ` and a message, with
//! details as `key=value` where they help a grep. Like `invariant.log` and `invariant.warn`/`.error` in
//! the app, information goes to stdout and problems to stderr, so `docker logs` shows both in order
//! and a log shipper can tell them apart. There is no access log; the app has none either.

use std::fmt::Arguments;
use std::io::Write as _;

/// Something an operator may want to know happened: listening, ready, stopped.
pub fn info(message: Arguments<'_>) {
	let _ = writeln!(std::io::stdout().lock(), "[engine] {message}");
}

/// Something unusual the engine recovered from on its own.
pub fn warn(message: Arguments<'_>) {
	let _ = writeln!(std::io::stderr().lock(), "[engine] {message}");
}

/// Something failed.
pub fn error(message: Arguments<'_>) {
	warn(message);
}
