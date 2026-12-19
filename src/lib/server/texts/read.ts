import type { DatabaseSync } from 'node:sqlite';
import { Knowledge, type Level } from '../text/coverage';
import { wordLevels } from '../learner/knowledge';
import { adjustDifficulty, DEFAULT_DIFFICULTY } from '../plan/plan';
import type { GrammarNote } from '../../generate/schema';

/** A text as the reader sees it, with their own levels on every word. */

export interface ReaderToken {
	text: string;
	kind: string;
	start: number;
	end: number;
	/** The reader's level, for words. */
	level?: Level;
}

export interface ReaderText {
	id: string;
	title: string;
	body: string;
	language: string;
	createdDay: string;
	status: string;
	mine: boolean;
	sections: { start: number; end: number; translation: string }[];
	tokens: ReaderToken[];
	vocab: { word: string; pinyin: string | null; gloss: string | null; hsk: number | null; count: number; level: Level }[];
	grammar: GrammarNote[] | null;
	tags: { kind: string; value: string; level: string | null }[];
	reading: { position: number; saved: boolean; rating: string | null; finished: boolean } | null;
	/** Checked by the host's review or the admin (false: private, or on the unreviewed shelf). */
	reviewed: boolean;
	/** The author asked for a review that hasn't happened yet. */
	reviewRequested: boolean;
	/** This reader may write the grammar notes with their own model. */
	canWriteGrammar: boolean;
	/** Where it stands in a story in chapters. */
	story: StoryPlace | null;
}

export interface StoryPlace {
	chapter: number;
	/** How many chapters the story is planned to have. */
	of: number;
	/** The chapters before and after, where this reader can read them. */
	prev: string | null;
	next: string | null;
	/** The author's own story, for writing the next chapter. */
	seriesId: string | null;
	/** The author can write the next chapter from here. */
	canContinue: boolean;
}

function storyPlace(db: DatabaseSync, userId: string, textId: string, mine: boolean): StoryPlace | null {
	const t = db.prepare('SELECT series_id, chapter FROM texts WHERE id = ?').get(textId) as { series_id: string | null; chapter: number | null };
	if (!t.series_id || t.chapter === null) return null;
	const chapter = Number(t.chapter);
	const series = db.prepare('SELECT chapters FROM series WHERE id = ?').get(t.series_id) as { chapters: number } | undefined;
	const of = series ? Number(series.chapters) : chapter;
	const near = (n: number) =>
		(
			db
				.prepare(
					`SELECT t.id FROM texts t WHERE t.series_id = ? AND t.chapter = ?
					 AND (t.status = 'public' OR EXISTS (SELECT 1 FROM generations g WHERE g.text_id = t.id AND g.user_id = ?))`
				)
				.get(t.series_id, n, userId) as { id: string } | undefined
		)?.id ?? null;
	const last = Number((db.prepare('SELECT MAX(chapter) AS n FROM texts WHERE series_id = ?').get(t.series_id) as { n: number }).n);
	return {
		chapter,
		of,
		prev: near(chapter - 1),
		next: near(chapter + 1),
		seriesId: mine ? t.series_id : null,
		canContinue: mine && chapter === last && chapter < of
	};
}

export class TextError extends Error {
	constructor(
		message: string,
		readonly status = 404
	) {
		super(message);
	}
}

export function isGenerator(db: DatabaseSync, userId: string, textId: string): boolean {
	return !!db.prepare('SELECT 1 FROM generations WHERE user_id = ? AND text_id = ?').get(userId, textId);
}

/** Public texts are readable by everyone signed in; others only by whoever generated them. */
export function canRead(db: DatabaseSync, userId: string, textId: string): { status: string; mine: boolean } {
	const t = db.prepare('SELECT status FROM texts WHERE id = ?').get(textId) as { status: string } | undefined;
	if (!t) throw new TextError('No such text');
	const mine = isGenerator(db, userId, textId);
	if (t.status !== 'public' && !mine) throw new TextError('No such text');
	return { status: t.status, mine };
}

