import { invariant } from '@crutchcrew/invariant'
import * as v from 'valibot'

/* The requests behind the group dialogs of the subscriptions page (`subscription-groups.svelte`). */

const listedGroup = v.object({ id: v.string(), channelIds: v.array(v.string()) })

const groupsDocument = v.object({ groups: v.array(listedGroup) })

const listedChannel = v.object({
	id: v.string(),
	name: v.string(),
	handle: v.nullable(v.string()),
})

const channelsDocument = v.object({ channels: v.array(listedChannel) })

const savedGroup = v.object({ id: v.string() })

const failure = v.object({ error: v.object({ message: v.string() }) })

export interface GroupHead {
	id: string
	name: string
}

/** A subscription in the dialog: whether the group holds it on the server, and whether it is ticked. */
export interface GroupChannel {
	id: string
	name: string
	/** Without the leading "@". Tells channels of the same name apart. */
	handle: string | null
	member: boolean
	checked: boolean
}

async function get<Schema extends v.GenericSchema>(
	url: string,
	schema: Schema,
): Promise<v.InferOutput<Schema>> {
	const response = await fetch(url)

	invariant(response.ok, () => `${response.status}`)

	return v.parse(schema, await response.json())
}

/** The channels a group holds now. Throws when it was deleted on another device. */
async function loadMembers(groupId: string): Promise<Set<string>> {
	const { groups } = await get('/api/subscription-groups', groupsDocument)
	const group = groups.find(({ id }) => id === groupId)

	invariant(group, 'The group was deleted')

	return new Set(group.channelIds)
}

/** Every subscription, ticked where the group holds it; `null` is a group still to be created. */
export async function loadGroupChannels(groupId: string | null): Promise<GroupChannel[]> {
	const [{ channels }, members] = await Promise.all([
		get('/api/subscriptions', channelsDocument),
		groupId === null ? new Set<string>() : loadMembers(groupId),
	])

	return channels.map(({ id, name, handle }) => {
		const member = members.has(id)

		return { id, name, handle, member, checked: member }
	})
}

async function errorOf(response: Response, fallback: string): Promise<string> {
	const parsed = v.safeParse(failure, await response.json().catch(() => null))

	return parsed.success ? parsed.output.error.message : fallback
}

/**
 * Creates the group, or sends an existing one what changed in the dialog: another device may have
 * changed the rest. Resolves with its id or the message to show.
 */
export async function saveGroup(
	group: GroupHead | null,
	name: string,
	channels: GroupChannel[],
): Promise<{ id: string } | { error: string }> {
	const changed = channels.filter(({ member, checked }) => member !== checked)
	const added = changed.flatMap(({ id, checked }) => (checked ? [id] : []))
	const removed = changed.flatMap(({ id, checked }) => (checked ? [] : [id]))

	try {
		const response = await fetch(
			group === null ? '/api/subscription-groups' : `/api/subscription-groups/${group.id}`,
			{
				method: group === null ? 'POST' : 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(
					group === null
						? { name, channelIds: added }
						: {
								name: name === group.name ? undefined : name,
								addChannelIds: added,
								removeChannelIds: removed,
							},
				),
			},
		)

		return response.ok
			? v.parse(savedGroup, await response.json())
			: { error: await errorOf(response, 'Could not save the group') }
	} catch {
		return { error: 'Could not save the group. Check your connection and try again.' }
	}
}

/** Deletes the group. Resolves with the message to show, or null once it is gone. */
export async function deleteGroup(id: string): Promise<string | null> {
	try {
		const response = await fetch(`/api/subscription-groups/${id}`, { method: 'DELETE' })

		return response.ok ? null : await errorOf(response, 'Could not delete the group')
	} catch {
		return 'Could not delete the group. Check your connection and try again.'
	}
}
