/**
 * A model evaluation harness: plays the browser's part of writing a text, so
 * any model (or an agent standing in for one) can be run against the real
 * planner and checker.
 *
 *   start [--focus] [--chapters N] <profile> <genre> <length> <target> [topic…]
 *                                                         plan a text (target: about how many new words); writes eval/out/<id>.request.md
 *   next <id>                                             the next chapter of the story generation <id> began
 *   submit <id> <model> <answer.json>                     check an answer: accepted, repair (with the fix list) or failed
 *   tool <id> <name> [json]                              run one of the writing tools (lib/generate/tools.ts)
 *   struggle <profile> <word>:<fails>…                   pretend the profile keeps failing these words in Anki
 *   report                                                every generation with its outcome, as Markdown
 *
 * Profiles: a2 knows HSK 3.0 levels 1–2 and learns level 3; b1 knows 1–4,
 * learns 5; b2 knows 1–6, learns 7–9.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { openDb } from '../../src/lib/server/db';
import { Dictionary } from '../../src/lib/server/text/dictionary';
import { initSegmenter } from '../../src/lib/server/text/segment';
import { hskLevelMap } from '../../src/lib/server/text/hsk';
import { listWords, seedBuiltinLists } from '../../src/lib/server/lists';
import { markKnown, saveSnapshot } from '../../src/lib/server/learner/knowledge';
import { runTool } from '../../src/lib/server/generate/tools';
import { WRITER_TOOLS } from '../../src/lib/generate/tools';
import { start, startChapter, submit, type Context } from '../../src/lib/server/generate/service';
import type { Length } from '../../src/lib/server/plan/plan';
import type { ModelRequest } from '../../src/lib/generate/schema';

const DIR = 'eval';
const OUT = `${DIR}/out`;

const PROFILES: Record<string, { known: string[]; learn: string }> = {
	a2: { known: ['hsk3-1', 'hsk3-2'], learn: 'hsk3-3' },
	b1: { known: ['hsk3-1', 'hsk3-2', 'hsk3-3', 'hsk3-4'], learn: 'hsk3-5' },
	b2: { known: ['hsk3-1', 'hsk3-2', 'hsk3-3', 'hsk3-4', 'hsk3-5', 'hsk3-6'], learn: 'hsk3-7' }
};

function context(): Context {
	mkdirSync(OUT, { recursive: true });
	const db = openDb(`${DIR}/eval.db`);
	const dict = Dictionary.load();
	initSegmenter(dict);
	seedBuiltinLists(db);
	for (const [id, p] of Object.entries(PROFILES)) {
		if (db.prepare('SELECT 1 FROM users WHERE id = ?').get(id)) continue;
		db.prepare('INSERT INTO users (id, name, created_at) VALUES (?, ?, 0)').run(id, id);
		for (const list of p.known) markKnown(db, id, listWords(db, id, list)!.map((w) => w.word), 0);
	}
	return { db, dict, hsk: hskLevelMap() };
}

function requestFile(id: string, r: ModelRequest): string {
	const path = `${OUT}/${id}.request.md`;
	const tools = WRITER_TOOLS.map((t) => `- ${t.name}: ${t.description}\n  input: ${JSON.stringify(t.input_schema)}`).join('\n');
	const parts = [`# System\n\n${r.system}`, ...r.messages.map((m) => `# ${m.role}\n\n${m.content}`), `# Answer format (JSON schema)\n\n${JSON.stringify(r.schema, null, 2)}`, `# Tools you have\n\n${tools}`];
	writeFileSync(path, parts.join('\n\n'));
	return path;
}

export async function main(argv: string[]) {
	const [cmd, ...a] = argv;
	const ctx = context();
	if (cmd === 'start') {
		const focus = a[0] === '--focus';
		if (focus) a.shift();
		let chapters = 1;
		if (a[0] === '--chapters') {
			a.shift();
			chapters = Number(a.shift());
		}
		const [profile, genre, length, target, ...topic] = a;
		const p = PROFILES[profile];
		if (!p) throw new Error(`profile is one of ${Object.keys(PROFILES).join(', ')}`);
		const r = start(ctx, profile, { genre, length: length as Length, listId: p.learn, target: Number(target), poolSize: 12, topic: topic.join(' ') || undefined, focus, chapters }, 'en');
		console.log(JSON.stringify({ id: r.generationId, request: requestFile(r.generationId, r.request), knownWords: r.plan.allowed.length, newWords: r.plan.pool.map((w) => w.word), use: `${r.plan.minPool}–${r.plan.maxPool}`, coverage: r.plan.minCoverage }));
	} else if (cmd === 'next') {
		const g = ctx.db.prepare('SELECT user_id, series_id FROM generations WHERE id = ?').get(a[0]) as { user_id: string; series_id: string | null } | undefined;
		if (!g?.series_id) throw new Error('Not a generation of a story in chapters');
		const r = startChapter(ctx, g.user_id, g.series_id);
		console.log(JSON.stringify({ id: r.generationId, request: requestFile(r.generationId, r.request), chapter: r.plan.chapter?.number, of: r.plan.chapter?.of, newWords: r.plan.pool.map((w) => w.word), recycled: r.plan.recycled }));
	} else if (cmd === 'submit') {
		const [id, model, file] = a;
		const user = (ctx.db.prepare('SELECT user_id FROM generations WHERE id = ?').get(id) as { user_id: string } | undefined)?.user_id;
		if (!user) throw new Error('No such generation');
		let raw: unknown;
		try {
			raw = JSON.parse(readFileSync(file, 'utf8'));
		} catch (e) {
			raw = String(e);
		}
		const o = submit(ctx, user, id, model, raw);
		if (o.status === 'repair') {
			const last = o.request.messages.at(-1)!.content;
			writeFileSync(`${OUT}/${id}.repair.md`, last);
			console.log(`REPAIR\n\n${last}`);
		} else if (o.status === 'accepted') console.log(`ACCEPTED (text ${o.textId})`);
		else console.log(`FAILED: ${o.reason}`);
	} else if (cmd === 'tool') {
		const [id, name, input] = a;
		const user = (ctx.db.prepare('SELECT user_id FROM generations WHERE id = ?').get(id) as { user_id: string } | undefined)?.user_id;
		if (!user) throw new Error('No such generation');
		console.log(JSON.stringify(runTool(ctx, user, id, name, input ? JSON.parse(input) : {}), null, 1));
	} else if (cmd === 'struggle') {
		const [profile, ...pairs] = a;
		const rows = pairs.map((p) => {
			const [word, n] = p.split(':');
			return { word, state: 'review' as const, interval: 5, lapses: Number(n), fails: Number(n) };
		});
		saveSnapshot(ctx.db, profile, 'eval-anki', rows);
		console.log(`${profile} now keeps failing ${rows.length} words`);
	} else if (cmd === 'report') {
		const rows = ctx.db
			.prepare(
				`SELECT g.id, g.user_id, g.state, g.attempts, g.model, g.plan_json, g.last_check_json, g.chapter, s.story_plan_json, t.title, t.body, t.metrics_json
				 FROM generations g LEFT JOIN texts t ON t.id = g.text_id LEFT JOIN series s ON s.id = g.series_id ORDER BY g.model, g.user_id, g.created_at`
			)
			.all() as Record<string, string | number | null>[];
		const out: string[] = [];
		for (const r of rows) {
			const plan = JSON.parse(String(r.plan_json));
			const check = r.last_check_json ? JSON.parse(String(r.last_check_json)) : null;
			out.push(`## ${r.model ?? '(no answer)'} · ${r.user_id} · ${plan.genre}${r.chapter ? ` · chapter ${r.chapter} of ${plan.plan.chapter?.of}` : ''} · ${r.state} after ${r.attempts}`);
			out.push(`New words offered: ${plan.plan.pool.map((w: { word: string }) => w.word).join('、')} (use ${plan.plan.minPool}–${plan.plan.maxPool})`);
			if (check?.problems) out.push(`Last check: coverage ${check.problems.coveragePercent}% (min ${check.problems.minCoveragePercent}%), new words used ${check.problems.poolUsed}, ${check.problems.lengthChars} chars, unknown: ${check.problems.unknown.map((u: { word: string }) => u.word).join('、') || '-'}${check.problems.structure.length ? `, structure: ${check.problems.structure.join('; ')}` : ''}`);
			if (r.metrics_json) {
				const m = JSON.parse(String(r.metrics_json));
				out.push(`Used: ${m.poolUsed?.join('、')}`);
				if (m.outline?.length) out.push(`Outline: ${m.outline.join(' / ')}`);
			}
			if (r.chapter === 1 && r.story_plan_json) out.push(`Story plan: ${JSON.parse(String(r.story_plan_json)).map((p: string, i: number) => `${i + 1}. ${p}`).join(' ')}`);
			if (r.title) out.push(`\n### ${r.title}\n\n${r.body}`);
			out.push('');
		}
		writeFileSync(`${DIR}/report.md`, out.join('\n'));
		console.log(`${DIR}/report.md (${rows.length} generations)`);
	} else throw new Error('commands: start, next, submit, tool, struggle, report');
}
