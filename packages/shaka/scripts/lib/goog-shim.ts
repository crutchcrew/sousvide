/* Every module imports `goog` and `shaka` from here, so nothing touches `window`. This file ships in
 * the bundle as written, so it stays as small as Closure's own namespace code. */

/** A Closure namespace: `goog.provide` creates the nested ones, and upstream's files fill them in. */
interface Namespace {
	[member: string]: Namespace
}

export const shaka: Namespace = {}

const roots: Namespace = { shaka }

export function root(name: string): Namespace {
	return (roots[name] ??= {})
}

function provide(namespace: string): void {
	const [head, ...path] = namespace.split('.')
	// oxlint-disable-next-line eslint/no-multi-assign, typescript/no-non-null-assertion -- split() always returns a first part, and creating a level and stepping into it is one `??=`; a fallback or a second statement would ship in the bundle
	let node = (roots[head!] ??= {})

	for (const key of path) {
		// oxlint-disable-next-line eslint/no-multi-assign -- creates the level if missing and steps into it, as goog.provide does; a second statement would ship in the bundle
		node = node[key] ??= {}
	}
}

export const goog = {
	provide,
	require(_namespace: string): void {
		// Dependency order comes from the plugin's imports
	},
	requireType(_namespace: string): void {
		// Type-only requires order nothing at runtime
	},
	define<T>(_name: string, fallback: T): T {
		return fallback
	},
	exportSymbol(): void {
		// Everything is exported through the `shaka` object already
	},
	DEBUG: false,
	asserts: {
		// oxlint-disable-next-line anti-slop/no-unknown-parameters -- goog.asserts.assert takes a value of any type, and this no-op never reads it
		assert(_condition: unknown, _message?: string): void {
			// Asserts are off in this build
		},
		ENABLE_ASSERTS: false,
	},
}

// oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- SAFETY: `goog` is a root like `shaka`; goog.provide only walks into its namespaces (`goog.asserts`), never its functions or flags
roots.goog = goog as unknown as Namespace
