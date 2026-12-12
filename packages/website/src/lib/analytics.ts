interface BeaconAttributes {
	defer: boolean
	src: string
	'data-cf-beacon': string
}

/** Attributes for the public website's optional Cloudflare Web Analytics beacon. */
export function beaconAttributes(token?: string): BeaconAttributes | null {
	if (token === undefined || token === '') {
		return null
	}

	return {
		defer: true,
		src: 'https://static.cloudflareinsights.com/beacon.min.js',
		'data-cf-beacon': JSON.stringify({ token }),
	}
}
