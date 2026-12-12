import {
	createTickets,
	TICKET_MAX_LIFETIME_SECONDS,
	TICKET_TTL_SECONDS,
} from '../../../../packages/app/src/server/auth/tickets'
import {
	clock,
	hmacBase64url,
	KEYSET_NAMES,
	KEYSETS,
	type Keyset,
	NOW_S,
	SECRETS,
	START,
	GENERATED_BY,
	writeFixture,
} from './common'

const VIDEO = 'DLOQOUWmRpI'

const OTHER_VIDEO = 'dQw4w9WgXcQ'

const CLIENT = '203.0.113.7'

const CLIENT6 = '2001:db8:abcd:1::/64'

const EXP = NOW_S + TICKET_TTL_SECONDS

type Tickets = Awaited<ReturnType<typeof createTickets>>

/** The ticket key, derived the way tickets.ts derives it, so cases can forge odd tickets. */
async function ticketKey(secret: string): Promise<Uint8Array> {
	const material = await crypto.subtle.importKey(
		'raw',
		new TextEncoder().encode(secret),
		'HKDF',
		false,
		['deriveBits'],
	)

	const bits = await crypto.subtle.deriveBits(
		{
			name: 'HKDF',
			hash: 'SHA-256',
			salt: new Uint8Array(),
			info: new TextEncoder().encode('sousvide ticket v1'),
		},
		material,
		256,
	)

	return new Uint8Array(bits)
}

const KEY = await ticketKey(SECRETS.primary)

/** A ticket for VIDEO and CLIENT with the fields written as given, signed over their numeric values. */
function forge(iat: string, exp: string): string {
	return `${iat}.${exp}.${VIDEO}.${hmacBase64url(KEY, `v1|${VIDEO}|${Number(iat)}|${Number(exp)}|${CLIENT}`)}`
}

interface VerifyCase {
	name: string
	ticket: string | null
	videoId?: string | null
	clientKey?: string
	keyset?: Keyset
	at?: number
}

interface Signed {
	signed: string
	signed6: string
	rotated: string
	unicode: string
}

function verifyCases({ signed, signed6, rotated, unicode }: Signed): VerifyCase[] {
	const signature = signed.split('.').at(-1) ?? ''

	return [
		{ name: 'fresh', ticket: signed },
		{ name: 'any video', ticket: signed, videoId: null },
		{ name: 'other video', ticket: signed, videoId: OTHER_VIDEO },
		{ name: 'other client', ticket: signed, clientKey: '203.0.113.8' },
		{ name: 'ipv6 client', ticket: signed6, clientKey: CLIENT6 },
		{ name: 'ipv6 ticket, ipv4 client', ticket: signed6 },
		{ name: 'null ticket', ticket: null },
		{ name: 'empty ticket', ticket: '' },
		{ name: 'one second before expiry', ticket: signed, at: (TICKET_TTL_SECONDS - 1) * 1000 + 999 },
		{ name: 'at expiry', ticket: signed, at: TICKET_TTL_SECONDS * 1000 },
		{ name: 'rotated, old ticket', ticket: signed, keyset: 'rotated' },
		{ name: 'rotated, new ticket', ticket: rotated, keyset: 'rotated' },
		{ name: 'new ticket, old keyset', ticket: rotated },
		{ name: 'tampered signature', ticket: `${signed.slice(0, -2)}AA` },
		{ name: 'tampered exp', ticket: signed.replace(`.${EXP}.`, `.${EXP + 1}.`) },
		{ name: 'leading zeros', ticket: forge(`000${NOW_S}`, `0${EXP}`) },
		{
			name: 'exp at the 6 hour cap',
			ticket: forge(String(NOW_S), String(NOW_S + TICKET_MAX_LIFETIME_SECONDS)),
		},
		{
			name: 'exp past the 6 hour cap',
			ticket: forge(String(NOW_S), String(NOW_S + TICKET_MAX_LIFETIME_SECONDS + 1)),
		},
		{ name: 'iat in the future', ticket: forge(String(NOW_S + 100), String(NOW_S + 200)) },
		{ name: 'iat zero, exp far', ticket: forge('0', String(NOW_S + 100)) },
		{ name: 'twelve-digit fields', ticket: forge('999999999999', '999999999999') },
		{ name: 'thirteen-digit iat', ticket: forge('0000000000001', String(EXP)) },
		{ name: 'short video id', ticket: `${NOW_S}.${EXP}.short.${signature}`, videoId: null },
		{ name: 'signature too long', ticket: `${signed}A` },
		{ name: 'padded signature', ticket: `${signed}=` },
		{ name: 'trailing newline', ticket: `${signed}\n` },
		{ name: 'non-ASCII digits', ticket: signed.replace(/^\d/u, '١') },
		{ name: 'plus sign', ticket: `+${signed.slice(1)}` },
		{ name: 'extra field', ticket: `1.${signed}` },
		{ name: 'signed by the unicode keyset', ticket: unicode, keyset: 'unicode' },
	]
}

