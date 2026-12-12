use serde::Deserialize;
use serde_json::Value;
use sousvide_engine::auth::media_url::MediaUrls;
use sousvide_engine::auth::secrets::AuthSecrets;
use sousvide_engine::auth::signed_url::{AirplayClaims, AirplayUrls, SignedValue, UrlSigner};
use url::Url;

use crate::{START_MS, TestResult, fixture, keyset, keysets};

#[derive(Deserialize)]
struct Fixture {
	signers: Vec<SignerCase>,
	airplay: Vec<AirplayCase>,
	media: Media,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SignerCase {
	info: String,
	max_ttl_seconds: i64,
	keyset: String,
	values: Vec<Value>,
	signature: String,
	verify: Vec<SignerCheck>,
}

#[derive(Deserialize)]
struct SignerCheck {
	name: String,
	exp: f64,
	signature: String,
	now: i64,
	valid: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AirplayCase {
	keyset: String,
	claims: Claims,
	signature: String,
	valid: bool,
	valid_for_other_name: bool,
	valid_for_other_upstream: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Claims {
	video_id: String,
	exp: i64,
	name: String,
	upstream: String,
}

#[derive(Deserialize)]
struct Media {
	origin: String,
	now: i64,
	playback: Vec<Playback>,
	dash: Dash,
	aux: Vec<Aux>,
	storyboards: Vec<Storyboard>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Playback {
	upstream_url: String,
	user_id: Option<String>,
	url: String,
	verify: Vec<PlaybackCheck>,
}

#[derive(Deserialize)]
struct PlaybackCheck {
	name: String,
	now: i64,
	url: String,
	result: Option<PlaybackResult>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackResult {
	upstream: String,
	video_id: String,
	user_id: Option<String>,
}

#[derive(Deserialize)]
struct Dash {
	url: String,
	verify: Vec<DashCheck>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DashCheck {
	video_id: String,
	exp: f64,
	sig: String,
	now: i64,
	valid: bool,
}

#[derive(Deserialize)]
struct Aux {
	path: String,
	url: String,
	verify: Vec<AuxCheck>,
}

#[derive(Deserialize)]
struct AuxCheck {
	name: String,
	now: i64,
	url: String,
	valid: bool,
}

#[derive(Deserialize)]
struct Storyboard {
	source: String,
	url: String,
}

fn signed_values(values: &[Value]) -> Result<Vec<SignedValue<'_>>, String> {
	values
		.iter()
		.map(|value| match value {
			Value::String(text) => Ok(SignedValue::Str(text)),
			Value::Number(number) => number
				.as_i64()
				.map(SignedValue::Int)
				.ok_or_else(|| format!("{number}")),
			other => Err(format!("unexpected value {other}")),
		})
		.collect()
}

fn primary() -> Result<AuthSecrets, Box<dyn std::error::Error>> {
	keyset(&keysets()?, "primary")
}

#[test]
fn the_generic_signer_matches() -> TestResult {
	let fixture: Fixture = fixture("signed-urls")?;
	let keysets = keysets()?;

	for case in &fixture.signers {
		let signer = UrlSigner::new(
			&keyset(&keysets, &case.keyset)?,
			&case.info,
			case.max_ttl_seconds,
		);
		let values = signed_values(&case.values)?;
		assert_eq!(
			signer.sign(&values),
			case.signature,
			"{} {:?}",
			case.info,
			case.values
		);

		for check in &case.verify {
			let valid = signer.verify(check.exp, &values, &check.signature, check.now);
			assert_eq!(
				valid, check.valid,
				"{} {} {:?}: {}",
				case.info, case.keyset, case.values, check.name
			);
		}
	}

	Ok(())
}

#[test]
fn airplay_urls_match() -> TestResult {
	let fixture: Fixture = fixture("signed-urls")?;
	let keysets = keysets()?;

	for case in &fixture.airplay {
		let urls = AirplayUrls::new(&keyset(&keysets, &case.keyset)?);
		let claims = AirplayClaims {
			video_id: case.claims.video_id.clone(),
			exp: case.claims.exp,
			name: case.claims.name.clone(),
			upstream: case.claims.upstream.clone(),
		};

		assert_eq!(urls.sign(&claims), case.signature, "{}", claims.name);
		assert_eq!(urls.verify(&claims, &case.signature, START_MS), case.valid);

		let other_name = AirplayClaims {
			name: "seg.bin".to_owned(),
			..claims.clone()
		};
		assert_eq!(
			urls.verify(&other_name, &case.signature, START_MS),
			case.valid_for_other_name
		);

		let other_upstream = AirplayClaims {
			upstream: format!("{}x", claims.upstream),
			..claims
		};
		assert_eq!(
			urls.verify(&other_upstream, &case.signature, START_MS),
			case.valid_for_other_upstream
		);
	}

	Ok(())
}

#[test]
fn invidious_media_urls_match() -> TestResult {
	let fixture: Fixture = fixture("signed-urls")?;
	let media = &fixture.media;
	let urls = MediaUrls::new(&primary()?);

	for playback in &media.playback {
		let url = urls.videoplayback_url(
			&media.origin,
			&playback.upstream_url,
			"DLOQOUWmRpI",
			playback.user_id.as_deref(),
			media.now,
		);
		assert_eq!(
			url.ok().as_ref(),
			Some(&playback.url),
			"{}",
			playback.upstream_url
		);

		for check in &playback.verify {
			let verified = urls.verify_videoplayback(&Url::parse(&check.url)?, check.now);
			let actual = verified.map(|verified| {
				(
					verified.upstream.to_string(),
					verified.video_id,
					verified.user_id,
				)
			});
			let expected = check.result.as_ref().map(|result| {
				(
					result.upstream.clone(),
					result.video_id.clone(),
					result.user_id.clone(),
				)
			});
			assert_eq!(
				actual, expected,
				"{} at {}: {}",
				check.name, check.now, check.url
			);
		}
	}

	let exp = media.dash.verify.first().map_or(0.0, |check| check.exp);
	#[expect(
		clippy::cast_possible_truncation,
		reason = "the expiry is a whole number of seconds"
	)]
	let dash = urls.dash_manifest_url(&media.origin, "DLOQOUWmRpI", exp as i64);
	assert_eq!(dash.ok().as_ref(), Some(&media.dash.url));

	for check in &media.dash.verify {
		let valid = urls.verify_dash_manifest(&check.video_id, check.exp, &check.sig, check.now);
		assert_eq!(valid, check.valid, "{} at {}", check.video_id, check.now);
	}

	for aux in &media.aux {
		assert_eq!(
			urls.aux_url(&media.origin, &aux.path, media.now)
				.ok()
				.as_ref(),
			Some(&aux.url),
			"{}",
			aux.path
		);

		for check in &aux.verify {
			let valid = urls.verify_aux_url(&Url::parse(&check.url)?, check.now);
			assert_eq!(
				valid, check.valid,
				"{} {} at {}",
				aux.path, check.name, check.now
			);
		}
	}

	for storyboard in &media.storyboards {
		let url = urls.storyboard_url(&media.origin, &storyboard.source, media.now);
		assert_eq!(
			url.ok().as_ref(),
			Some(&storyboard.url),
			"{}",
			storyboard.source
		);
	}

	Ok(())
}