export function readText(db: DatabaseSync, userId: string, textId: string, now = Date.now()): ReaderText {
	const { status, mine } = canRead(db, userId, textId);
	const t = db.prepare('SELECT id, title, body, language, created_day, reviewed, review_requested_at FROM texts WHERE id = ?').get(textId) as {
		reviewed: number;
		review_requested_at: number | null;
		id: string;
		title: string;
		body: string;
		language: string;
		created_day: string;
	};
	const k = new Knowledge(wordLevels(db, userId, now).levels);
	const level = (w: string): Level => k.readingLevel(w);
	const sections = db
		.prepare(
			`SELECT s.start, s.end, COALESCE(tr.translation, '') AS translation FROM text_sections s
			 LEFT JOIN section_translations tr ON tr.text_id = s.text_id AND tr.position = s.position AND tr.language = ?
			 WHERE s.text_id = ? ORDER BY s.position`
		)
		.all(t.language, textId) as { start: number; end: number; translation: string }[];
	const tokens = (db.prepare('SELECT start, end, word, kind FROM text_tokens WHERE text_id = ? ORDER BY position').all(textId) as {
		start: number;
		end: number;
		word: string;
		kind: string;
	}[]).map((k) => ({ text: k.word, kind: k.kind, start: Number(k.start), end: Number(k.end), ...(k.kind === 'word' ? { level: level(k.word) } : {}) }));
	const vocab = (db.prepare('SELECT word, pinyin, gloss, hsk, count FROM text_vocab WHERE text_id = ?').all(textId) as {
		word: string;
		pinyin: string | null;
		gloss: string | null;
		hsk: number | null;
		count: number;
	}[]).map((v) => ({ ...v, count: Number(v.count), hsk: v.hsk === null ? null : Number(v.hsk), level: level(v.word) }));
	const g = db.prepare('SELECT notes_json FROM grammar_notes WHERE text_id = ? AND language = ?').get(textId, t.language) as { notes_json: string } | undefined;
	const tags = db.prepare('SELECT kind, value, level FROM text_tags WHERE text_id = ? ORDER BY kind, value').all(textId) as ReaderText['tags'];
	const r = db.prepare('SELECT position, saved, rating, finished_at FROM readings WHERE user_id = ? AND text_id = ?').get(userId, textId) as
		| { position: number; saved: number; rating: string | null; finished_at: number | null }
		| undefined;
	return {
		id: t.id,
		title: t.title,
		body: t.body,
		language: t.language,
		createdDay: t.created_day,
		status,
		mine,
		sections: sections.map((s) => ({ ...s, start: Number(s.start), end: Number(s.end) })),
		tokens,
		vocab,
		grammar: g ? JSON.parse(g.notes_json) : null,
		tags,
		reading: r ? { position: Number(r.position), saved: Number(r.saved) === 1, rating: r.rating, finished: r.finished_at !== null } : null,
		reviewed: Number(t.reviewed) === 1,
		reviewRequested: t.review_requested_at !== null && Number(t.reviewed) !== 1,
		canWriteGrammar: !g && mayWriteGrammar(status, Number(t.reviewed) === 1, mine),
		story: storyPlace(db, userId, textId, mine)
	};
}

function ensureReading(db: DatabaseSync, userId: string, textId: string, now: number) {
	db.prepare('INSERT INTO readings (user_id, text_id, started_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(userId, textId, now);
}

/** "Where you stopped" and reading counters (counters only grow). */
export function saveProgress(
	db: DatabaseSync,
	userId: string,
	textId: string,
	p: { position?: number; seconds?: number; lookups?: number; translations?: number },
	now = Date.now()
): void {
	canRead(db, userId, textId);
	ensureReading(db, userId, textId, now);
	const n = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v) || 0)));
	db.prepare(
		`UPDATE readings SET position = ?, seconds = MAX(seconds, ?), lookups = MAX(lookups, ?), translations = MAX(translations, ?)
		 WHERE user_id = ? AND text_id = ?`
	).run(n(p.position, 1e6), n(p.seconds, 1e6), n(p.lookups, 1e5), n(p.translations, 1e5), userId, textId);
}

export function setSaved(db: DatabaseSync, userId: string, textId: string, saved: boolean, now = Date.now()): void {
	canRead(db, userId, textId);
	ensureReading(db, userId, textId, now);
	db.prepare('UPDATE readings SET saved = ? WHERE user_id = ? AND text_id = ?').run(saved ? 1 : 0, userId, textId);
}

