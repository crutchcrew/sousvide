/* Src/invidious/channels/community.cr fetch_channel_community at UPSTREAM.sha: the protobuf that selects the posts tab. */
export const COMMUNITY_TAB_PARAMS = 'EgVwb3N0c_IGBAoCSgA%3D'

interface ProtoField {
	field: number
	bytes: Uint8Array
}

/* Reads the length-delimited fields of a message; other wire types are skipped, malformed input ends the scan. */
function lengthDelimitedFields(bytes: Uint8Array): ProtoField[] {
	const fields: ProtoField[] = []
	let offset = 0

	function readVarint(): number {
		let result = 0
		let shift = 1

		while (offset < bytes.length) {
			const byte = bytes[offset] ?? 0
			offset += 1
			result += (byte % 128) * shift
			shift *= 128

			if (byte < 128) {
				return result
			}
		}

		return -1
	}

	while (offset < bytes.length) {
		const key = readVarint()
		const wire = key % 8

		if (key < 0 || wire > 2) {
			break
		}

		if (wire === 0) {
			readVarint()
		} else if (wire === 1) {
			offset += 8
		} else {
			const length = readVarint()

			if (length < 0 || offset + length > bytes.length) {
				break
			}

			fields.push({ field: Math.floor(key / 8), bytes: bytes.subarray(offset, offset + length) })
			offset += length
		}
	}

	return fields
}

/* Src/invidious/channels/community.cr decode_ucid_from_post_protobuf: the channel id is field 2 of field 56. */
export function channelIdFromPostParams(params: string): string | null {
	try {
		const base64 = decodeURIComponent(params).replaceAll('-', '+').replaceAll('_', '/')

		const message = Uint8Array.fromBase64(base64, {
			alphabet: 'base64',
			lastChunkHandling: 'loose',
		})

		const post = lengthDelimitedFields(message).find((entry) => entry.field === 56)

		const ucid = post && lengthDelimitedFields(post.bytes).find((entry) => entry.field === 2)

		return ucid ? new TextDecoder().decode(ucid.bytes) : null
	} catch {
		return null
	}
}
