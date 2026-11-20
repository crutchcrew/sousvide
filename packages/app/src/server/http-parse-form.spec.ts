import { describe, expect, it } from 'bun:test'

import { type } from 'arktype'

import { parseForm } from './http'

const schema = type({ name: 'string' }).onUndeclaredKey('delete')

function bodyRequest(contentType: string, body: string, headers: Record<string, string> = {}) {
	return new Request('http://localhost/', {
		method: 'POST',
		headers: { 'content-type': contentType, ...headers },
		body,
	})
}

function formRequest(fields: Record<string, string>, headers: Record<string, string> = {}) {
	return bodyRequest(
		'application/x-www-form-urlencoded',
		new URLSearchParams(fields).toString(),
		headers,
	)
}

/* The error `parseForm` throws for `request`, or null when it accepts it. */
async function rejection(request: Request, maxBytes: number) {
	try {
		await parseForm(request, schema, { maxBytes })
	} catch (error) {
		return error
	}

	return null
}

describe('parseForm', () => {
	describe('with a form body', () => {
		it('returns parsed data', async () => {
			const parsed = await parseForm(formRequest({ name: 'Alice' }), schema, { maxBytes: 1024 })

			expect(parsed).toEqual({ name: 'Alice' })
		})

		it('throws 400 when the schema does not match', async () => {
			const error = await rejection(formRequest({ age: '30' }), 1024)

			expect(error).toMatchObject({ status: 400, code: 'INVALID_BODY' })
		})

		it('throws 413 when Content-Length exceeds maxBytes', async () => {
			const request = formRequest({ name: 'Alice' }, { 'content-length': '5000' })

			expect(await rejection(request, 100)).toMatchObject({
				status: 413,
			})
		})
	})

	describe('with a JSON body', () => {
		it('refuses it with 400 INVALID_FORM: only parseJson reads JSON', async () => {
			const request = bodyRequest('application/json; charset=utf-8', '{"name":"Alice"}')

			expect(await rejection(request, 1024)).toMatchObject({ status: 400, code: 'INVALID_FORM' })
		})
	})
})
