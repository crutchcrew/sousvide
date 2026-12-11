import { CryptoHasher } from 'bun'

import { invariant } from '@crutchcrew/invariant'
import { type, type Type } from 'arktype'

import { isAdmin } from './admin'
import { readBounded } from './guard-body'
import { HttpError, type ErrorBody } from './http-error'
import { tooManyRequests } from './limits'
import { PASSWORD_BUSY_RETRY_AFTER, PasswordBusyError } from './password-work'
import { applyNoStore, limitRetryAfter, type RouteOptions } from './route-options'
import type { User } from './user'
import { firstValidationMessage } from './validation'

/*
 * Routes import every HTTP helper from here. The error type and the parameter parsers have their own
 * files for the line limit; `http-error.ts` is a leaf, as `limits.ts` throws one and `route` imports `limits.ts`.
 */
export { HttpError, type ErrorBody } from './http-error'

export {
	channelIdParam,
	playlistIdParam,
	queryEnum,
	queryInt,
	queryString,
	videoIdParam,
} from './http-params'

/** Compare secrets without exposing their content or length through timing. */
export function constantTimeEqual(a: string, b: string): boolean {
	const left = new CryptoHasher('sha256').update(a).digest()
	const right = new CryptoHasher('sha256').update(b).digest()
	let difference = 0

	for (const [index, byte] of left.entries()) {
		// oxlint-disable-next-line eslint/no-bitwise -- XOR/OR over every byte keeps the comparison constant-time
		difference |= byte ^ (right[index] ?? 0)
	}

	return difference === 0
}

/** Serialise `body` as JSON with an optional status (default 200). */
// oxlint-disable-next-line anti-slop/no-unknown-parameters
export function json(body: unknown, status = 200): Response {
	return Response.json(body, { status })
}

/** 201 for a `POST` that created `body`, with the new resource's path in `Location`. */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- Any serialisable body, like json().
export function created(body: unknown, location: string): Response {
	return Response.json(body, { status: 201, headers: { Location: location } })
}

/** 204 for a write that has nothing to return: every `DELETE`, a password change, a pairing decision. */
export function noContent(): Response {
	return new Response(null, { status: 204 })
}

/** The slice of an Astro API context that route handlers rely on. Only a limit keyed by IP reads `clientAddress`. */
interface RouteContext {
	request: Request
	params: Record<string, string | undefined>
	locals: { user: User | null }
	clientAddress?: string
}

type Handler<C> = (ctx: C) => Response | Promise<Response>

/**
 * Maps errors thrown by `handler` to JSON responses.
 * - `HttpError` → JSON `{ error: { code, message } }` with its status.
 * - `PasswordBusyError` → 503 `SERVER_BUSY` with `Retry-After`, so sign-in bursts queue instead of exhausting memory.
 * - Any other thrown value → logs it and returns 500 (never leaks the message to the client).
 */
function mapErrors<C>(handler: Handler<C>): (ctx: C) => Promise<Response> {
	return async (ctx) => {
		try {
			return await handler(ctx)
		} catch (error) {
			if (error instanceof HttpError) {
				return json(
					{ error: { code: error.code, message: error.message } } satisfies ErrorBody,
					error.status,
				)
			}

			if (error instanceof PasswordBusyError) {
				return Response.json(
					{
						error: { code: 'SERVER_BUSY', message: 'Too many sign-ins at once. Try again shortly' },
					} satisfies ErrorBody,
					{ status: 503, headers: { 'Retry-After': String(PASSWORD_BUSY_RETRY_AFTER) } },
				)
			}

			invariant.error('[route]', error)

			return json(
				{
					error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
				} satisfies ErrorBody,
				500,
			)
		}
	}
}

/**
 * Adds `user` to `ctx` in place (not by spreading it, so Astro's lazy getters such as `clientAddress` and `session`
 * stay lazy) and narrows its type.
 */
function attachUser<C extends object>(ctx: C, user: User): asserts ctx is C & { user: User } {
	Object.defineProperty(ctx, 'user', { value: user, enumerable: true })
}

/** The 429 for a request over the route's declared limit, or null when it may go ahead. */
function overLimit(options: RouteOptions, ctx: RouteContext): Response | null {
	const retryAfter = limitRetryAfter(options.limit, ctx)

	return retryAfter === null ? null : tooManyRequests(retryAfter)
}

/** Maps the handler's errors, then applies the route's `noStore` to whatever it answers. */
function respond<C>(options: RouteOptions, handler: Handler<C>): (ctx: C) => Promise<Response> {
	const run = mapErrors(handler)

	return async (ctx) => applyNoStore(await run(ctx), options)
}

