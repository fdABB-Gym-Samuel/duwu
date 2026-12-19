import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { parseGeneratedText, type GeneratedText, type ModelRequest } from '../../generate/schema';
import { checkPlan, coverage, Knowledge } from '../text/coverage';
import type { Dictionary } from '../text/dictionary';
import { acceptWord, segment, type Token } from '../text/segment';
import { checkGenerated } from '../text/sections';
import { wordLevels } from '../learner/knowledge';
import { listWords } from '../lists';
import { DEFAULT_DIFFICULTY, makePlan, MAX_CHAPTERS, type Difficulty, type Plan, type Request } from '../plan/plan';
import type { Level } from '../text/coverage';
import { repairRequest, writeRequest, type Problems } from './prompt';
import { saveText, vocabulary } from '../texts/store';
import { struggles } from '../learner/struggles';

/**
 * Writing a text, as a conversation between the server and the reader's
 * browser: the server plans and checks, the browser asks the reader's own
 * model. start() returns the model request; each submit() either accepts the
 * text, returns a repair request, or gives up.
 */

export const MAX_ATTEMPTS = 3;
/** On giving up, keep the best attempt if its coverage is at most this far below the floor. */
export const NEAR_MISS = 0.01;

export interface Context {
	db: DatabaseSync;
	dict: Dictionary;
	hsk: Map<string, number>;
	now?: () => number;
}

interface Stored {
	plan: Plan;
	seriesId?: string;
	request: ModelRequest;
	language: string;
	best?: { output: GeneratedText; ratio: number; ok: boolean };
}

export type Outcome =
	| { status: 'accepted'; textId: string }
	| { status: 'repair'; request: ModelRequest; problems: Problems }
	| { status: 'failed'; reason: string };

export class GenerationError extends Error {}

function userDifficulty(db: DatabaseSync, userId: string): Difficulty {
	const row = db.prepare('SELECT settings_json FROM users WHERE id = ?').get(userId) as { settings_json: string } | undefined;
	const s = row ? JSON.parse(row.settings_json) : {};
	return typeof s.targetCoverage === 'number' ? { targetCoverage: s.targetCoverage } : DEFAULT_DIFFICULTY;
}

/** Senses that tell a writer nothing: "variant of 帮", "surname Bai", "see 以及". */
const EMPTY_SENSE = /^(old |archaic |Japanese )?variant of|^surname |^see |^used in |^abbr\. for|^\(archaic\)/i;

/**
 * A gloss worth showing the writer: the list's own, unless it says nothing,
 * then the first useful senses from the dictionary.
 */
export function usefulGloss(dict: Dictionary, word: string, gloss?: string): string | undefined {
	const good = (senses: string[]) => senses.map((s) => s.trim()).filter((s) => s && !EMPTY_SENSE.test(s));
	if (gloss && good(gloss.split(';')).length) return good(gloss.split(';')).slice(0, 3).join('; ');
	for (const e of dict.lookup(word)) {
		const g = good(e.senses);
		if (g.length) return g.slice(0, 3).join('; ');
	}
	return gloss;
}

function withGlosses(ctx: Context, plan: Plan): Plan {
	return { ...plan, pool: plan.pool.map((w) => ({ ...w, gloss: usefulGloss(ctx.dict, w.word, w.gloss) })) };
}

function hardWords(ctx: Context, userId: string): string[] {
	return struggles(ctx.db, userId, (ctx.now ?? Date.now)()).words.map((w) => w.word);
}

/** The plan a request would get, without starting anything (for the write form's preview). */
export function preview(ctx: Context, userId: string, req: Request): Plan {
	const list = listWords(ctx.db, userId, req.listId);
	if (!list) throw new GenerationError('That word list does not exist');
	const { levels, notInterested } = wordLevels(ctx.db, userId);
	const k = new Knowledge(levels);
	return withGlosses(ctx, makePlan(req, list, levels, notInterested, (c) => k.knowsChar(c), userDifficulty(ctx.db, userId), hardWords(ctx, userId)));
}

