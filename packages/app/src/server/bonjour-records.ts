import { Buffer } from 'node:buffer'
import { randomBytes } from 'node:crypto'

import type multicastDns from 'multicast-dns'

const SERVICE = '_sousvide._tcp.local'

const SHARED_TTL = 4500

const ADDRESS_TTL = 120

type Answer = multicastDns.ResponseOutgoingPacket['answers'][number]

type MdnsQuestion = multicastDns.QueryOutgoingPacket['questions'][number]

type Question = Omit<MdnsQuestion, 'type'> & { type: MdnsQuestion['type'] | 'ANY' }

type ServiceRecords = [
	Answer & { type: 'PTR'; data: string },
	Extract<Answer, { type: 'SRV' }>,
	Extract<Answer, { type: 'TXT' }> & { data: string[] },
]

export interface BonjourService {
	name: string
	origin: string
	port: number
}

export function randomHost(): string {
	return `sousvide-${randomBytes(4).toString('hex')}.local`
}

/** A port the instance can be found on: not 0, which means the OS picks one when it listens. */
export function isAnnouncablePort(port: number): boolean {
	return Number.isInteger(port) && port >= 1 && port <= 65_535
}

export function instanceDomain(label: string): string {
	return `${label}.${SERVICE}`
}

export function dnsName(name: string): string {
	// DNS folds ASCII case only, even when the instance label contains UTF-8.
	return name.replaceAll(/[A-Z]/gu, (letter) => letter.toLowerCase())
}

export function bonjourLabel(name: string, attempt: number): string {
	if (attempt === 1) {
		return name
	}

	const suffix = ` (${attempt})`
	let base = ''

	for (const character of name) {
		if (Buffer.byteLength(base + character + suffix) > 63) {
			break
		}

		base += character
	}

	return base + suffix
}

export function bonjourRecords(
	{ label, name, origin, host, port }: BonjourService & { label: string; host: string },
	ttl = SHARED_TTL,
): ServiceRecords {
	const instance = instanceDomain(label)

	return [
		{ name: SERVICE, type: 'PTR', ttl, data: instance },
		{
			name: instance,
			type: 'SRV',
			ttl: ttl === 0 ? 0 : ADDRESS_TTL,
			flush: true,
			data: { port, target: host },
		},
		{ name: instance, type: 'TXT', ttl, flush: true, data: [`origin=${origin}`, `name=${name}`] },
	]
}

export function bonjourAddresses(host: string, address?: string, ttl = ADDRESS_TTL): Answer[] {
	return address === undefined ? [] : [{ name: host, type: 'A', ttl, flush: true, data: address }]
}

export function conflictsWithInstance(record: Answer, [, srv, txt]: ServiceRecords): boolean {
	if (record.type === 'SRV') {
		return dnsName(record.data.target) !== srv.data.target || record.data.port !== srv.data.port
	}

	if (record.type === 'TXT') {
		const data = Array.isArray(record.data) ? record.data : [record.data]

		return (
			data.length !== txt.data.length ||
			data.some((value, index) => value.toString() !== txt.data[index])
		)
	}

	return true
}

export function replyToQuestions(
	questions: Question[],
	{ records, address }: { records: ServiceRecords; address: string | undefined },
	questionTimes: Map<string, number>,
): multicastDns.ResponseOutgoingPacket {
	const [ptr, srv, txt] = records
	const host = srv.data.target
	const answers = new Set<Answer>()
	const now = performance.now()
	let addresses: Answer[] | undefined

	for (const question of questions) {
		const name = dnsName(question.name)
		const key = `${name}/${question.type}`
		const previous = questionTimes.get(key)

		if (previous !== undefined && now - previous < 1000) {
			continue
		}

		const any = question.type === 'ANY'

		if (name === host && (any || question.type === 'A')) {
			addresses ??= bonjourAddresses(host, address)

			for (const record of addresses) {
				answers.add(record)
				questionTimes.set(key, now)
			}
		} else {
			for (const record of records) {
				if (dnsName(record.name) === name && (any || record.type === question.type)) {
					answers.add(record)
					questionTimes.set(key, now)
				}
			}
		}
	}

	const additionals = answers.has(ptr)
		? [srv, txt, ...(addresses ?? bonjourAddresses(host, address))]
		: []

	return {
		answers: [...answers],
		additionals: additionals.filter((record) => !answers.has(record)),
	}
}
