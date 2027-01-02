import { env, stripANSI } from 'bun'
/*
 * Says on the run's own page what the nightly run found out: its report is an artifact, which is gone
 * after a week. It only describes the result; the exit code stays Playwright's.
 */
import { appendFile } from 'node:fs/promises'

import { invariant } from '@crutchcrew/invariant'
import type { FullConfig, FullResult, Reporter, Suite, TestCase } from '@playwright/test/reporter'

const PROBLEM = /\b(?<label>BLOCKED|UPSTREAM|UNEXPECTED): .*/u

/** Why a test failed: the problem `youtube-access.ts` named, or the first line of its error. */
function failureOf(test: TestCase) {
	const message = stripANSI(test.results.at(-1)?.error?.message ?? 'No error message')
	const problem = PROBLEM.exec(message)

	return {
		title: test.title,
		label: problem?.groups?.label ?? 'FAILED',
		line: problem === null ? message.split('\n')[0] : problem[0],
	}
}

/** One label when every failure has it. Anything else, such as a server that didn't start, is `FAILED`. */
function verdictOf(status: FullResult['status'], isFlaky: boolean, labels: string[]): string {
	if (status === 'passed') {
		// Only a run started with `--retries` has these: a test that failed, then passed.
		return isFlaky ? 'FLAKY' : 'PASSED'
	}

	const [label = 'FAILED', ...others] = new Set(labels)

	return others.length === 0 ? label : 'FAILED'
}

export default class YoutubeReporter implements Reporter {
	#tests: TestCase[] = []

	public onBegin(_config: FullConfig, suite: Suite): void {
		this.#tests = suite.allTests()
	}

	public async onEnd({ status }: FullResult): Promise<void> {
		const failures = this.#tests
			.filter((test) => test.outcome() === 'unexpected')
			.map((test) => failureOf(test))

		// The checks that come first aren't among the tests they let run.
		const live = this.#tests.filter((test) =>
			['youtube', 'youtube-page'].includes(test.parent.project()?.name ?? ''),
		)

		function count(outcome: ReturnType<TestCase['outcome']>): number {
			return live.filter((test) => test.outcome() === outcome).length
		}

		const verdict = verdictOf(
			status,
			this.#tests.some((test) => test.outcome() === 'flaky'),
			failures.map(({ label }) => label),
		)

		const counts = `${count('expected')} passed, ${count('unexpected')} failed, ${count('flaky')} flaky, ${count('skipped')} not run`
		const lines = failures.map(({ title, line }) => `${title}: ${line}`)

		if (env.GITHUB_ACTIONS === 'true' && status !== 'passed') {
			const text = [`${verdict}: ${counts}`, ...lines].join('\n')

			// GitHub reads a line break in an annotation as `%0A`, and `%` starts such an escape.
			invariant.log(
				`::error title=YouTube smoke tests::${text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A')}`,
			)
		}

		if (env.GITHUB_STEP_SUMMARY !== undefined) {
			const summary = [
				`### YouTube smoke tests: ${verdict}`,
				'',
				`${counts}. Commit ${env.GITHUB_SHA ?? 'unknown'}.`,
				'',
				// Indented: whatever an error says is shown as it is.
				...lines.map((line) => `    ${line}`),
				'',
			]

			await appendFile(env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`)
		}
	}
}
