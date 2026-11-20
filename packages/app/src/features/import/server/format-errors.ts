import { TakeoutFormatError } from './csv'

/** The content is not an export any parser here understands; distinct from a recognized one that can't be read. */
export class UnrecognizedFormatError extends TakeoutFormatError {
	public override name = 'UnrecognizedFormatError'
}

/**
 * A ZIP archive without a single YouTube Takeout file. It may still be another app's ZIP export,
 * unless `fromTakeout` says it is laid out as a Google Takeout: then this is the answer.
 */
export class NoTakeoutDataError extends TakeoutFormatError {
	public override name = 'NoTakeoutDataError'

	public readonly fromTakeout: boolean

	public constructor(message: string, fromTakeout: boolean) {
		super(message)
		this.fromTakeout = fromTakeout
	}
}
