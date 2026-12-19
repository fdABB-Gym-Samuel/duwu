import { coverage, Knowledge } from '../text/coverage';
import { wordLevels } from '../learner/knowledge';
import { struggles } from '../learner/struggles';
import { segment } from '../text/segment';
import { numberedToMarks } from '../text/pinyin';
import type { Plan } from '../plan/plan';
import { GenerationError, type Context } from './service';

/**
 * Answers the writing model's tool calls (see lib/generate/tools.ts) from
 * the learner's own words, for one generation in progress.
 */

const HAN = /^\p{Script=Han}+$/u;

/** Tells the model which way to move the length, if at all. */
function lengthNote(n: number, wanted: number): string {
	if (n < wanted * 0.85) return `too short: add about ${wanted - n} characters (a scene, dialogue or detail)`;
	if (n > wanted * 1.3) return `too long: cut about ${n - wanted} characters`;
	return 'ok';
}

function entry(ctx: Context, word: string) {
	const e = ctx.dict.lookup(word)[0];
	return e ? { pinyin: numberedToMarks(e.pinyin), meaning: e.senses.slice(0, 3).join('; ') } : {};
}

export function runTool(ctx: Context, userId: string, generationId: string, name: string, input: unknown): unknown {
	const row = ctx.db.prepare('SELECT state, plan_json FROM generations WHERE id = ? AND user_id = ?').get(generationId, userId) as
		| { state: string; plan_json: string }
		| undefined;
	if (!row) throw new GenerationError('No such generation');
	if (row.state !== 'writing' && row.state !== 'repairing') throw new GenerationError('This generation is already finished');
	const plan = (JSON.parse(row.plan_json) as { plan: Plan }).plan;
	const now = (ctx.now ?? Date.now)();
	const args = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
	const knowledge = () => new Knowledge(wordLevels(ctx.db, userId, now).levels);
	const pool = new Set(plan.pool.map((w) => w.word));

	switch (name) {
		case 'struggling_words': {
			const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 20)));
			const s = struggles(ctx.db, userId, now, limit);
			const known = (l: string) => l !== 'unknown';
			return {
				words: s.words.map((w) => ({
					word: w.word,
					...entry(ctx, w.word),
					failed_in_anki_last_30_days: w.fails,
					looked_up_last_30_days: w.lookups,
					// Words they never learnt can't go in freely; they would count against coverage.
					in_learners_list: known(w.level)
				})),
				characters: s.characters.slice(0, 15).map((c) => ({ character: c.char, ...entry(ctx, c.char), in_words: c.words }))
			};
		}
		case 'check_text': {
			const text = (Array.isArray(args.sections) ? args.sections.map(String).join('') : String(args.text ?? '')).slice(0, 5000);
			if (!text.trim()) return { error: 'Pass the text (or its sections) to check.' };
			const seg = segment(text);
			const c = coverage(seg.tokens, knowledge(), pool);
			const sorted = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1]).map(([word, count]) => ({ word, count }));
			const ok = c.ratio >= plan.minCoverage && c.planned.size >= plan.minPool && c.planned.size <= plan.maxPool;
			return {
				coverage_percent: Math.round(c.ratio * 1000) / 10,
				minimum_percent: Math.round(plan.minCoverage * 100),
				aim_percent: Math.round(plan.targetCoverage * 100),
				not_in_learners_list: sorted(c.unplanned),
				new_words_used: sorted(c.planned),
				new_words_wanted: `${plan.minPool}–${plan.maxPool}`,
				new_words_not_used_yet: plan.pool.map((w) => w.word).filter((w) => !c.planned.has(w)),
				// Every character counts towards length, punctuation and line breaks included.
				length_chars: [...seg.plain].length,
				wanted_length_chars: plan.lengthChars,
				length_note: lengthNote([...seg.plain].length, plan.lengthChars),
				name_errors: seg.errors,
				passes_word_checks: ok && seg.errors.length === 0
			};
		}
		case 'known_words_with': {
			const ch = [...String(args.character ?? '')][0] ?? '';
			if (!HAN.test(ch)) return { error: 'Pass one Chinese character.' };
			const k = knowledge();
			const words = plan.allowed
				.filter((w) => w.includes(ch))
				.map((w) => ({ w, rank: (ctx.hsk.get(w) ?? 10) * 10 + w.length }))
				.sort((a, b) => a.rank - b.rank)
				.slice(0, 40)
				.map(({ w }) => ({ word: w, level: k.level(w), ...entry(ctx, w) }));
			return { character: ch, ...entry(ctx, ch), words };
		}
		case 'lookup_word': {
			const word = String(args.word ?? '').slice(0, 20);
			if (!HAN.test(word)) return { error: 'Pass a Chinese word.' };
			const level = knowledge().readingLevel(word);
			return { word, learner_knows: level, is_new_word: pool.has(word), ...entry(ctx, word) };
		}
	}
	return { error: `No tool named ${name}` };
}
