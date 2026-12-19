import { stateFromAnki, wordFromField, readingFromField, type CardRow } from './cards';

/**
 * A small AnkiConnect client that works in the browser (local Anki) and on the
 * server (a remote AnkiConnect the user exposes). API version 6.
 */

export interface Connection {
	/** e.g. http://localhost:8765 */
	url: string;
	/** AnkiConnect's apiKey setting, required for remote connections. */
	key?: string;
	fetch?: typeof fetch;
}

export class AnkiConnectError extends Error {}

export async function call<T>(conn: Connection, action: string, params: Record<string, unknown> = {}): Promise<T> {
	const f = conn.fetch ?? fetch;
	let res: Response;
	try {
		res = await f(conn.url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ action, version: 6, params, ...(conn.key ? { key: conn.key } : {}) })
		});
	} catch {
		throw new AnkiConnectError(`Can't reach AnkiConnect at ${conn.url}. Is Anki open, and is this site allowed?`);
	}
	if (!res.ok) throw new AnkiConnectError(`AnkiConnect answered ${res.status}`);
	const body = (await res.json()) as { result: T; error: string | null };
	if (body.error) throw new AnkiConnectError(`AnkiConnect: ${body.error}`);
	return body.result;
}

export interface CardInfo {
	cardId: number;
	note: number;
	deckName: string;
	modelName: string;
	fields: Record<string, { value: string; order: number }>;
	type: number;
	queue: number;
	interval: number;
	lapses: number;
}

export interface Mapping {
	decks: string[];
	/** Note field holding the Chinese word. */
	wordField: string;
	/** Optional field holding the reading. */
	readingField?: string;
}

export const version = (conn: Connection) => call<number>(conn, 'version');
export const deckNames = (conn: Connection) => call<string[]>(conn, 'deckNames');

/** Field names of the note types used in the given decks (for choosing the word field). */
export async function fieldNames(conn: Connection, decks: string[]): Promise<string[]> {
	const ids = await call<number[]>(conn, 'findCards', { query: deckQuery(decks) });
	const sample = await call<CardInfo[]>(conn, 'cardsInfo', { cards: ids.slice(0, 50) });
	const names = new Set<string>();
	for (const c of sample) for (const f of Object.keys(c.fields)) names.add(f);
	return [...names];
}

function deckQuery(decks: string[]): string {
	return decks.map((d) => `"deck:${d.replace(/"/g, '\\"')}"`).join(' OR ');
}

const BATCH = 500;

/** Every card in the mapped decks, as rows. Cards without a word in the field are skipped. */
export async function snapshot(conn: Connection, m: Mapping, onProgress?: (done: number, total: number) => void): Promise<CardRow[]> {
	const ids = await call<number[]>(conn, 'findCards', { query: deckQuery(m.decks) });
	// Older AnkiConnect versions may lack the review-log actions; the words still count.
	const fails = await recentFails(conn, m).catch(() => new Map<number, number>());
	const rows: CardRow[] = [];
	for (let i = 0; i < ids.length; i += BATCH) {
		const infos = await call<CardInfo[]>(conn, 'cardsInfo', { cards: ids.slice(i, i + BATCH) });
		for (const c of infos) {
			const row = rowFromCard(c, m);
			if (row) rows.push({ ...row, fails: fails.get(c.cardId) ?? 0 });
		}
		onProgress?.(Math.min(i + BATCH, ids.length), ids.length);
	}
	return rows;
}

export function rowFromCard(c: CardInfo, m: Mapping): CardRow | null {
	const field = c.fields[m.wordField];
	if (!field) return null;
	const word = wordFromField(field.value);
	if (!word) return null;
	const reading = m.readingField && c.fields[m.readingField] ? readingFromField(c.fields[m.readingField].value) : undefined;
	return { word, reading, state: stateFromAnki(c.type, c.queue), interval: c.interval, lapses: c.lapses };
}

/** Adds a note (for "Make an Anki card"). Returns the note id. */
export function addNote(
	conn: Connection,
	note: { deckName: string; modelName: string; fields: Record<string, string>; tags?: string[] }
): Promise<number> {
	return call<number>(conn, 'addNote', { note: { ...note, options: { allowDuplicate: false } } });
}

/** "Again" presses per card in the last 30 days, for cards in the mapped decks. */
export async function recentFails(conn: Connection, m: Mapping): Promise<Map<number, number>> {
	const out = new Map<number, number>();
	const ids = await call<number[]>(conn, 'findCards', { query: `(${deckQuery(m.decks)}) rated:30:1` });
	const since = Date.now() - 30 * 86_400_000;
	for (let i = 0; i < ids.length; i += BATCH) {
		const reviews = await call<Record<string, { id: number; ease: number; type: number }[]>>(conn, 'getReviewsOfCards', {
			cards: ids.slice(i, i + BATCH)
		});
		for (const [cid, list] of Object.entries(reviews))
			out.set(Number(cid), list.filter((r) => r.ease === 1 && r.type >= 0 && r.type <= 3 && r.id > since).length);
	}
	return out;
}
