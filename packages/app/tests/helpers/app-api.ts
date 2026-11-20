import { type } from 'arktype'

/* Shapes the app reads from the auth endpoints. Parsing them keeps specs honest about the contract. */
const publicUserContract = type({
	id: 'string',
	username: 'string',
	displayName: 'string | null',
	email: 'string | null',
	avatarUrl: 'string | null',
	role: "'user' | 'admin'",
	createdAt: 'string',
}).onUndeclaredKey('reject')

const appSessionContract = type({
	accessToken: 'string',
	tokenType: "'Bearer'",
	expiresIn: 'number',
	refreshToken: 'string',
	refreshExpiresAt: 'string',
	session: { id: 'string' },
	user: publicUserContract,
}).onUndeclaredKey('reject')

const sessionListContract = type({
	sessions: type({
		id: 'string',
		client: "'web' | 'ios' | 'tvos'",
		deviceName: 'string | null',
		userAgent: 'string | null',
		createdAt: 'string',
		lastUsedAt: 'string | null',
		expiresAt: 'string',
		current: 'boolean',
	}).array(),
})

const errorContract = type({ error: { code: 'string', message: 'string' } })

const pairingStartContract = type({
	deviceCode: 'string',
	userCode: 'string',
	verificationUrl: 'string',
	verificationUrlComplete: 'string',
	expiresAt: 'string',
	expiresIn: 'number',
	interval: 'number',
}).onUndeclaredKey('reject')

const pairingContract = type({
	userCode: 'string',
	client: "'tvos'",
	deviceName: 'string',
	appVersion: 'string | null',
	createdAt: 'string',
	expiresAt: 'string',
	status: "'pending' | 'opened' | 'approved' | 'denied'",
}).onUndeclaredKey('reject')

const pairingStatusContract = type({ status: "'pending' | 'opened'" }).onUndeclaredKey('reject')

function failure(summary: string): Error {
	return new Error(`Unexpected response body: ${summary}`)
}

/** The body of a successful sign-in, registration or refresh. Fails on any field the contract lacks or adds. */
export async function appSessionBody(response: Response): Promise<typeof appSessionContract.infer> {
	const body = appSessionContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}

export async function sessionListBody(
	response: Response,
): Promise<typeof sessionListContract.infer> {
	const body = sessionListContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}

export async function errorBody(response: Response): Promise<typeof errorContract.infer> {
	const body = errorContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}

/** The answer to `POST /api/auth/pairings`. */
export async function pairingStartBody(
	response: Response,
): Promise<typeof pairingStartContract.infer> {
	const body = pairingStartContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}

/** The answer to `GET /api/auth/pairings/:userCode`. */
export async function pairingBody(response: Response): Promise<typeof pairingContract.infer> {
	const body = pairingContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}

/** A waiting answer to `POST /api/auth/pairings/token`. */
export async function pairingStatusBody(
	response: Response,
): Promise<typeof pairingStatusContract.infer> {
	const body = pairingStatusContract(await response.json())

	if (body instanceof type.errors) {
		throw failure(body.summary)
	}

	return body
}