/** Wraps Astro API route handlers. Every route declares its access, and may declare a rate limit and `no-store`. */
export const route = {
	/** A route anyone may call (subject to the instance access mode); `locals.user` may be null. */
	public<C extends RouteContext>(
		handler: Handler<C>,
		options: RouteOptions = {},
	): (ctx: C) => Promise<Response> {
		return respond(
			options,
			(ctx: C): Response | Promise<Response> => overLimit(options, ctx) ?? handler(ctx),
		)
	},

	/**
	 * A route that needs a signed-in user. Before the handler runs: no user → `HttpError(401)`; `role` `'admin'` and a
	 * non-admin user → `HttpError(403)`; then the declared limit. The handler gets the context plus the checked `user`.
	 */
	authorized<C extends RouteContext>(
		role: 'user' | 'admin',
		handler: Handler<C & { user: User }>,
		options: RouteOptions = {},
	): (ctx: C) => Promise<Response> {
		return respond(options, (ctx: C): Response | Promise<Response> => {
			const { user } = ctx.locals

			if (user === null) {
				throw new HttpError(401, 'UNAUTHENTICATED', 'Sign in to continue')
			}

			if (role === 'admin' && !isAdmin(user)) {
				throw new HttpError(403, 'FORBIDDEN', 'You do not have access to this')
			}

			attachUser(ctx, user)

			return overLimit(options, ctx) ?? handler(ctx)
		})
	},
}

/**
 * Buffers at most `maxBytes` of the body; throws `HttpError(413)` past it. A declared `Content-Length` over the cap is
 * rejected without reading; a missing or false one is still caught while streaming.
 */
async function readCapped(request: Request, maxBytes: number): Promise<Uint8Array> {
	if (Number(request.headers.get('content-length') ?? 0) > maxBytes) {
		// oxlint-disable-next-line eslint/no-empty-function
		await request.body?.cancel().catch(() => {})
		throw new HttpError(413, 'BODY_TOO_LARGE', 'Request body too large')
	}

	try {
		return await readBounded(request, maxBytes)
	} catch (error) {
		if (error instanceof RangeError) {
			throw new HttpError(413, 'BODY_TOO_LARGE', 'Request body too large')
		}

		throw error
	}
}

/** Reads a form body up to `maxBytes`; throws `HttpError(413)` when it exceeds the cap. */
export async function readFormCapped(request: Request, maxBytes: number): Promise<FormData> {
	const bytes = await readCapped(request, maxBytes)

	try {
		return await new Response(new Uint8Array(bytes), {
			headers: { 'content-type': request.headers.get('content-type') ?? '' },
		}).formData()
	} catch {
		throw new HttpError(400, 'INVALID_FORM', 'Invalid form body')
	}
}

/**
 * Reads and validates a JSON request body against an ArkType schema.
 * Throws `HttpError(413)` when the streamed body exceeds `maxBytes`,
 * `HttpError(400)` for unparseable JSON or a schema mismatch.
 */
export async function parseJson<Schema extends Type>(
	request: Request,
	schema: Schema,
	{ maxBytes }: { maxBytes: number },
): Promise<Schema['infer']> {
	const bytes = await readCapped(request, maxBytes)
	let body: unknown

	try {
		body = JSON.parse(new TextDecoder().decode(bytes))
	} catch {
		throw new HttpError(400, 'INVALID_JSON', 'Invalid JSON body')
	}

	const result = schema(body)

	if (result instanceof type.errors) {
		throw new HttpError(400, 'INVALID_BODY', firstValidationMessage(result))
	}

	return result
}

/** Flattens the FormData into a plain record; multi-value keys keep the last value. */
async function readFormRecord(request: Request, maxBytes: number): Promise<Record<string, string>> {
	const form = await readFormCapped(request, maxBytes)
	const record: Record<string, string> = {}
	form.forEach((value, key) => {
		// oxlint-disable-next-line anti-slop/no-runtime-typeof
		if (typeof value === 'string') {
			record[key] = value
		}
	})

	return record
}

/**
 * Reads and validates the form body (urlencoded or multipart) of a page POST against an ArkType
 * schema. `/api/*` routes take JSON through `parseJson` and never read a form.
 * Throws `HttpError(413)` when the streamed body exceeds `maxBytes`,
 * `HttpError(400)` for an unreadable form or a schema mismatch.
 */
export async function parseForm<Schema extends Type>(
	request: Request,
	schema: Schema,
	{ maxBytes }: { maxBytes: number },
): Promise<Schema['infer']> {
	const result = schema(await readFormRecord(request, maxBytes))

	if (result instanceof type.errors) {
		throw new HttpError(400, 'INVALID_BODY', firstValidationMessage(result))
	}

	return result
}
