/** The wire shape for all error responses: `{ error: { code, message } }`. */
export interface ErrorBody {
	error: { code: string; message: string }
}

/** An HTTP error with a status code and a machine-readable code. */
export class HttpError extends Error {
	public readonly status: number
	public readonly code: string

	public constructor(status: number, code: string, message: string) {
		super(message)
		this.name = 'HttpError'
		this.status = status
		this.code = code
	}
}
