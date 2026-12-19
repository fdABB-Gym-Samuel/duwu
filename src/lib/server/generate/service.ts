import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { parseGeneratedText, type GeneratedText, type ModelRequest } from '../../generate/schema';
import { checkPlan, coverage, Knowledge } from '../text/coverage';
import type { Dictionary } from '../text/dictionary';
import { acceptWord, segment, type Token } from '../text/segment';
import { checkGenerated } from '../text/sections';
import { wordLevels } from '../learner/knowledge';
import { listWords } from '../lists';
import { DEFAULT_DIFFICULTY, makePlan, type Difficulty, type Plan, type Request } from '../plan/plan';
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

function hardWords(ctx: Context, userId: string): string[] {
	return struggles(ctx.db, userId, (ctx.now ?? Date.now)()).words.map((w) => w.word);
}

/** The plan a request would get, without starting anything (for the write form's preview). */
export function preview(ctx: Context, userId: string, req: Request): Plan {
	const list = listWords(ctx.db, userId, req.listId);
	if (!list) throw new GenerationError('That word list does not exist');
	const { levels, notInterested } = wordLevels(ctx.db, userId);
	const k = new Knowledge(levels);
	return makePlan(req, list, levels, notInterested, (c) => k.knowsChar(c), userDifficulty(ctx.db, userId), hardWords(ctx, userId));
}

export function start(ctx: Context, userId: string, req: Request, language: string): { generationId: string; request: ModelRequest; plan: Plan } {
	const list = listWords(ctx.db, userId, req.listId);
	if (!list) throw new GenerationError('That word list does not exist');
	const { levels, notInterested } = wordLevels(ctx.db, userId);
	const k = new Knowledge(levels);
	const plan = makePlan(req, list, levels, notInterested, (c) => k.knowsChar(c), userDifficulty(ctx.db, userId), hardWords(ctx, userId));
	if (plan.allowed.length < 50)
		throw new GenerationError('Connect Anki or mark some words you know first: there are too few known words to write with');
	const request = writeRequest(plan, language);
	const id = randomUUID();
	const stored: Stored = { plan, request, language };
	ctx.db
		.prepare(
			`INSERT INTO generations (id, user_id, state, plan_json, attempts, created_at)
			 VALUES (?, ?, 'writing', ?, 0, ?)`
		)
		.run(id, userId, JSON.stringify({ ...stored, genre: req.genre }), (ctx.now ?? Date.now)());
	return { generationId: id, request, plan };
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
	for (const w of output.declared_words) if (ctx.dict.has(w)) acceptWord(w);
	const seg = segment(checked.marked);
	const structure = [...checked.errors, ...seg.errors.map((e) => `names: ${e}`)];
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
	const k = new Knowledge(wordLevels(ctx.db, userId).levels);

	const parsed = parseGeneratedText(raw);
	let ev: Evaluation | null = null;
	let output: GeneratedText;
	if (typeof parsed === 'string') {
		output = { title: '', sections: [], translations: [], declared_words: [] };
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
				metrics: { poolUsed: e.poolUsed, attempts }
			},
			vocabulary(e.tokens, ctx.dict, ctx.hsk),
			(ctx.now ?? Date.now)()
		);
		update('accepted', textId, {});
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
