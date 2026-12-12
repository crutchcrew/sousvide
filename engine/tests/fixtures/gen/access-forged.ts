import {
	base64url,
	base64urlText,
	hmacBase64url,
	type JsonObject,
	type Keyset,
	NOW_S,
	SECRETS,
	sha256Hex,
} from './common'

export interface Case {
	name: string
	token: string
	keyset?: Keyset
	/** Milliseconds after START; defaults to zero. */
	at?: number
}

export function kid(secret: string): string {
	return sha256Hex(secret).slice(0, 16)
}

interface Forge {
	header?: JsonObject
	/** The header as text, for headers `JSON.stringify` can't write; overrides `header`. */
	rawHeader?: string
	payload?: JsonObject
	/** The payload as text; overrides `payload`. */
	rawPayload?: string
	/** The secret that signs; defaults to the primary one. */
	secret?: string
	/** Padding or whitespace applied to the encoded segments before signing. */
	mangle?: (segment: string) => string
}

function signed(input: string, secret: string = SECRETS.primary): string {
	return `${input}.${hmacBase64url(secret, input)}`
}

/** A compact JWS signed with HMAC-SHA-256 over whatever header and payload the case needs. */
function forge({
	header = {},
	rawHeader = JSON.stringify(header),
	payload = {},
	rawPayload = JSON.stringify(payload),
	secret = SECRETS.primary,
	mangle = (segment) => segment,
}: Forge): string {
	return signed(`${mangle(base64urlText(rawHeader))}.${mangle(base64urlText(rawPayload))}`, secret)
}

const EXP = NOW_S + 600

const HEADER = { alg: 'HS256', kid: kid(SECRETS.primary) }

const CLAIMS = { sid: 's1', sub: 'u1', iat: NOW_S, exp: EXP }

/** A backslash, spelled out: Bun's transpiler turns `\u` escapes into characters even under `String.raw`. */
const BACKSLASH = String.fromCodePoint(0x5c)

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

/** The last character of a 43-character signature carries two unused bits; flipping one keeps the bytes. */
function flipTrailingBit(token: string): string {
	const last = ALPHABET.indexOf(token.at(-1) ?? 'A')
	const flipped = last % 2 === 0 ? last + 1 : last - 1

	return `${token.slice(0, -1)}${ALPHABET.charAt(flipped)}`
}

/** A header whose bytes aren't UTF-8. */
function invalidUtf8Header(): string {
	const bytes = new Uint8Array([
		...new TextEncoder().encode('{"alg":"HS256","x":"'),
		0xff,
		0x22,
		0x7d,
	])

	return signed(`${base64url(bytes)}.${base64urlText(JSON.stringify(CLAIMS))}`)
}

function withHeader(header: JsonObject): string {
	return forge({ header: { ...HEADER, ...header }, payload: CLAIMS })
}

function withClaims(claims: JsonObject): string {
	return forge({ header: HEADER, payload: { ...CLAIMS, ...claims } })
}

const VALID = forge({ header: HEADER, payload: CLAIMS })

const [HEAD = '', BODY = '', SIGNATURE = ''] = VALID.split('.')

const SEGMENT_CASES: Case[] = [
	{ name: 'forged and valid', token: VALID },
	{
		name: 'tampered payload',
		token: `${HEAD}.${base64urlText(JSON.stringify({ ...CLAIMS, sub: 'admin' }))}.${SIGNATURE}`,
	},
	{ name: 'tampered signature', token: `${HEAD}.${BODY}.${SIGNATURE.slice(0, -2)}AA` },
	{ name: 'signature with flipped unused bits', token: flipTrailingBit(VALID) },
	{ name: 'signature too short', token: `${HEAD}.${BODY}.${SIGNATURE.slice(0, 20)}` },
	{ name: 'signature not base64url', token: `${HEAD}.${BODY}.${SIGNATURE.slice(0, -1)}+` },
	{ name: 'empty signature', token: `${HEAD}.${BODY}.` },
	{ name: 'empty token', token: '' },
	{ name: 'two segments', token: `${HEAD}.${BODY}` },
	{ name: 'four segments', token: `${VALID}.x` },
	{
		name: 'padded segments',
		token: forge({
			header: HEADER,
			payload: { ...CLAIMS, sid: 's12' },
			mangle: (segment) => segment.padEnd(Math.ceil(segment.length / 4) * 4, '='),
		}),
	},
	{
		name: 'whitespace inside a segment',
		token: forge({
			header: HEADER,
			payload: CLAIMS,
			mangle: (segment) => `${segment.slice(0, 4)} ${segment.slice(4)}`,
		}),
	},
	{
		name: 'segment with one dangling character',
		token: forge({ header: HEADER, payload: CLAIMS, mangle: (segment) => `${segment}A` }),
	},
	{ name: 'non-ASCII payload segment', token: `${HEAD}.${BODY}é.${SIGNATURE}` },
	{ name: 'non-ASCII signature', token: `${HEAD}.${BODY}.${SIGNATURE.slice(0, -1)}é` },
]

