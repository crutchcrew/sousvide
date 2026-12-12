/** The steps of the gate sequence: anonymous visits, proxy requests, stream slots and byte counts. */
const TICKET_HEADER = 'x-sousvide-ticket'

interface Visit {
	peer: string
	headers?: Record<string, string>
	user?: string
}

export interface AnonymousStep extends Required<Omit<Visit, 'user'>> {
	kind: 'anonymous'
	at: number
	path: string
	user: string | null
}

export interface GateStep extends Required<Omit<Visit, 'user'>> {
	kind: 'proxyGate'
	at: number
	user: string | null
}

export interface SlotStep {
	kind: 'slot'
	at: number
	subject: string
	media: boolean
}

interface ReleaseStep {
	kind: 'release'
	at: number
	handle: number
}

interface CountStep {
	kind: 'count'
	at: number
	subject: string
	bytes: number
}

export type Step = AnonymousStep | GateStep | SlotStep | ReleaseStep | CountStep

function anonymous(at: number, visits: (Visit & { path: string })[]): AnonymousStep[] {
	return visits.map(({ path, peer, headers = {}, user = null }) => ({
		kind: 'anonymous',
		at,
		path,
		peer,
		headers,
		user,
	}))
}

/** The per-client page bucket (30), the per-client image bucket, a ticket holder, then the global page bucket. */
export function anonymousSteps(ticket: string): Step[] {
	const pages = Array.from({ length: 33 }, (_, index) => ({
		path: index % 2 === 0 ? '/watch' : '/api/watch/DLOQOUWmRpI',
		peer: '198.51.100.7',
	}))

	const kinds = [
		{ path: '/watch', peer: '10.0.0.5', headers: { 'x-forwarded-for': '198.51.100.7' } },
		{ path: '/watch', peer: '10.0.0.5', headers: { 'x-forwarded-for': '198.51.100.8' } },
		{
			path: '/api/watch/DLOQOUWmRpI/comments',
			peer: '198.51.100.9',
			headers: { [TICKET_HEADER]: ticket },
		},
		{ path: '/api/watch/OTHERVIDEO1', peer: '198.51.100.9', headers: { [TICKET_HEADER]: ticket } },
		{ path: '/watch', peer: '198.51.100.7', user: 'user-1' },
		{ path: '/settings', peer: '198.51.100.7' },
		{ path: '/watch/', peer: '198.51.100.30' },
		{ path: '/@handle', peer: '198.51.100.31' },
		{ path: '/shorts/x', peer: '198.51.100.32' },
		{ path: '/channel/UC', peer: '198.51.100.33' },
		{ path: '/api/channels/UC', peer: '198.51.100.34' },
		{ path: '/api/playlists/PL', peer: '198.51.100.35' },
		{ path: '/playlist', peer: '198.51.100.36' },
		{ path: '/playlists', peer: '198.51.100.37' },
		{ path: '/_image/', peer: '198.51.100.38' },
	]

	const images = Array.from({ length: 302 }, () => ({ path: '/_image', peer: '2001:db8:1:2::1' }))

	const globalPages = Array.from({ length: 125 }, (_, index) => ({
		path: '/watch',
		peer: `203.0.113.${index}`,
	}))

	return [
		...anonymous(0, [...pages, ...kinds, ...images]),
		...anonymous(1000, [
			{ path: '/_image', peer: '2001:db8:1:2::1' },
			{ path: '/_image', peer: '2001:db8:1:3::1' },
		]),
		...anonymous(2000, globalPages),
		...anonymous(60_000, [{ path: '/watch', peer: '203.0.113.200' }]),
	]
}

function gate(at: number, visits: Visit[]): GateStep[] {
	return visits.map(({ peer, headers = {}, user = null }) => ({
		kind: 'proxyGate',
		at,
		peer,
		headers,
		user,
	}))
}

/** A ticket holder, someone without one, a user, then a client over 120 proxy requests. */
export function gateSteps(ticket: string): Step[] {
	const holder = { peer: '198.51.100.9', headers: { [TICKET_HEADER]: ticket } }

	return [
		...gate(120_000, [
			holder,
			{ peer: '198.51.100.10', headers: { [TICKET_HEADER]: ticket } },
			{ peer: '198.51.100.10' },
			{ peer: '198.51.100.10', user: 'user-2' },
			...Array.from({ length: 122 }, () => holder),
		]),
		...gate(125_000, [holder]),
	]
}

function slot(at: number, subject: string, media: boolean): SlotStep {
	return { kind: 'slot', at, subject, media }
}

/** Stream slots and the daily byte budget (SOUSVIDE_PROXY_DAILY_BYTES is 1000 here). */
export function quotaSteps(): Step[] {
	const at = 130_000
	const nextDay = 86_400_000

	return [
		...Array.from({ length: 7 }, () => slot(at, 'ip:198.51.100.9', true)),
		slot(at, 'ip:198.51.100.9', false),
		{ kind: 'release', at, handle: 0 },
		{ kind: 'release', at, handle: 0 },
		slot(at, 'ip:198.51.100.9', true),
		slot(at, 'user:u1', true),
		...[500, 299, 1, 199, 1, 5].flatMap((bytes): Step[] => [
			{ kind: 'count', at, subject: 'user:u1', bytes },
			slot(at, 'user:u1', false),
		]),
		slot(130_500, 'user:u1', true),
		// A new UTC day starts the table empty.
		slot(nextDay, 'user:u1', true),
		{ kind: 'count', at: nextDay, subject: 'user:u1', bytes: 900 },
		slot(nextDay + 3_600_000 - 1, 'user:u1', true),
	]
}
