//! TLS termination with rustls, from `SOUSVIDE_TLS_CERT_PATH` and `SOUSVIDE_TLS_KEY_PATH`.
//!
//! The files are read once at boot, as the Node adapter reads them: a renewed certificate needs a
//! restart.

use std::sync::Arc;

use rustls::ServerConfig;
use rustls::pki_types::pem::PemObject as _;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use tokio_rustls::TlsAcceptor;

use crate::config::{Issue, Tls, invalid_message};

fn invalid(name: &str, message: String) -> String {
	invalid_message(&[Issue {
		path: name.to_owned(),
		message,
	}])
}

/// Reads both files, with the same message as `src/start.ts` when one can't be read, and builds the
/// acceptor (HTTP/2 and HTTP/1.1 by ALPN).
pub fn acceptor(tls: &Tls) -> Result<TlsAcceptor, String> {
	let files = [
		("SOUSVIDE_TLS_CERT_PATH", &tls.cert_path),
		("SOUSVIDE_TLS_KEY_PATH", &tls.key_path),
	];
	let mut contents = Vec::with_capacity(2);

	for (name, path) in files {
		match std::fs::read(path) {
			Ok(bytes) => contents.push(bytes),
			Err(_) => return Err(invalid(name, format!("cannot read \"{}\"", path.display()))),
		}
	}

	let certificates: Vec<CertificateDer<'static>> = CertificateDer::pem_slice_iter(&contents[0])
		.collect::<Result<_, _>>()
		.map_err(|error| {
			invalid(
				"SOUSVIDE_TLS_CERT_PATH",
				format!("not a PEM certificate chain: {error}"),
			)
		})?;

	if certificates.is_empty() {
		return Err(invalid(
			"SOUSVIDE_TLS_CERT_PATH",
			format!("no certificate in \"{}\"", tls.cert_path.display()),
		));
	}

	let key = PrivateKeyDer::from_pem_slice(&contents[1]).map_err(|error| {
		invalid(
			"SOUSVIDE_TLS_KEY_PATH",
			format!("not a PEM private key: {error}"),
		)
	})?;

	let mut config = ServerConfig::builder_with_provider(Arc::new(
		rustls::crypto::aws_lc_rs::default_provider(),
	))
	.with_safe_default_protocol_versions()
	.map_err(|error| error.to_string())?
	.with_no_client_auth()
	.with_single_cert(certificates, key)
	.map_err(|error| {
		invalid(
			"SOUSVIDE_TLS_KEY_PATH",
			format!("does not match the certificate: {error}"),
		)
	})?;

	config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];

	Ok(TlsAcceptor::from(Arc::new(config)))
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn reports_an_unreadable_file_like_start_ts() {
		let tls = Tls {
			cert_path: "/nonexistent/cert.pem".into(),
			key_path: "/nonexistent/key.pem".into(),
		};

		assert_eq!(
			acceptor(&tls).err().as_deref(),
			Some(
				"Invalid configuration:\nSOUSVIDE_TLS_CERT_PATH: cannot read \"/nonexistent/cert.pem\""
			)
		);
	}
}
