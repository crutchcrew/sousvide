export async function savePreferences(
	patch: Record<string, boolean | number | string>,
): Promise<void> {
	const response = await fetch('/api/account/preferences', {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(patch),
	})

	if (!response.ok) {
		throw new Error('Could not save your changes')
	}
}
