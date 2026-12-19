import type { DatabaseSync } from 'node:sqlite';
import type { Level } from '../text/coverage';
import { LOOKUP_WINDOW_MS, wordLevels } from './knowledge';

/**
 * Words and characters the learner keeps forgetting: "Again" presses in Anki
 * over the last 30 days, and words looked up again and again while reading.
 */

export interface StrugglingWord {
	word: string;
	/** "Again" presses in Anki, last 30 days (all cards of the word). */
	fails: number;
	/** Dictionary lookups while reading, last 30 days. */
	lookups: number;
	level: Level;
	score: number;
}

export interface StrugglingChar {
	char: string;
	score: number;
	/** The struggling words it appears in. */
	words: string[];
}

export interface Struggles {
	words: StrugglingWord[];
	characters: StrugglingChar[];
}

/** One "Again" weighs as much as two lookups. */
const FAIL_WEIGHT = 2;
/** Below this score a word isn't a struggle, just a slip. */
const MIN_SCORE = 2;

export function struggles(db: DatabaseSync, userId: string, now = Date.now(), limit = 30): Struggles {
	const { levels, notInterested } = wordLevels(db, userId, now);
	const byWord = new Map<string, { fails: number; lookups: number }>();
	const get = (w: string) => byWord.get(w) ?? (byWord.set(w, { fails: 0, lookups: 0 }), byWord.get(w)!);

	// Several sources may hold the same deck: take the largest count, not the sum.
	for (const r of db
		.prepare('SELECT word, MAX(recent_fails) AS n FROM word_states WHERE user_id = ? AND recent_fails > 0 GROUP BY word')
		.all(userId) as { word: string; n: number }[])
		get(r.word).fails = Number(r.n);
	for (const r of db
		.prepare(`SELECT word, COUNT(*) AS n FROM word_events WHERE user_id = ? AND kind = 'lookup' AND at >= ? GROUP BY word`)
		.all(userId, now - LOOKUP_WINDOW_MS) as { word: string; n: number }[])
		get(r.word).lookups = Number(r.n);

	const words: StrugglingWord[] = [];
	for (const [word, s] of byWord) {
		if (notInterested.has(word)) continue;
		const score = s.fails * FAIL_WEIGHT + s.lookups;
		if (score < MIN_SCORE) continue;
		words.push({ word, ...s, level: levels.get(word) ?? 'unknown', score });
	}
	words.sort((a, b) => b.score - a.score || a.word.localeCompare(b.word));

	// A character is a struggle when it is a struggling word itself or turns up in several.
	const chars = new Map<string, StrugglingChar>();
	for (const w of words)
		for (const c of new Set(w.word)) {
			if (!/\p{Script=Han}/u.test(c)) continue;
			const e = chars.get(c) ?? { char: c, score: 0, words: [] };
			e.score += w.score;
			e.words.push(w.word);
			chars.set(c, e);
		}
	const characters = [...chars.values()]
		.filter((c) => c.words.length >= 2 || c.words[0] === c.char)
		.sort((a, b) => b.score - a.score || a.char.localeCompare(b.char));

	return { words: words.slice(0, limit), characters: characters.slice(0, limit) };
}