/** The reader's levels, with the new words of earlier chapters counted as seen. */
function levelsWith(levels: Map<string, Level>, recycled: string[] = []): Map<string, Level> {
	if (!recycled.length) return levels;
	const out = new Map(levels);
	for (const w of recycled) if ((out.get(w) ?? 'unknown') === 'unknown') out.set(w, 'seen');
	return out;
}

/** What the reader knows, as the checks for this plan see it. */
export function planKnowledge(ctx: Context, userId: string, plan: Plan): Knowledge {
	return new Knowledge(levelsWith(wordLevels(ctx.db, userId, (ctx.now ?? Date.now)()).levels, plan.recycled));
}

function begin(ctx: Context, userId: string, req: Request, language: string, chapter?: { seriesId: string; plan: Plan['chapter']; recycled: string[] }) {
	const list = listWords(ctx.db, userId, req.listId);
	if (!list) throw new GenerationError('That word list does not exist');
	const { levels: own, notInterested } = wordLevels(ctx.db, userId);
	const levels = levelsWith(own, chapter?.recycled);
	const k = new Knowledge(own);
	const plan: Plan = {
		...withGlosses(ctx, makePlan(req, list, levels, notInterested, (c) => k.knowsChar(c), userDifficulty(ctx.db, userId), hardWords(ctx, userId))),
		...(chapter ? { chapter: chapter.plan, recycled: chapter.recycled } : {})
	};
	if (plan.allowed.length < 50)
		throw new GenerationError('Connect Anki or mark some words you know first: there are too few known words to write with');
	const request = writeRequest(plan, language);
	const id = randomUUID();
	const stored: Stored = { plan, request, language, seriesId: chapter?.seriesId };
	ctx.db
		.prepare(
			`INSERT INTO generations (id, user_id, state, plan_json, attempts, created_at, series_id, chapter)
			 VALUES (?, ?, 'writing', ?, 0, ?, ?, ?)`
		)
		.run(id, userId, JSON.stringify({ ...stored, genre: req.genre }), (ctx.now ?? Date.now)(), chapter?.seriesId ?? null, chapter?.plan?.number ?? null);
	return { generationId: id, request, plan };
}

export function start(ctx: Context, userId: string, req: Request, language: string): { generationId: string; request: ModelRequest; plan: Plan } {
	const chapters = Math.max(1, Math.min(MAX_CHAPTERS, Math.floor(req.chapters ?? 1)));
	if (chapters === 1) return begin(ctx, userId, req, language);
	// A story in chapters: chapter 1 also plans the whole story.
	const seriesId = randomUUID();
	ctx.db
		.prepare('INSERT INTO series (id, user_id, chapters, request_json, language, created_at) VALUES (?, ?, ?, ?, ?, ?)')
		.run(seriesId, userId, chapters, JSON.stringify({ ...req, excluded: [], chapters }), language, (ctx.now ?? Date.now)());
	return begin(ctx, userId, req, language, { seriesId, plan: { number: 1, of: chapters, storyPlan: [], previous: [] }, recycled: [] });
}

/** The next chapter of one of the reader's stories, planned like the first, with the story so far. */
export function startChapter(ctx: Context, userId: string, seriesId: string): { generationId: string; request: ModelRequest; plan: Plan } {
	const s = ctx.db.prepare('SELECT chapters, request_json, story_plan_json, language FROM series WHERE id = ? AND user_id = ?').get(seriesId, userId) as
		| { chapters: number; request_json: string; story_plan_json: string; language: string }
		| undefined;
	if (!s) throw new GenerationError('No such story');
	const written = ctx.db.prepare('SELECT title, body, metrics_json FROM texts WHERE series_id = ? ORDER BY chapter').all(seriesId) as {
		title: string;
		body: string;
		metrics_json: string;
	}[];
	if (written.length === 0) throw new GenerationError('The first chapter isn’t written yet');
	const of = Number(s.chapters);
	if (written.length >= of) throw new GenerationError('This story is finished');
	const recycled = [...new Set(written.flatMap((w) => (JSON.parse(w.metrics_json).poolUsed as string[] | undefined) ?? []))];
	const req = JSON.parse(s.request_json) as Request;
	return begin(ctx, userId, req, s.language, {
		seriesId,
		plan: { number: written.length + 1, of, storyPlan: JSON.parse(s.story_plan_json), previous: written.map((w) => ({ title: w.title, body: w.body, outline: (JSON.parse(w.metrics_json).outline as string[] | undefined) ?? [] })) },
		recycled
	});
}