/** Finishing a text: the rating moves the reader's difficulty a little. */
export function finish(db: DatabaseSync, userId: string, textId: string, rating: 'easy' | 'right' | 'hard', now = Date.now()): { targetCoverage: number } {
	if (!['easy', 'right', 'hard'].includes(rating)) throw new TextError('Invalid rating', 400);
	canRead(db, userId, textId);
	ensureReading(db, userId, textId, now);
	const r = db.prepare('SELECT lookups, finished_at FROM readings WHERE user_id = ? AND text_id = ?').get(userId, textId) as { lookups: number; finished_at: number | null };
	const t = db.prepare('SELECT length FROM texts WHERE id = ?').get(textId) as { length: number };
	db.prepare('UPDATE readings SET rating = ?, finished_at = COALESCE(finished_at, ?) WHERE user_id = ? AND text_id = ?').run(rating, now, userId, textId);
	const u = db.prepare('SELECT settings_json FROM users WHERE id = ?').get(userId) as { settings_json: string };
	const settings = JSON.parse(u.settings_json);
	const current = typeof settings.targetCoverage === 'number' ? { targetCoverage: settings.targetCoverage } : DEFAULT_DIFFICULTY;
	// Only the first finish of a text moves difficulty.
	if (r.finished_at !== null) return current;
	const next = adjustDifficulty(current, rating, (Number(r.lookups) * 100) / Math.max(1, Number(t.length)));
	db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify({ ...settings, targetCoverage: next.targetCoverage }), userId);
	return next;
}

/**
 * Who writes a text's grammar notes with their own model: the author of a
 * private text, and any reader of an unreviewed one. Reviewed texts get the
 * host's notes.
 */
function mayWriteGrammar(status: string, reviewed: boolean, mine: boolean): boolean {
	if (status === 'public') return !reviewed;
	return mine && status === 'private';
}

/** Grammar notes: written once per text and language, then shared. */
export function saveGrammar(db: DatabaseSync, userId: string, textId: string, notes: unknown, model: string): GrammarNote[] {
	const { mine, status } = canRead(db, userId, textId);
	const t = db.prepare('SELECT language FROM texts WHERE id = ?').get(textId) as { language: string };
	if (db.prepare('SELECT 1 FROM grammar_notes WHERE text_id = ? AND language = ?').get(textId, t.language))
		throw new TextError('This text already has grammar notes', 409);
	const reviewed = Number((db.prepare('SELECT reviewed FROM texts WHERE id = ?').get(textId) as { reviewed: number }).reviewed) === 1;
	if (!mayWriteGrammar(status, reviewed, mine)) throw new TextError('Grammar notes for reviewed texts are written by the host', 403);
	const list = (notes as { notes?: unknown })?.notes;
	if (!Array.isArray(list) || list.length > 12) throw new TextError('Invalid grammar notes', 400);
	const clean: GrammarNote[] = [];
	for (const n of list as GrammarNote[]) {
		if (![n?.pattern, n?.meaning, n?.example, n?.explanation].every((s) => typeof s === 'string' && s.length <= 1000)) throw new TextError('Invalid grammar notes', 400);
		clean.push({ pattern: n.pattern, meaning: n.meaning, example: n.example, explanation: n.explanation });
	}
	db.prepare('INSERT INTO grammar_notes (text_id, language, notes_json, model) VALUES (?, ?, ?, ?)').run(textId, t.language, JSON.stringify(clean), model.slice(0, 100));
	return clean;
}

/** The reader's own texts and saved ones, newest first. */
export function shelf(db: DatabaseSync, userId: string) {
	return db
		.prepare(
			`SELECT t.id, t.title, t.length, t.status, t.created_day,
			   (SELECT value FROM text_tags g WHERE g.text_id = t.id AND g.kind = 'genre') AS genre,
			   EXISTS (SELECT 1 FROM generations x WHERE x.text_id = t.id AND x.user_id = ?) AS mine,
			   r.position, r.saved, r.finished_at, COALESCE(r.started_at, x2.created_at) AS at
			 FROM texts t
			 LEFT JOIN readings r ON r.text_id = t.id AND r.user_id = ?
			 LEFT JOIN generations x2 ON x2.text_id = t.id AND x2.user_id = ?
			 WHERE (x2.user_id IS NOT NULL OR r.user_id IS NOT NULL) AND t.status != 'removed'
			 ORDER BY at DESC LIMIT 500`
		)
		.all(userId, userId, userId)
		.map((r) => {
			const o = r as Record<string, unknown>;
			return {
				id: o.id as string,
				title: o.title as string,
				length: Number(o.length),
				status: o.status as string,
				genre: (o.genre as string | null) ?? null,
				mine: Number(o.mine) === 1,
				position: o.position === null ? null : Number(o.position),
				saved: Number(o.saved) === 1,
				finished: o.finished_at !== null && o.finished_at !== undefined
			};
		});
}
