/* The Latest videos tab is `/feed/subscriptions` itself; the Hidden tab lives below it. */
export const SUBSCRIPTION_SUB_TABS = ['hidden'] as const

export type SubscriptionsTab = 'latest' | (typeof SUBSCRIPTION_SUB_TABS)[number]

export function parseSubscriptionsSubTab(value: string | undefined): SubscriptionsTab | null {
	return SUBSCRIPTION_SUB_TABS.find((tab) => tab === value) ?? null
}

/** A tab of the subscriptions feed, including the default `latest`; null for anything else. */
export function parseSubscriptionsTab(value: string): SubscriptionsTab | null {
	return value === 'latest' ? 'latest' : parseSubscriptionsSubTab(value)
}