/** The reader's story a generation belongs to, for the write page. */
export function storyInfo(ctx: Context, userId: string, seriesId: string) {
	const s = ctx.db.prepare('SELECT chapters, request_json FROM series WHERE id = ? AND user_id = ?').get(seriesId, userId) as
		| { chapters: number; request_json: string }
		| undefined;
	if (!s) return null;
	const written = ctx.db.prepare('SELECT id, title, chapter FROM texts WHERE series_id = ? ORDER BY chapter').all(seriesId) as { id: string; title: string; chapter: number }[];
	const req = JSON.parse(s.request_json) as Request;
	return { id: seriesId, of: Number(s.chapters), genre: req.genre, length: req.length, chapters: written.map((w) => ({ id: w.id, title: w.title, chapter: Number(w.chapter) })) };
}

interface Evaluation {
	ok: boolean;
	ratio: number;
	problems: Problems;
	plain: string;
	tokens: Token[];
	sections: { start: number; end: number }[];
	translations: string[];
	poolUsed: string[];
}

function evaluate(ctx: Context, output: GeneratedText, plan: Plan, k: Knowledge): Evaluation {
	const checked = checkGenerated({ sections: output.sections, translations: output.translations });
	const storyPlanProblem = (() => {
		const c = plan.chapter;
		const n = output.story_plan.filter((l) => l.trim()).length;
		if (!c) return null;
		if (c.number === 1 && n !== c.of) return `story_plan must plan the whole story: one line for each of the ${c.of} chapters (it has ${n})`;
		if (c.number > 1 && n !== 0 && n !== c.of) return `story_plan must be empty, or the whole plan again with ${c.of} lines (it has ${n})`;
		return null;
	})();
	for (const w of output.declared_words) if (ctx.dict.has(w)) acceptWord(w);
	const seg = segment(checked.marked);
	const structure = [...checked.errors, ...seg.errors.map((e) => `names: ${e}`), ...(storyPlanProblem ? [storyPlanProblem] : [])];
	if (seg.plain !== checked.plain) structure.push('the sections and the marked text do not match');
	const c = coverage(seg.tokens, k, plan.pool.map((w) => w.word));
	const planCheck = checkPlan(c, plan);
	const sectionOf = (pos: number) => checked.sections.findIndex((s) => pos >= s.start && pos < s.end) + 1;
	const unknown = [...c.unplanned.keys()].map((word) => ({
		word,
		sections: [...new Set(seg.tokens.filter((t) => t.text === word && t.kind === 'word').map((t) => sectionOf(t.start)))]
	}));
	const lengthChars = [...checked.plain].length;
	const problems: Problems = {
		unknown: c.ratio < plan.minCoverage ? unknown : [],
		poolUsed: c.planned.size,
		poolWords: [...c.planned.keys()],
		minPool: plan.minPool,
		maxPool: plan.maxPool,
		coveragePercent: Math.round(c.ratio * 1000) / 10,
		minCoveragePercent: Math.round(plan.minCoverage * 100),
		structure,
		lengthChars,
		wantedChars: plan.lengthChars
	};
	const lengthOk = lengthChars >= plan.lengthChars * 0.6 && lengthChars <= plan.lengthChars * 1.5;
	return {
		ok: structure.length === 0 && planCheck.ok && lengthOk && output.title.trim() !== '',
		ratio: c.ratio,
		problems,
		plain: checked.plain,
		tokens: seg.tokens,
		sections: checked.sections,
		translations: checked.translations,
		poolUsed: [...c.planned.keys()]
	};
}

