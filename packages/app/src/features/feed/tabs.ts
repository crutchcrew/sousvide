/* The Latest videos tab is `/feed/subscriptions` itself; the Hidden tab lives below it. */
export const SUBSCRIPTION_SUB_TABS = ['hidden'] as const

export type SubscriptionsTab = 'latest' | (typeof SUBSCRIPTION_SUB_TABS)[number]

export function parseSubscriptionsSubTab(value: string | undefined): SubscriptionsTab | null {
	return SUBSCRIPTION_SUB_TABS.find((tab) => tab === value) ?? null
}

/** The `group` value for the subscriptions in no group. Group ids are 16 characters, so none can be this. */
export const UNGROUPED = 'ungrouped'

/** The page of a tab, showing one group (its id, or `UNGROUPED`) or with null every subscription. */
export function subscriptionsHref(tab: SubscriptionsTab, group: string | null): string {
	const path = tab === 'latest' ? '/feed/subscriptions' : `/feed/subscriptions/${tab}`

	return group === null ? path : `${path}?group=${encodeURIComponent(group)}`
}

/** A tab of the subscriptions feed, including the default `latest`; null for anything else. */
export function parseSubscriptionsTab(value: string): SubscriptionsTab | null {
	return value === 'latest' ? 'latest' : parseSubscriptionsSubTab(value)
}