function signingCases(service: (name: Keyset) => Tickets) {
	const cases = [
		['primary', 0, VIDEO, CLIENT],
		['primary', 1234, OTHER_VIDEO, CLIENT6],
		['rotated', 0, VIDEO, CLIENT],
		['unicode', 5_000_000, VIDEO, 'some client'],
		['generated', 999, VIDEO, ''],
	] as const

	return cases.map(([keyset, at, videoId, clientKey]) => {
		clock.now = START + at

		return {
			keyset,
			nowMs: clock.now,
			videoId,
			clientKey,
			ticket: service(keyset).signTicket(videoId, clientKey),
		}
	})
}

function renewCases(tickets: Tickets, signed: string) {
	const cases = [
		['fresh, renewed at once', signed, VIDEO, 0],
		['renewed after ten minutes', signed, VIDEO, 600_000],
		['renewed after expiry', signed, VIDEO, TICKET_TTL_SECONDS * 1000],
		['renewed for another video', signed, OTHER_VIDEO, 1000],
		['null ticket', null, VIDEO, 0],
		[
			'near the cap',
			forge(String(NOW_S - TICKET_MAX_LIFETIME_SECONDS + 60), String(NOW_S + 30)),
			VIDEO,
			0,
		],
		[
			'at the cap',
			forge(String(NOW_S - TICKET_MAX_LIFETIME_SECONDS), String(NOW_S + 30)),
			VIDEO,
			0,
		],
	] as const

	return cases.map(([name, ticket, videoId, at]) => {
		clock.now = START + at

		return {
			name,
			keyset: 'primary',
			nowMs: clock.now,
			ticket,
			videoId,
			clientKey: CLIENT,
			renewed: tickets.renewTicket(ticket, videoId, CLIENT),
		}
	})
}

/** Tickets from the real `createTickets`: signing, verifying and renewing, plus forged edge cases. */
export async function ticketFixtures(): Promise<void> {
	const services = new Map<Keyset, Tickets>()

	for (const name of KEYSET_NAMES) {
		// oxlint-disable-next-line eslint/no-await-in-loop -- a handful of keysets
		services.set(name, await createTickets({ secrets: KEYSETS[name], now: () => clock.now }))
	}

	function service(name: Keyset): Tickets {
		const found = services.get(name)

		if (!found) {
			throw new Error(`No keyset ${name}`)
		}

		return found
	}

	clock.now = START

	const signed = {
		signed: service('primary').signTicket(VIDEO, CLIENT),
		signed6: service('primary').signTicket(VIDEO, CLIENT6),
		rotated: service('rotated').signTicket(VIDEO, CLIENT),
		unicode: service('unicode').signTicket(VIDEO, CLIENT),
	}

	const signing = signingCases(service)

	const verify = verifyCases(signed).map(
		({ name, ticket, videoId = VIDEO, clientKey = CLIENT, keyset = 'primary', at = 0 }) => {
			clock.now = START + at

			return {
				name,
				keyset,
				nowMs: clock.now,
				ticket,
				videoId,
				clientKey,
				valid: service(keyset).verifyTicket(ticket, videoId, clientKey),
			}
		},
	)

	const renew = renewCases(service('primary'), signed.signed)

	await writeFixture(
		'tickets',
		JSON.stringify(
			{
				generatedBy: GENERATED_BY,
				keysets: KEYSETS,
				ttlSeconds: TICKET_TTL_SECONDS,
				maxLifetimeSeconds: TICKET_MAX_LIFETIME_SECONDS,
				signing,
				verify,
				renew,
			},
			null,
			'\t',
		),
	)
}
