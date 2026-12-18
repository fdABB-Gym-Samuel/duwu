import type { Token } from './segment';

/** How well a reader knows a word (see docs/architecture.md, "The learner model"). */
export type Level = 'solid' | 'known' | 'learning' | 'seen' | 'unknown';

/** Levels that count towards coverage ("known or seen"). */
const COVERED: ReadonlySet<Level> = new Set(['solid', 'known', 'learning', 'seen']);

/** A reader's word levels, e.g. from their Anki snapshot. */
export class Knowledge {
	private readonly levels: Map<string, Level>;
	private readonly chars = new Set<string>();

	constructor(levels: Iterable<[string, Level]>) {
		this.levels = new Map(levels);
		for (const [word, level] of this.levels) {
			if (level === 'solid' || level === 'known') for (const c of word) this.chars.add(c);
		}
	}

	level(word: string): Level {
		return this.levels.get(word) ?? 'unknown';
	}

	covers(word: string): boolean {
		return COVERED.has(this.level(word));
	}

	/** The level a reader effectively has: a word made of covered parts (一家, 不是) reads as known. */
	readingLevel(word: string): Level {
		const l = this.level(word);
		return l === 'unknown' && readableFromParts(word, this) ? 'known' : l;
	}

	/** A character the reader knows well, as part of a well-known word. */
	knowsChar(c: string): boolean {
		return this.chars.has(c);
	}
}

export interface Coverage {
	/** Word tokens counted (names, punctuation, numbers and Latin excluded). */
	words: number;
	/** Of those, how many the reader knows or has seen. */
	covered: number;
	/** covered / words (1 for a text with no words). */
	ratio: number;
	/** Unknown words that are in the pool (planned new words), with counts. */
	planned: Map<string, number>;
	/** Unknown words that are not in the pool, with counts. */
	unplanned: Map<string, number>;
}

/**
 * A word the reader hasn't learnt as such but can read from its parts: it
 * splits completely into words they know or have seen. 牛肉面 with 牛肉 and 面
 * known counts as covered, and so do jieba's number-and-measure phrases such
 * as 一个五十多岁 (一个 + 五十 + 多 + 岁, or single characters known as words).
 */
export function readableFromParts(word: string, k: Knowledge): boolean {
	const chars = [...word];
	if (chars.length < 2) return false;
	// ok[i]: the first i characters split into covered words (no piece is the whole word).
	const ok: boolean[] = [true];
	for (let i = 1; i <= chars.length; i++) {
		ok[i] = false;
		for (let j = 0; j < i && !ok[i]; j++) {
			if (j === 0 && i === chars.length) continue;
			ok[i] = ok[j] && k.covers(chars.slice(j, i).join(''));
		}
	}
	return ok[chars.length];
}

/** How much of a text the reader already knows, and which unknown words it uses. */
export function coverage(tokens: Token[], k: Knowledge, pool: Iterable<string> = []): Coverage {
	const inPool = new Set(pool);
	const planned = new Map<string, number>();
	const unplanned = new Map<string, number>();
	let words = 0;
	let covered = 0;
	for (const t of tokens) {
		if (t.kind !== 'word') continue;
		words++;
		if (k.covers(t.text) || readableFromParts(t.text, k)) {
			covered++;
			continue;
		}
		const into = inPool.has(t.text) ? planned : unplanned;
		into.set(t.text, (into.get(t.text) ?? 0) + 1);
	}
	return { words, covered, ratio: words === 0 ? 1 : covered / words, planned, unplanned };
}

export interface PlanCheck {
	ok: boolean;
	problems: string[];
}

/**
 * Checks a text against its plan: coverage within the target (pool words
 * count as new, so they lower coverage like any unknown word), and between
 * `minPool` and `maxPool` different pool words used.
 */
export function checkPlan(
	c: Coverage,
	plan: { minCoverage: number; minPool: number; maxPool: number }
): PlanCheck {
	const problems: string[] = [];
	if (c.ratio < plan.minCoverage)
		problems.push(`coverage ${(c.ratio * 100).toFixed(1)}% is below ${(plan.minCoverage * 100).toFixed(0)}%`);
	if (c.planned.size < plan.minPool) problems.push(`uses ${c.planned.size} pool words, wants at least ${plan.minPool}`);
	if (c.planned.size > plan.maxPool) problems.push(`uses ${c.planned.size} pool words, wants at most ${plan.maxPool}`);
	return { ok: problems.length === 0, problems };
}