const HEADER_CASES: Case[] = [
	{
		name: 'other secret under its own kid',
		token: forge({
			header: { alg: 'HS256', kid: kid(SECRETS.other) },
			payload: CLAIMS,
			secret: SECRETS.other,
		}),
	},
	{
		name: 'other secret under the primary kid',
		token: forge({ header: HEADER, payload: CLAIMS, secret: SECRETS.other }),
	},
	{ name: 'no kid', token: forge({ header: { alg: 'HS256' }, payload: CLAIMS }) },
	{ name: 'numeric kid', token: forge({ header: { alg: 'HS256', kid: 7 }, payload: CLAIMS }) },
	{ name: 'alg none', token: withHeader({ alg: 'none' }) },
	{ name: 'alg HS512', token: withHeader({ alg: 'HS512' }) },
	{ name: 'alg lowercase', token: withHeader({ alg: 'hs256' }) },
	{ name: 'alg missing', token: forge({ header: { kid: HEADER.kid }, payload: CLAIMS }) },
	{ name: 'alg empty', token: withHeader({ alg: '' }) },
	{ name: 'alg numeric', token: withHeader({ alg: 256 }) },
	{
		name: 'duplicate alg, last wins',
		token: forge({
			rawHeader: `{"alg":"none","kid":"${HEADER.kid}","alg":"HS256"}`,
			payload: CLAIMS,
		}),
	},
	{ name: 'header not JSON', token: forge({ rawHeader: '{alg', payload: CLAIMS }) },
	{ name: 'header array', token: forge({ rawHeader: '[1]', payload: CLAIMS }) },
	{ name: 'header null', token: forge({ rawHeader: 'null', payload: CLAIMS }) },
	{
		name: 'header with a byte order mark',
		token: forge({ rawHeader: `\u{FEFF}${JSON.stringify(HEADER)}`, payload: CLAIMS }),
	},
	{ name: 'header with invalid UTF-8', token: invalidUtf8Header() },
	{ name: 'b64 false without crit', token: withHeader({ b64: false }) },
	{ name: 'crit b64 true', token: withHeader({ crit: ['b64'], b64: true }) },
	{ name: 'crit b64 false', token: withHeader({ crit: ['b64'], b64: false }) },
	{ name: 'crit b64 missing', token: withHeader({ crit: ['b64'] }) },
	{ name: 'crit b64 not boolean', token: withHeader({ crit: ['b64'], b64: 'yes' }) },
	{ name: 'crit b64 null', token: withHeader({ crit: ['b64'], b64: null }) },
	{ name: 'crit unknown', token: withHeader({ crit: ['exp'], exp: 1 }) },
	{ name: 'crit empty', token: withHeader({ crit: [] }) },
	{ name: 'crit string', token: withHeader({ crit: 'b64' }) },
	{ name: 'crit with an empty name', token: withHeader({ crit: [''] }) },
]

const CLAIM_CASES: Case[] = [
	{ name: 'payload not JSON', token: forge({ header: HEADER, rawPayload: '{"sub":' }) },
	{ name: 'payload array', token: forge({ header: HEADER, rawPayload: '["u1"]' }) },
	{ name: 'payload string', token: forge({ header: HEADER, rawPayload: '"u1"' }) },
	{
		name: 'payload with a byte order mark',
		token: forge({ header: HEADER, rawPayload: `\u{FEFF}${JSON.stringify(CLAIMS)}` }),
	},
	{
		name: 'payload with JSON whitespace',
		token: forge({ header: HEADER, rawPayload: ` \n${JSON.stringify(CLAIMS)}\t ` }),
	},
	{
		name: 'payload with unicode escapes',
		token: forge({
			header: HEADER,
			rawPayload: JSON.stringify(CLAIMS).replace('"u1"', `"${BACKSLASH}u0075${BACKSLASH}u0031"`),
		}),
	},
	{
		name: 'payload with a lone surrogate escape in an extra claim',
		token: forge({
			header: HEADER,
			rawPayload: JSON.stringify(CLAIMS).replace('}', `,"x":"${BACKSLASH}ud800"}`),
		}),
	},
	{ name: 'exp missing', token: forge({ header: HEADER, payload: { sub: 'u1', sid: 's1' } }) },
	{ name: 'sub missing', token: forge({ header: HEADER, payload: { sid: 's1', exp: EXP } }) },
	{ name: 'sid missing', token: forge({ header: HEADER, payload: { sub: 'u1', exp: EXP } }) },
	{ name: 'exp string', token: withClaims({ exp: String(EXP) }) },
	{ name: 'exp null', token: withClaims({ exp: null }) },
	{ name: 'exp fractional', token: withClaims({ exp: EXP + 0.5 }) },
	{ name: 'exp huge', token: withClaims({ exp: 1e300 }) },
	{
		name: 'exp out of the double range',
		token: forge({
			header: HEADER,
			rawPayload: JSON.stringify(CLAIMS).replace(String(EXP), '1e400'),
		}),
	},
	{ name: 'exp negative', token: withClaims({ exp: -1 }) },
	{ name: 'sub number', token: withClaims({ sub: 1 }) },
	{ name: 'sid number', token: withClaims({ sid: 1 }) },
	{ name: 'sub empty', token: withClaims({ sub: '' }) },
	{ name: 'iat string', token: withClaims({ iat: 'now' }) },
	{ name: 'iat in the future', token: withClaims({ iat: EXP * 2 }) },
	{ name: 'nbf past', token: withClaims({ nbf: NOW_S - 5 }) },
	{ name: 'nbf inside the tolerance', token: withClaims({ nbf: NOW_S + 30 }) },
	{ name: 'nbf past the tolerance', token: withClaims({ nbf: NOW_S + 31 }) },
	{ name: 'nbf string', token: withClaims({ nbf: '1' }) },
]

/** Tokens forged outside the service, each probing one step of jose's checks. */
export const FORGED_CASES: Case[] = [
	...SEGMENT_CASES,
	...HEADER_CASES,
	...CLAIM_CASES,
	{
		name: 'signed by the unicode secret',
		keyset: 'unicode',
		token: forge({
			header: { alg: 'HS256', kid: kid(SECRETS.unicode) },
			payload: CLAIMS,
			secret: SECRETS.unicode,
		}),
	},
]
