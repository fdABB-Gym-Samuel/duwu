/**
 * Card data as it arrives from any source (AnkiConnect, a sync server, an
 * uploaded export), and how it becomes a knowledge level. Shared by the
 * browser and the server.
 */

export type CardState = 'new' | 'learning' | 'review' | 'relearning' | 'suspended';

export interface CardRow {
	word: string;
	reading?: string;
	state: CardState;
	/** Days; 0 for new cards. */
	interval: number;
	lapses: number;
	/** "Again" presses in the last 30 days of reviews (when the source has the review log). */
	fails?: number;
}

export type SnapshotLevel = 'solid' | 'known' | 'learning' | 'seen';

/** Interval (days) from which a well-behaved review card counts as solid. */
export const SOLID_INTERVAL = 21;
/** More lapses than this keeps a card from counting as solid. */
export const SOLID_MAX_LAPSES = 2;

const RANK: Record<SnapshotLevel, number> = { seen: 0, learning: 1, known: 2, solid: 3 };

/**
 * One card's level, or null for a card never studied: a deck prepared for
 * later says nothing about what the reader knows. Suspended cards that were
 * studied are "seen".
 */
export function cardLevel(c: CardRow): SnapshotLevel | null {
	switch (c.state) {
		case 'new':
			return null;
		case 'suspended':
			return 'seen';
		case 'learning':
		case 'relearning':
			return 'learning';
		case 'review':
			return c.interval >= SOLID_INTERVAL && c.lapses <= SOLID_MAX_LAPSES ? 'solid' : 'known';
	}
}

/** The better of two levels (a word with a recognition and a production card takes the best). */
export function betterLevel(a: SnapshotLevel, b: SnapshotLevel): SnapshotLevel {
	return RANK[a] >= RANK[b] ? a : b;
}

export function levelRank(l: SnapshotLevel): number {
	return RANK[l];
}

/**
 * Anki's card numbers: type 0 new, 1 learning, 2 review, 3 relearning; queue
 * -1 suspended (and -2/-3 buried, which still count by their type). A
 * suspended card never studied is still new.
 */
export function stateFromAnki(type: number, queue: number): CardState {
	if (queue === -1) return type === 0 ? 'new' : 'suspended';
	switch (type) {
		case 1:
			return 'learning';
		case 2:
			return 'review';
		case 3:
			return 'relearning';
		default:
			return 'new';
	}
}

const ENTITIES: Record<string, string> = { '&nbsp;': ' ', '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const HAN_RUN = /\p{Script=Han}+/u;

/** The Chinese word in a note field: tags and entities removed, the first run of characters. */
export function wordFromField(field: string): string | null {
	const text = field
		.replace(/<[^>]*>/g, ' ')
		.replace(/&[a-z#0-9]+;/gi, (e) => ENTITIES[e] ?? ' ')
		.replace(/\[sound:[^\]]*\]/g, ' ');
	const m = HAN_RUN.exec(text);
	return m ? m[0] : null;
}

/** A plain-text reading (pinyin) from a note field, if any. */
export function readingFromField(field: string): string | undefined {
	const text = field.replace(/<[^>]*>/g, ' ').replace(/&[a-z#0-9]+;/gi, ' ').replace(/\s+/g, ' ').trim();
	return text === '' ? undefined : text;
}