export function submit(ctx: Context, userId: string, generationId: string, model: string, raw: unknown): Outcome {
	const row = ctx.db
		.prepare('SELECT state, plan_json, attempts FROM generations WHERE id = ? AND user_id = ?')
		.get(generationId, userId) as { state: string; plan_json: string; attempts: number } | undefined;
	if (!row) throw new GenerationError('No such generation');
	if (row.state !== 'writing' && row.state !== 'repairing') throw new GenerationError('This generation is already finished');
	const stored = JSON.parse(row.plan_json) as Stored & { genre: string };
	const attempts = Number(row.attempts) + 1;
	const k = planKnowledge(ctx, userId, stored.plan);

	const parsed = parseGeneratedText(raw);
	let ev: Evaluation | null = null;
	let output: GeneratedText;
	if (typeof parsed === 'string') {
		output = { outline: [], story_plan: [], title: '', sections: [], translations: [], declared_words: [] };
	} else {
		output = parsed;
		ev = evaluate(ctx, output, stored.plan, k);
	}

	const update = (state: string, textId: string | null, extra: Partial<Stored>) =>
		ctx.db
			.prepare('UPDATE generations SET state = ?, text_id = ?, attempts = ?, model = ?, plan_json = ?, last_check_json = ? WHERE id = ?')
			.run(
				state,
				textId,
				attempts,
				model,
				JSON.stringify({ ...stored, ...extra }),
				JSON.stringify(ev ? { ok: ev.ok, problems: ev.problems } : { error: parsed }),
				generationId
			);

	const accept = (e: Evaluation, o: GeneratedText): Outcome => {
		// Two tabs writing the same chapter: the first one wins.
		if (stored.seriesId && ctx.db.prepare('SELECT 1 FROM texts WHERE series_id = ? AND chapter = ?').get(stored.seriesId, stored.plan.chapter?.number ?? 0)) {
			update('failed', null, {});
			return { status: 'failed', reason: 'This chapter has already been written.' };
		}
		const textId = saveText(
			ctx.db,
			{
				title: o.title.trim(),
				plain: e.plain,
				sections: e.sections,
				translations: e.translations,
				language: stored.language,
				tokens: e.tokens,
				model,
				genre: stored.genre,
				metrics: { poolUsed: e.poolUsed, attempts, outline: o.outline.slice(0, 20) },
				seriesId: stored.seriesId,
				chapter: stored.plan.chapter?.number
			},
			vocabulary(e.tokens, ctx.dict, ctx.hsk),
			(ctx.now ?? Date.now)()
		);
		update('accepted', textId, {});
		const plan = o.story_plan.map((l) => l.trim()).filter(Boolean);
		if (stored.seriesId && plan.length === stored.plan.chapter?.of)
			ctx.db.prepare('UPDATE series SET story_plan_json = ? WHERE id = ?').run(JSON.stringify(plan.map((l) => l.slice(0, 500))), stored.seriesId);
		return { status: 'accepted', textId };
	};

	if (ev?.ok) return accept(ev, output);

	const best = ev && ev.problems.structure.length === 0 && (!stored.best || ev.ratio > stored.best.ratio) ? { output, ratio: ev.ratio, ok: true } : stored.best;

	if (attempts >= MAX_ATTEMPTS) {
		if (best && best.ratio >= stored.plan.minCoverage - NEAR_MISS) {
			const e = evaluate(ctx, best.output, stored.plan, k);
			if (e.problems.structure.length === 0) return accept(e, best.output);
		}
		update('failed', null, { best });
		return { status: 'failed', reason: "The model couldn't keep to your words. Try again, or try another model." };
	}

	const problems: Problems = ev
		? ev.problems
		: {
				unknown: [],
				poolUsed: 0,
				minPool: stored.plan.minPool,
				maxPool: stored.plan.maxPool,
				coveragePercent: 0,
				minCoveragePercent: Math.round(stored.plan.minCoverage * 100),
				structure: [`The answer was not in the required format: ${parsed as string}`],
				lengthChars: stored.plan.lengthChars,
				wantedChars: stored.plan.lengthChars
			};
	update('repairing', null, { best });
	return { status: 'repair', request: repairRequest(stored.request, output, problems), problems };
}
