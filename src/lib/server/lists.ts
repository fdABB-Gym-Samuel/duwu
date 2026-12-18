import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { hskWords, type HskWord } from './text/hsk';

/**
 * "Learn next" lists. Built-in ones (HSK 2.0 levels, HSK 3.0 levels, and a
 * frequency list beyond HSK) are created from the HSK data on first start;
 * users add their own by pasting or uploading words.
 */

export interface ListWord {
	word: string;
	pinyin?: string;
	gloss?: string;
}

export interface ListInfo {
	id: string;
	name: string;
	description: string;
	own: boolean;
	size: number;
}

/** Built-in lists as (id, name, description, words in learning order). */
export function builtinLists(words: HskWord[] = hskWords()): { id: string; name: string; description: string; words: HskWord[] }[] {
	const byFreq = (a: HskWord, b: HskWord) => (a.freq || 1e9) - (b.freq || 1e9);
	const lists = [];
	for (let l = 1; l <= 6; l++)
		lists.push({ id: `hsk2-${l}`, name: `HSK ${l} (HSK 2.0)`, description: 'Built-in', words: words.filter((w) => w.old === l).sort(byFreq) });
	for (let l = 1; l <= 7; l++)
		lists.push({
			id: `hsk3-${l}`,
			name: l === 7 ? 'HSK 3.0 · levels 7–9' : `HSK 3.0 · level ${l}`,
			description: 'Built-in',
			words: words.filter((w) => w.new === l).sort(byFreq)
		});
	lists.push({
		id: 'freq',
		name: 'Most frequent words',
		description: 'Built-in · by frequency, beyond HSK',
		words: words.filter((w) => w.freq > 0).sort(byFreq)
	});
	return lists;
}

/** Creates the built-in lists if they don't exist yet. */
export function seedBuiltinLists(db: DatabaseSync, words?: HskWord[], now = Date.now()): void {
	const exists = db.prepare('SELECT 1 FROM lists WHERE id = ?');
	const addList = db.prepare('INSERT INTO lists (id, owner_id, name, description, created_at) VALUES (?, NULL, ?, ?, ?)');
	const addWord = db.prepare('INSERT INTO list_words (list_id, rank, word, pinyin, gloss) VALUES (?, ?, ?, ?, ?)');
	db.exec('BEGIN');
	try {
		for (const l of builtinLists(words)) {
			if (exists.get(l.id)) continue;
			addList.run(l.id, l.name, l.description, now);
			l.words.forEach((w, i) => addWord.run(l.id, i, w.word, w.pinyin, w.gloss));
		}
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

/** Lists a user can choose from: built-in ones and their own. */
export function listsFor(db: DatabaseSync, userId: string): ListInfo[] {
	const rows = db
		.prepare(
			`SELECT l.id, l.name, l.description, l.owner_id, COUNT(w.rank) AS size
			 FROM lists l LEFT JOIN list_words w ON w.list_id = l.id
			 WHERE l.owner_id IS NULL OR l.owner_id = ?
			 GROUP BY l.id ORDER BY l.owner_id IS NULL DESC, l.created_at, l.id`
		)
		.all(userId) as { id: string; name: string; description: string; owner_id: string | null; size: number }[];
	return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, own: r.owner_id !== null, size: Number(r.size) }));
}

/** A list's words in order, if the user may use it. */
export function listWords(db: DatabaseSync, userId: string, listId: string): ListWord[] | null {
	const l = db.prepare('SELECT owner_id FROM lists WHERE id = ?').get(listId) as { owner_id: string | null } | undefined;
	if (!l || (l.owner_id !== null && l.owner_id !== userId)) return null;
	const rows = db.prepare('SELECT word, pinyin, gloss FROM list_words WHERE list_id = ? ORDER BY rank').all(listId) as {
		word: string;
		pinyin: string | null;
		gloss: string | null;
	}[];
	return rows.map((r) => ({ word: r.word, pinyin: r.pinyin ?? undefined, gloss: r.gloss ?? undefined }));
}

/**
 * Parses pasted or uploaded words: one per line, or CSV/TSV with optional
 * pinyin and gloss columns. Lines without Chinese characters are skipped, as
 * are repeats.
 */
export function parseWordList(text: string): ListWord[] {
	const seen = new Set<string>();
	const out: ListWord[] = [];
	for (const raw of text.split(/\r?\n/)) {
		const cols = raw.split(/\t|,(?=(?:[^"]*"[^"]*")*[^"]*$)/).map((c) => c.trim().replace(/^"|"$/g, ''));
		const m = /\p{Script=Han}+/u.exec(cols[0] ?? '');
		if (!m || seen.has(m[0])) continue;
		seen.add(m[0]);
		out.push({ word: m[0], pinyin: cols[1] || undefined, gloss: cols[2] || undefined });
	}
	return out;
}

export function createList(db: DatabaseSync, userId: string, name: string, words: ListWord[], now = Date.now()): string {
	const id = randomUUID();
	db.exec('BEGIN');
	try {
		db.prepare('INSERT INTO lists (id, owner_id, name, description, created_at) VALUES (?, ?, ?, ?, ?)').run(id, userId, name, 'Yours', now);
		const add = db.prepare('INSERT INTO list_words (list_id, rank, word, pinyin, gloss) VALUES (?, ?, ?, ?, ?)');
		words.forEach((w, i) => add.run(id, i, w.word, w.pinyin ?? null, w.gloss ?? null));
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
	return id;
}

export function deleteList(db: DatabaseSync, userId: string, listId: string): boolean {
	return Number(db.prepare('DELETE FROM lists WHERE id = ? AND owner_id = ?').run(listId, userId).changes) > 0;
}
