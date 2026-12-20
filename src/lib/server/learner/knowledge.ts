import type { DatabaseSync } from 'node:sqlite';
import { betterLevel, cardLevel, levelRank, type CardRow, type SnapshotLevel } from '../../anki/cards';
import { Knowledge, type Level } from '../text/coverage';

/**
 * A user's word knowledge: the latest snapshot of each source they connected,
 * their own marks, and evidence from reading. See docs/architecture.md,
 * "The learner model".
 */

/** Lookups of a word within this window... */
export const LOOKUP_WINDOW_MS = 30 * 24 * 3600 * 1000;
/** ...at least this many times demote it one step. */
export const LOOKUPS_TO_DEMOTE = 3;

/** Texts to read a word in, without looking it up, before reading alone makes it known (0 turns this off). */
export const DEFAULT_READ_TO_LEARN = 10;
export const MAX_READ_TO_LEARN = 50;

/** The reader's setting, or the default. */
export function readToLearn(db: DatabaseSync, userId: string): number {
	const u = db.prepare('SELECT settings_json FROM users WHERE id = ?').get(userId) as { settings_json: string } | undefined;
	const v = u ? (JSON.parse(u.settings_json) as Record<string, unknown>).readToLearn : undefined;
	return typeof v === 'number' && v >= 0 && v <= MAX_READ_TO_LEARN ? Math.floor(v) : DEFAULT_READ_TO_LEARN;
}

export interface ReadCount {
	/** Texts the word came up in, as far as the reader got (or tapped it). */
	texts: number;
	/** Of those, the texts where they didn't look it up or ask about it. */
	clean: number;
	/** When they last started one of those texts. */
	lastAt: number;
}

/**
 * How often a reader has met each word while reading in duwu: each text
 * counts once, and only up to where they got (the sections they scrolled
 * to), or anywhere they tapped the word. A word they look up in a text
 * still counts as met there, but not towards knowing it.
 */
export function readCounts(db: DatabaseSync, userId: string, word?: string): Map<string, ReadCount> {
	const rows = db
		.prepare(
			`SELECT word, COUNT(*) AS texts, SUM(1 - looked) AS clean, MAX(at) AS last_at FROM (
			   SELECT v.word AS word, COALESCE(r.finished_at, r.started_at) AS at,
			     EXISTS (SELECT 1 FROM word_events e WHERE e.user_id = r.user_id AND e.text_id = r.text_id AND e.word = v.word
			             AND e.kind IN ('lookup', 'explain')) AS looked,
			     r.finished_at IS NOT NULL OR EXISTS (
			       SELECT 1 FROM text_tokens t JOIN text_sections s ON s.text_id = t.text_id AND t.start >= s.start AND t.start < s.end
			       WHERE t.text_id = r.text_id AND t.word = v.word AND s.start <= r.position) AS reached
			   FROM readings r JOIN text_vocab v ON v.text_id = r.text_id
			   WHERE r.user_id = ?${word === undefined ? '' : ' AND v.word = ?'}
			 ) WHERE reached OR looked GROUP BY word`
		)
		.all(...(word === undefined ? [userId] : [userId, word])) as { word: string; texts: number; clean: number; last_at: number }[];
	return new Map(rows.map((r) => [r.word, { texts: Number(r.texts), clean: Number(r.clean), lastAt: Number(r.last_at) }]));
}

