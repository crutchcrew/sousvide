import type { Page } from '@playwright/test'

import type { ChatMessage } from '#/features/chat/shared/chat'

import { chatMessageFactory } from '../../factories/chat'

interface ChatRequest {
	cursor: string
	t: number | null
}

/** Answers the chat route with `answer`, and returns the requests made to it. */
export async function mockChat(
	page: Page,
	answer: (request: ChatRequest, count: number) => object,
): Promise<ChatRequest[]> {
	const requests: ChatRequest[] = []

	await page.route(/\/api\/watch\/[^/]+\/chat\?/u, async (route) => {
		const { searchParams } = new URL(route.request().url())
		const t = searchParams.get('t')
		const request = { cursor: searchParams.get('cursor') ?? '', t: t === null ? null : Number(t) }

		requests.push(request)
		await route.fulfill({ json: answer(request, requests.length) })
	})

	return requests
}

/** A message whose text is also its id. */
export function message(text: string, offsetMs: number | null = null): ChatMessage {
	return chatMessageFactory.build({ id: text, runs: [{ text }], offsetMs })
}
