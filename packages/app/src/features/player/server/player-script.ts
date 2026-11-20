import { Utils, type Types } from 'youtubei.js'

export function evaluatePlayerScript(
	data: Types.BuildScriptResult,
	env: Record<string, Types.VMPrimative>,
	// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
): Record<string, unknown> {
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const n = env.n ? String(env.n) : ''
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const sp = env.sp ? String(env.sp) : ''
	// oxlint-disable-next-line typescript/strict-boolean-expressions
	const sig = env.sig ? String(env.sig) : ''
	// Player.decipher appends a processor invocation containing raw URL values. Match that
	// exact generated suffix as text and remove it before compiling any JavaScript.
	const invocation = Utils.getNsigProcessorFn(n, sp, sig)

	if (!data.output.endsWith(invocation)) {
		throw new Error('Unexpected youtubei.js player script wrapper')
	}

	const source = data.output.slice(0, -invocation.length)
	const processor = Utils.getNsigProcessorFn()
	const emptyInvocation = 'return process("", "", "");'

	if (!processor.endsWith(emptyInvocation)) {
		throw new Error('Unexpected youtubei.js processor invocation')
	}

	// This executes YouTube's extracted player code with application privileges, not in a sandbox.
	// oxlint-disable-next-line eslint/no-new-func, typescript/no-implied-eval, typescript/no-unsafe-call, anti-slop/require-safety-comment-for-type-assertion, typescript/no-unsafe-type-assertion -- youtubei.js requires an evaluator for the player script it extracts
	const decipher = new Function(
		`${source}\n${processor.slice(0, -emptyInvocation.length)}\nreturn process`,
		// oxlint-disable-next-line anti-slop/no-unsafe-dictionary-type
	)() as (n: string, sp: string, sig: string) => Record<string, unknown>

	return decipher(n, sp, sig)
}
