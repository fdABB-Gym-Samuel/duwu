import type { Level } from '../text/coverage';
import type { ListWord } from '../lists';

/**
 * Planning a text for one reader: which new words it may use (a pool from
 * their "learn next" list), which learning words to practise, how long it
 * is, and how much of it must be known. See docs/architecture.md, "Plan".
 */

export type Length = 'short' | 'medium' | 'long';

export const LENGTH_CHARS: Record<Length, number> = { short: 200, medium: 400, long: 800 };

export interface Request {
	genre: string;
	topic?: string;
	length: Length;
	listId: string;
	/** About how many pool words to use. */
	target: number;
	/** How many words go in the pool. */
	poolSize: number;
	/** Words the reader removed from the pool this time. */
	excluded?: string[];
	/** Make practising the words they keep forgetting a goal of this text. */
	focus?: boolean;
	/** A story in this many chapters (1 or absent: a single text). */
	chapters?: number;
}

export const MAX_CHAPTERS = 12;

/** Where a text stands in a story in chapters. */
export interface ChapterPlan {
	number: number;
	of: number;
	/** The plan for the whole story, one line per chapter (empty for chapter 1: the model writes it). */
	storyPlan: string[];
	/** The chapters written so far, in order. */
	previous: { title: string; body: string; outline?: string[] }[];
}

export interface Plan {
	genre: string;
	topic?: string;
	lengthChars: number;
	pool: ListWord[];
	minPool: number;
	maxPool: number;
	/** Words the reader knows but keeps forgetting (first), then words still being learned. */
	practise: string[];
	/** The reader asked for a text around the words they keep forgetting. */
	focus: boolean;
	/** Coverage the text must reach (known or seen, pool words count as unknown). */
	minCoverage: number;
	/** Coverage the model is asked to aim for. */
	targetCoverage: number;
	/** Words the reader knows or has seen: the vocabulary the model may use freely. */
	allowed: string[];
	/** A chapter of a longer story. */
	chapter?: ChapterPlan;
	/** New words from earlier chapters: the reader met them there, so they count as seen. */
	recycled?: string[];
}

/** The reader's difficulty setting: the coverage they're aiming for. */
export interface Difficulty {
	targetCoverage: number;
}

export const DEFAULT_DIFFICULTY: Difficulty = { targetCoverage: 0.96 };
export const MIN_COVERAGE = 0.95;
export const MAX_COVERAGE = 0.98;

/** Look this many words ahead in the list when choosing the pool. */
const LOOKAHEAD = 2;
const MAX_PRACTISE = 8;

/** Share of a word's characters the reader doesn't know well (0 = all known). */
function unknownCharShare(word: string, knowsChar: (c: string) => boolean): number {
	const chars = [...word];
	return chars.filter((c) => !knowsChar(c)).length / chars.length;
}

/**
 * The pool: the next words in the list the reader doesn't know yet, skipping
 * ones they never want and ones removed this time. Of the next
 * `poolSize * LOOKAHEAD` candidates, words made of characters they know are
 * preferred, keeping the list's order otherwise.
 */
export function choosePool(
	list: ListWord[],
	levels: Map<string, Level>,
	notInterested: Set<string>,
	knowsChar: (c: string) => boolean,
	poolSize: number,
	excluded: string[] = []
): ListWord[] {
	const skip = new Set(excluded);
	const candidates: { w: ListWord; i: number }[] = [];
	for (let i = 0; i < list.length && candidates.length < poolSize * LOOKAHEAD; i++) {
		const w = list[i];
		const level = levels.get(w.word);
		if ((level && level !== 'unknown') || notInterested.has(w.word) || skip.has(w.word)) continue;
		candidates.push({ w, i });
	}
	return candidates
		.map((c, order) => ({ ...c, score: order + unknownCharShare(c.w.word, knowsChar) * poolSize * LOOKAHEAD }))
		.sort((a, b) => a.score - b.score)
		.slice(0, poolSize)
		.sort((a, b) => a.i - b.i)
		.map((c) => c.w);
}

export function makePlan(
	req: Request,
	list: ListWord[],
	levels: Map<string, Level>,
	notInterested: Set<string>,
	knowsChar: (c: string) => boolean,
	difficulty: Difficulty = DEFAULT_DIFFICULTY,
	/** Words they keep forgetting, worst first (see learner/struggles). */
	struggling: string[] = []
): Plan {
	const pool = choosePool(list, levels, notInterested, knowsChar, req.poolSize, req.excluded);
	const target = Math.max(1, Math.min(req.target, pool.length));
	const allowed: string[] = [];
	const learning: string[] = [];
	for (const [w, l] of levels) {
		if (l === 'unknown') continue;
		allowed.push(w);
		if (l === 'learning') learning.push(w);
	}
	const targetCoverage = Math.min(MAX_COVERAGE, Math.max(MIN_COVERAGE, difficulty.targetCoverage));
	return {
		genre: req.genre,
		topic: req.topic?.trim() || undefined,
		lengthChars: LENGTH_CHARS[req.length],
		pool,
		// With nothing left to learn in the list, a text needs no new words.
		minPool: pool.length ? Math.max(1, target - 1) : 0,
		maxPool: Math.min(pool.length, target + 2),
		practise: [...new Set([...struggling.filter((w) => levels.has(w) && levels.get(w) !== 'unknown' && !notInterested.has(w)), ...learning])].slice(0, MAX_PRACTISE),
		focus: !!req.focus,
		minCoverage: MIN_COVERAGE,
		targetCoverage,
		allowed
	};
}

/** Moves the reader's target after a reading: "easy" asks for more new words, "hard" for fewer. */
export function adjustDifficulty(d: Difficulty, rating: 'easy' | 'right' | 'hard', lookupsPer100: number): Difficulty {
	let step = 0;
	if (rating === 'easy') step = -0.005;
	else if (rating === 'hard') step = 0.005;
	else if (lookupsPer100 > 6) step = 0.0025;
	else if (lookupsPer100 < 1) step = -0.0025;
	const t = Math.round((d.targetCoverage + step) * 10000) / 10000;
	return { targetCoverage: Math.min(MAX_COVERAGE, Math.max(MIN_COVERAGE, t)) };
}
