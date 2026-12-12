import { closedResponse } from '../../../../packages/app/src/server/client-address'
import {
	clientIp,
	ipKey,
	ipKey48,
	subjectGroup,
	subjectKey,
} from '../../../../packages/app/src/server/limits'
import { GENERATED_BY, writeFixture } from './common'

const TRUST_LISTS: string[][] = [
	[],
	['10.0.0.1'],
	['10.0.0.0/8'],
	['::1'],
	['fd00::/8'],
	['::ffff:0:0/96'],
	['::ffff:10.0.0.1'],
	['10.0.0.0/8', '::1', '192.168.0.0/16'],
	['0.0.0.0/0'],
	['::/0'],
	['127.0.0.1', '::1'],
	['10.0.0.0/31'],
	['2001:db8::/32'],
]

const PEERS = [
	'1.2.3.4',
	'10.0.0.1',
	'10.0.0.2',
	'127.0.0.1',
	'::1',
	'fd12::1',
	'::ffff:10.0.0.1',
	'::ffff:1.2.3.4',
	'::ffff:127.0.0.1',
	'2001:db8::1',
	'2001:db8:abcd:12::7',
]

const FORWARDED: (string | null)[] = [
	null,
	'',
	'9.9.9.9',
	'6.6.6.6, 9.9.9.9, 10.1.1.1',
	'garbage',
	'9.9.9.9, garbage',
	'garbage, 10.1.1.1',
	'2001:db8::5',
	' 9.9.9.9 ,  ',
	',,,',
	'::ffff:9.9.9.9',
	'fe80::1%eth0',
	'10.0.0.3,10.0.0.4',
	'::FFFF:A00:1',
	'01.2.3.4',
	'[::1]',
	'9.9.9.9:1234',
	'1.2.3.4,\t5.6.7.8',
	'2001:DB8:0:0:1::1, ::1',
	'::1.2.3.4',
	'5.6.7.8, 192.168.1.1, 10.0.0.9',
]

const ADDRESSES = [
	'1.2.3.4',
	'203.0.113.7',
	'::1',
	'::',
	'2001:db8:abcd:1::1',
	'2001:DB8:ABCD:0001:0000:0000:0000:0001',
	'2001:db8:abcd:ffff:1:2:3:4',
	'2001:db8::',
	'::ffff:203.0.113.7',
	'::FFFF:CB00:7107',
	'::ffff:0:1',
	'::1.2.3.4',
	'64:ff9b::1.2.3.4',
	'fe80::1%eth0',
	'fe80::1%',
	'FE80::A%1',
	'1:2:3:4:5:6:7:8',
	'1:2:3:4:5:6:7::',
	'::2:3:4:5:6:7:8',
	'0:0:0:0:0:ffff:1.2.3.4',
	'garbage',
	'GARBAGE',
	'',
	'01.2.3.4',
	'1.2.3.4 ',
	'[::1]',
]

/** `clientIp`, `ipKey`, `ipKey48`, the subject keys and `closedResponse`, from the real modules. */
export async function clientAddressFixtures(): Promise<void> {
	const clientIps = []

	for (const trusted of TRUST_LISTS) {
		for (const peer of PEERS) {
			for (const forwarded of FORWARDED) {
				const request = new Request('https://tube.example/', {
					headers: forwarded === null ? {} : { 'x-forwarded-for': forwarded },
				})

				clientIps.push({ trusted, peer, forwarded, client: clientIp(request, peer, trusted) })
			}
		}
	}

	const keys = ADDRESSES.map((address) => ({
		address,
		ipKey: ipKey(address),
		ipKey48: ipKey48(address),
		subjectKey: subjectKey(null, new Request('https://tube.example/'), address),
		subjectGroup: subjectGroup(null, new Request('https://tube.example/'), address),
		userSubjectKey: subjectKey({ id: 'alice' }, new Request('https://tube.example/'), address),
		userSubjectGroup: subjectGroup({ id: 'alice' }, new Request('https://tube.example/'), address),
	}))

	const closed = []

	// The cases of client-address.spec.ts, as the inputs `closedResponse` reads.
	for (const [name, isPrerendered, aborted, addressKnown] of [
		['closed request without an address', false, true, false],
		['open request without an address', false, false, false],
		['closed request with an address', false, true, true],
		['prerendered page without an address', true, true, false],
		['open request with an address', false, false, true],
	] as const) {
		const request = new Request('http://localhost/api/v1/trending', {
			signal: aborted ? AbortSignal.abort() : null,
		})

		const context = {
			isPrerendered,
			request,
			get clientAddress(): string {
				if (!addressKnown) {
					const error = new Error('Client address not available')
					error.name = 'ClientAddressNotAvailable'

					throw error
				}

				return '1.2.3.4'
			},
		}

		const response = closedResponse(context)
		closed.push({ name, isPrerendered, aborted, addressKnown, status: response?.status ?? null })
	}

	await writeFixture(
		'client-address',
		JSON.stringify({ generatedBy: GENERATED_BY, clientIp: clientIps, keys, closed }, null, '\t'),
	)
}
