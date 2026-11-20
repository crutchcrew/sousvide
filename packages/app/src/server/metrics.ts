type Labels = Record<string, string>

interface Sample {
	labels: Labels
	value: number
	count: number
	buckets: number[]
}

interface Metric {
	name: string
	help: string
	type: 'counter' | 'gauge' | 'histogram'
	bounds: readonly number[]
	samples: Map<string, Sample>
}

const registry = new Map<string, Metric>()

const collectors = new Map<string, () => void>()

export const durationBuckets = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

// oxlint-disable-next-line eslint/max-params
function register(
	name: string,
	help: string,
	type: Metric['type'],
	bounds: readonly number[] = [],
) {
	const prefixedName = `sousvide_${name}`
	const existing = registry.get(prefixedName)

	if (existing) {
		if (existing.type !== type || existing.bounds.join(',') !== bounds.join(',')) {
			throw new Error(`Conflicting metric: ${prefixedName}`)
		}

		return existing
	}

	const metric: Metric = { name: prefixedName, help, type, bounds, samples: new Map() }
	registry.set(prefixedName, metric)

	return metric
}

function sample(metric: Metric, labels: Labels): Sample {
	const entries = Object.entries(labels).toSorted(([a], [b]) => a.localeCompare(b))
	const key = JSON.stringify(entries)
	let value = metric.samples.get(key)

	if (!value) {
		value = {
			labels: Object.fromEntries(entries),
			value: 0,
			count: 0,
			buckets: metric.bounds.map(() => 0),
		}
		metric.samples.set(key, value)
	}

	return value
}

function scalar(name: string, help: string, type: 'counter' | 'gauge') {
	const metric = register(name, help, type)

	return {
		inc(value = 1, labels: Labels = {}) {
			if (!Number.isFinite(value) || (type === 'counter' && value < 0)) {
				return
			}

			sample(metric, labels).value += value
		},
		// Collectors copy cumulative counters owned by other modules at scrape time.
		set(value: number, labels: Labels = {}) {
			if (!Number.isFinite(value) || (type === 'counter' && value < 0)) {
				return
			}

			sample(metric, labels).value = value
		},
	}
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function counter(name: string, help: string) {
	return scalar(name, help, 'counter')
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function gauge(name: string, help: string) {
	return scalar(name, help, 'gauge')
}

// oxlint-disable-next-line typescript/explicit-module-boundary-types
export function histogram(name: string, help: string, bounds: readonly number[] = durationBuckets) {
	const metric = register(
		name,
		help,
		'histogram',
		bounds.toSorted((a, b) => a - b),
	)

	return {
		// oxlint-disable-next-line typescript/explicit-module-boundary-types
		observe(value: number, labels: Labels = {}) {
			if (!Number.isFinite(value) || value < 0) {
				return
			}

			const series = sample(metric, labels)
			series.value += value
			series.count += 1
			metric.bounds.forEach((bound, i) => {
				if (value <= bound) {
					// oxlint-disable-next-line eslint/no-plusplus
					series.buckets[i]++
				}
			})
		},
	}
}

/** Each module owns its collector; registration replaces it on a development reload. */
export function collect(name: string, callback: () => void): void {
	collectors.set(name, callback)
}

function escape(value: string): string {
	return value.replaceAll('\\', String.raw`\\`).replaceAll('\n', String.raw`\n`)
}

function labelText(labels: Labels): string {
	const pairs = Object.entries(labels).map(
		([name, value]) => `${name}="${escape(value).replaceAll('"', String.raw`\"`)}"`,
	)

	return pairs.length > 0 ? `{${pairs.join(',')}}` : ''
}

/** Prometheus text exposition format 0.0.4; collection never runs on the request hot path. */
export function render(): string {
	for (const collector of collectors.values()) {
		collector()
	}

	const lines: string[] = []

	for (const metric of registry.values()) {
		lines.push(
			`# HELP ${metric.name} ${escape(metric.help)}`,
			`# TYPE ${metric.name} ${metric.type}`,
		)

		for (const series of metric.samples.values()) {
			const labels = labelText(series.labels)

			if (metric.type !== 'histogram') {
				lines.push(`${metric.name}${labels} ${series.value}`)
				continue
			}

			metric.bounds.forEach((bound, i) => {
				lines.push(
					`${metric.name}_bucket${labelText({ ...series.labels, le: String(bound) })} ${series.buckets[i]}`,
				)
			})
			lines.push(
				`${metric.name}_bucket${labelText({ ...series.labels, le: '+Inf' })} ${series.count}`,
				`${metric.name}_sum${labels} ${series.value}`,
				`${metric.name}_count${labels} ${series.count}`,
			)
		}
	}

	return `${lines.join('\n')}\n`
}