/** Replaces one source's snapshot with these cards (one row per word, its best card). */
export function saveSnapshot(db: DatabaseSync, userId: string, sourceId: string, cards: CardRow[], now = Date.now()): number {
	const best = new Map<string, { level: SnapshotLevel; reading?: string; interval: number; lapses: number; fails: number }>();
	for (const c of cards) {
		const level = cardLevel(c);
		// Cards never studied (a deck kept for later) don't make a word known.
		if (!level) continue;
		const prev = best.get(c.word);
		if (!prev) best.set(c.word, { level, reading: c.reading, interval: c.interval, lapses: c.lapses, fails: c.fails ?? 0 });
		else
			best.set(c.word, {
				level: betterLevel(prev.level, level),
				reading: prev.reading ?? c.reading,
				interval: Math.max(prev.interval, c.interval),
				lapses: Math.min(prev.lapses, c.lapses),
				// Every card of a word (recognition, recall) counts towards struggling with it.
				fails: prev.fails + (c.fails ?? 0)
			});
	}
	const insert = db.prepare(
		`INSERT INTO word_states (user_id, source_id, word, reading, level, interval_days, lapses, recent_fails, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
	);
	db.exec('BEGIN');
	try {
		db.prepare('DELETE FROM word_states WHERE user_id = ? AND source_id = ?').run(userId, sourceId);
		for (const [word, b] of best) insert.run(userId, sourceId, word, b.reading ?? null, b.level, b.interval, b.lapses, b.fails, now);
		db.prepare('UPDATE anki_sources SET last_synced_at = ?, last_error = NULL WHERE id = ? AND user_id = ?').run(now, sourceId, userId);
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
	return best.size;
}

export type Mark = 'known' | 'unknown' | 'not_interested';

export function setMark(db: DatabaseSync, userId: string, word: string, mark: Mark | null, now = Date.now()): void {
	if (mark === null) db.prepare('DELETE FROM word_marks WHERE user_id = ? AND word = ?').run(userId, word);
	else
		db.prepare(
			`INSERT INTO word_marks (user_id, word, mark, updated_at) VALUES (?, ?, ?, ?)
			 ON CONFLICT (user_id, word) DO UPDATE SET mark = excluded.mark, updated_at = excluded.updated_at`
		).run(userId, word, mark, now);
}

/** Marks many words known at once (e.g. "I know HSK 1–3"). */
export function markKnown(db: DatabaseSync, userId: string, words: Iterable<string>, now = Date.now()): void {
	db.exec('BEGIN');
	try {
		for (const w of words) setMark(db, userId, w, 'known', now);
		db.exec('COMMIT');
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

export function recordEvent(
	db: DatabaseSync,
	userId: string,
	word: string,
	kind: 'lookup' | 'explain' | 'card' | 'translate',
	textId: string | null,
	now = Date.now()
): void {
	db.prepare('INSERT INTO word_events (user_id, word, text_id, kind, at) VALUES (?, ?, ?, ?, ?)').run(userId, word, textId, kind, now);
}

const DEMOTE: Record<SnapshotLevel, SnapshotLevel> = { solid: 'known', known: 'learning', learning: 'learning', seen: 'seen' };

export interface WordLevels {
	levels: Map<string, Level>;
	/** Words the user never wants offered as new words. */
	notInterested: Set<string>;
}

/** Every word's level for a user: newest source wins, marks override when newer, lookups demote. */
export function wordLevels(db: DatabaseSync, userId: string, now = Date.now()): WordLevels {
	const newest = new Map<string, { level: SnapshotLevel; at: number }>();
	const rows = db.prepare('SELECT word, level, updated_at FROM word_states WHERE user_id = ?').all(userId) as {
		word: string;
		level: SnapshotLevel;
		updated_at: number;
	}[];
	for (const r of rows) {
		const prev = newest.get(r.word);
		// Newest data wins; on a tie (same sync), the better level.
		if (!prev || r.updated_at > prev.at || (r.updated_at === prev.at && levelRank(r.level) > levelRank(prev.level)))
			newest.set(r.word, { level: r.level, at: Number(r.updated_at) });
	}

	const levels = new Map<string, Level>();
	for (const [w, v] of newest) levels.set(w, v.level);

	const notInterested = new Set<string>();
	const marks = db.prepare('SELECT word, mark, updated_at FROM word_marks WHERE user_id = ?').all(userId) as {
		word: string;
		mark: Mark;
		updated_at: number;
	}[];
	const unknownAt = new Map<string, number>();
	for (const m of marks) {
		if (m.mark === 'unknown') unknownAt.set(m.word, Number(m.updated_at));
		if (m.mark === 'not_interested') {
			notInterested.add(m.word);
			continue;
		}
		const snap = newest.get(m.word);
		if (snap && snap.at > m.updated_at) continue;
		if (m.mark === 'unknown') levels.delete(m.word);
		else if (!snap || levelRank(snap.level) < levelRank('known')) levels.set(m.word, 'known');
	}

	// Reading in duwu: meeting a word makes it learning, and reading it in
	// enough texts without looking it up makes it known, even if Anki (or
	// the list it came from) hasn't got there. "I don't know this" wins
	// until they read it again.
	const need = readToLearn(db, userId);
	if (need > 0)
		for (const [w, c] of readCounts(db, userId)) {
			if ((unknownAt.get(w) ?? -1) >= c.lastAt) continue;
			const l: SnapshotLevel = c.clean >= need ? 'known' : 'learning';
			const cur = levels.get(w);
			if (!cur || cur === 'unknown' || levelRank(cur) < levelRank(l)) levels.set(w, l);
		}

	const lookups = db
		.prepare(
			`SELECT word, COUNT(*) AS n FROM word_events WHERE user_id = ? AND kind = 'lookup' AND at >= ?
			 GROUP BY word HAVING n >= ?`
		)
		.all(userId, now - LOOKUP_WINDOW_MS, LOOKUPS_TO_DEMOTE) as { word: string }[];
	for (const { word } of lookups) {
		const l = levels.get(word);
		if (l && l !== 'unknown') levels.set(word, DEMOTE[l]);
	}

	return { levels, notInterested };
}

/** The user's knowledge, ready for coverage checks. */
export function knowledgeOf(db: DatabaseSync, userId: string, now = Date.now()): Knowledge {
	return new Knowledge(wordLevels(db, userId, now).levels);
}
