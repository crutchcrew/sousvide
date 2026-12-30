/* The chat API types. Plain interfaces, so the web client can type-import them. */

/** One piece of a chat message: text, or a channel's own emoji as a picture. */
export interface ChatRun {
	/** The text, or the emoji's name such as `:wave:`. */
	text: string
	/** A signed 48 px `/ggpht/` URL of a custom emoji. */
	emojiUrl?: string
}

export interface ChatMessage {
	kind: 'message'
	id: string
	author: {
		channelId: string
		name: string
		/** A signed 48 px `/ggpht/` URL, null without an avatar. */
		avatarUrl: string | null
	}
	/** Empty for a Super Chat without a message. */
	runs: ChatRun[]
	/** What a Super Chat paid, as YouTube writes it (`$10.00`); null for a plain message. */
	amount: string | null
	/** The moment of the video it was sent at; null in a live chat. */
	offsetMs: number | null
}

/** Takes messages back: the one with `messageId`, or every one `channelId` has sent so far. */
export interface ChatRemoval {
	kind: 'removal'
	messageId: string | null
	channelId: string | null
	offsetMs: number | null
}

export type ChatItem = ChatMessage | ChatRemoval

export interface ChatPage {
	/** Oldest first. */
	items: ChatItem[]
	/** Pass as `cursor` for what comes next, null once the chat is over. */
	nextCursor: string | null
	/** How long to wait before the next request, 1000 to 20000. */
	waitMs: number
}
