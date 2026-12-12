import { proxyStreamSlot } from '../../../../packages/app/src/features/player/server/proxy'
import {
	budgetRetryAfter,
	countBytes,
} from '../../../../packages/app/src/features/player/server/proxy-quota'
import { proxyGate } from '../../../../packages/app/src/features/player/server/ticket-gate'
import { anonymousBudgetDenial } from '../../../../packages/app/src/server/anonymous-budget'
import { tickets } from '../../../../packages/app/src/server/auth/token-service'
import { config } from '../../../../packages/app/src/server/config'
import type { User } from '../../../../packages/app/src/server/user'
import { userFactory } from '../../../../packages/app/tests/factories/user'
import { clock, START } from './common'
import {
	type AnonymousStep,
	anonymousSteps,
	type GateStep,
	gateSteps,
	quotaSteps,
	type SlotStep,
	type Step,
} from './limits-steps'

type StepResult =
	| { status: number; retryAfter: string | null }
	| { handle: number }
	| 'none'
	| number
	| null

type RecordedStep = Step & { nowMs: number; result: StepResult; logs: string[] }

interface GateSequence {
	env: Pick<typeof config, 'trustProxy' | 'proxyDailyBytes' | 'public'>
	ticket: string
	steps: RecordedStep[]
}

function userOf(id: string | null): User | null {
	return id === null ? null : userFactory.build({ id })
}

function refusalOf(response: Response | null): StepResult {
	return response === null
		? null
		: { status: response.status, retryAfter: response.headers.get('Retry-After') }
}

function runAnonymous({ path, peer, headers, user }: AnonymousStep): StepResult {
	const request = new Request(`https://tube.example${path}`, { headers })

	return refusalOf(
		anonymousBudgetDenial({
			request,
			url: new URL(request.url),
			user: userOf(user),
			clientAddress: peer,
		}),
	)
}

function runGate({ peer, headers, user }: GateStep): StepResult {
	const request = new Request('https://tube.example/', { headers })

	return refusalOf(proxyGate({ request, user: userOf(user), clientAddress: peer }))
}

function runSlot({ subject, media }: SlotStep, handles: (() => void)[]): StepResult {
	const outcome = proxyStreamSlot(subject, media)

	if (outcome instanceof Response) {
		return refusalOf(outcome)
	}

	if (outcome === null) {
		return 'none'
	}

	handles.push(outcome)

	return { handle: handles.length - 1 }
}

function runStep(step: Step, handles: (() => void)[]): StepResult {
	switch (step.kind) {
		case 'anonymous': {
			return runAnonymous(step)
		}

		case 'proxyGate': {
			return runGate(step)
		}

		case 'slot': {
			return runSlot(step, handles)
		}

		case 'release': {
			handles[step.handle]?.()

			return null
		}

		case 'count': {
			countBytes(step.subject, step.bytes, config.proxyDailyBytes)

			return budgetRetryAfter(step.subject, config.proxyDailyBytes)
		}

		default: {
			const unknown: never = step

			throw new Error(`Unknown step ${JSON.stringify(unknown)}`)
		}
	}
}

/** Sends the app's console lines to `lines`; returns what puts the console back. */
function captureConsole(lines: string[]): () => void {
	const { log, warn } = console

	function record(...args: unknown[]): void {
		lines.push(args.join(' '))
	}

	// oxlint-disable-next-line eslint/no-console -- the app logs refusals here, and the fixture records them
	console.log = record
	// oxlint-disable-next-line eslint/no-console -- the app logs quota warnings here, and the fixture records them
	console.warn = record

	return () => {
		// oxlint-disable-next-line eslint/no-console -- putting back what `captureConsole` replaced
		console.log = log
		// oxlint-disable-next-line eslint/no-console -- putting back what `captureConsole` replaced
		console.warn = warn
	}
}

/** One ordered sequence over the app's process-wide limiter, tickets and quota, with what each step logged. */
export function gateSequence(): GateSequence {
	const lines: string[] = []
	const restore = captureConsole(lines)

	clock.now = START

	const ticket = tickets.signTicket('DLOQOUWmRpI', '198.51.100.9')
	const handles: (() => void)[] = []
	const steps: RecordedStep[] = []

	for (const step of [...anonymousSteps(ticket), ...gateSteps(ticket), ...quotaSteps()]) {
		clock.now = START + step.at
		lines.length = 0

		const result = runStep(step, handles)

		steps.push({ ...step, nowMs: clock.now, result, logs: [...lines] })
	}

	restore()

	return {
		env: {
			trustProxy: config.trustProxy,
			proxyDailyBytes: config.proxyDailyBytes,
			public: config.public,
		},
		ticket,
		steps,
	}
}
