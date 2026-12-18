import type { DatabaseSync } from 'node:sqlite';
import { GENRES, FLAGS, type FlagLevel } from '../../generate/genres';
import { GRAMMAR_SCHEMA, REVIEW_SCHEMA, type GrammarNote, type ModelRequest, type ReviewResult } from '../../generate/schema';
import type { Caller } from '../../generate/providers';
import { wordLevels } from '../learner/knowledge';
import { Knowledge } from '../text/coverage';
import { languageName } from '../generate/prompt';
import { isGenerator, TextError } from './read';

/**
 * The shared library. A reader shares a text they generated; free checks run,
 * then the host's review (a model the host pays for) scores and tags it. Good
 * texts become public with no author; others are rejected. Without a review
 * model configured, the admin approves by hand.
 */

export const MIN_LENGTH = 80;
export const REPORTS_TO_RECHECK = 3;

export function shareText(db: DatabaseSync, userId: string, textId: string): void {
	if (!isGenerator(db, userId, textId)) throw new TextError('No such text');
	const t = db.prepare('SELECT status, length FROM texts WHERE id = ?').get(textId) as { status: string; length: number };
	if (t.status !== 'private') throw new TextError(t.status === 'rejected' ? 'This text was not accepted into the library' : 'This text is already shared', 409);
	if (Number(t.length) < MIN_LENGTH) throw new TextError('This text is too short for the library', 400);
	db.prepare("UPDATE texts SET status = 'reviewing' WHERE id = ?").run(textId);
}

export const REVIEW_SYSTEM = `You are a native Chinese editor checking short texts written for learners of Mandarin before they go into a shared library.

Judge the Chinese as a native reader would: is it natural (would a native writer phrase it this way), grammatical, and coherent as a piece? Simple vocabulary is intended and is not a fault. Score each from 1 (poor) to 5 (excellent). List concrete errors (wrong word, unnatural phrasing, broken grammar), quoting the Chinese; an empty list if there are none.

Then tag it: the genre (one of: ${GENRES.join(', ')}), up to three short topics in English (e.g. "food", "school", "travel"), and content flags. For each flag say none, mild or strong: sexual content, violence, strong language, drugs and alcohol, self-harm, disturbing themes. Mild means present but brief and not graphic; strong means graphic, explicit or central.`;

export function reviewRequest(title: string, body: string): ModelRequest {
	return {
		system: REVIEW_SYSTEM,
		messages: [{ role: 'user', content: `Title: ${title}\n\n${body}` }],
		schema: REVIEW_SCHEMA,
		schemaName: 'review',
		maxTokens: 4000
	};
}

export const GRAMMAR_SYSTEM = `You explain the grammar of a short Chinese text to a learner. Pick the patterns in this text a learner would most benefit from understanding (at most eight): constructions, particles, complements, set structures; not single vocabulary items. For each give the pattern (e.g. "越来越 + adj."), its meaning, the sentence from the text where it occurs (quoted exactly), and a short explanation of how it works there.`;

export function grammarRequest(body: string, language: string): ModelRequest {
	return {
		system: `${GRAMMAR_SYSTEM} Write the meaning and explanation in ${languageName(language)}.`,
		messages: [{ role: 'user', content: body }],
		schema: GRAMMAR_SCHEMA,
		schemaName: 'grammar',
		maxTokens: 6000
	};
}

/** Does a review let a text in? */
export function passes(r: ReviewResult): boolean {
	const scores = [r.natural, r.grammatical, r.coherent];
	return scores.every((s) => s >= 3) && scores.reduce((a, b) => a + b, 0) / 3 >= 3.5 && r.errors.length <= 3;
}

function validReview(o: unknown): ReviewResult {
	const r = o as ReviewResult;
	const score = (n: unknown) => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 5;
	if (!r || !score(r.natural) || !score(r.grammatical) || !score(r.coherent) || !Array.isArray(r.errors) || !Array.isArray(r.topics) || typeof r.flags !== 'object')
		throw new Error('The review was not in the expected format');
	for (const f of FLAGS) if (!['none', 'mild', 'strong'].includes(r.flags[f])) throw new Error('The review was not in the expected format');
	return r;
}

export function setTags(db: DatabaseSync, textId: string, genre: string | null, topics: string[], flags: Partial<Record<string, FlagLevel>>): void {
	db.prepare('DELETE FROM text_tags WHERE text_id = ?').run(textId);
	const add = db.prepare('INSERT OR IGNORE INTO text_tags (text_id, kind, value, level) VALUES (?, ?, ?, ?)');
	if (genre && (GENRES as readonly string[]).includes(genre)) add.run(textId, 'genre', genre, null);
	for (const t of topics.slice(0, 3)) {
		const v = t.trim().toLowerCase().slice(0, 30);
		if (v) add.run(textId, 'topic', v, null);
	}
	for (const f of FLAGS) if (flags[f] && flags[f] !== 'none') add.run(textId, 'flag', f, flags[f]);
}

function storeGrammar(db: DatabaseSync, textId: string, language: string, notes: GrammarNote[], model: string) {
	db.prepare(
		`INSERT INTO grammar_notes (text_id, language, notes_json, model) VALUES (?, ?, ?, ?)
		 ON CONFLICT (text_id, language) DO UPDATE SET notes_json = excluded.notes_json, model = excluded.model`
	).run(textId, language, JSON.stringify(notes.slice(0, 8)), model);
}

/** Runs the host's review of one text waiting for it. */
export async function reviewText(db: DatabaseSync, call: Caller, textId: string): Promise<'public' | 'rejected'> {
	const t = db.prepare("SELECT title, body, language FROM texts WHERE id = ? AND status = 'reviewing'").get(textId) as
		| { title: string; body: string; language: string }
		| undefined;
	if (!t) throw new TextError('Not waiting for review');
	const answer = await call(reviewRequest(t.title, t.body));
	const r = validReview(answer.output);
	const ok = passes(r);
	db.prepare('UPDATE texts SET status = ?, review_json = ? WHERE id = ?').run(ok ? 'public' : 'rejected', JSON.stringify({ ...r, model: answer.model }), textId);
	if (!ok) return 'rejected';
	setTags(db, textId, r.genre, r.topics, r.flags);
	try {
		const g = await call(grammarRequest(t.body, t.language));
		const notes = (g.output as { notes?: GrammarNote[] })?.notes;
		if (Array.isArray(notes)) storeGrammar(db, textId, t.language, notes, g.model);
	} catch {
		// Grammar notes are optional; the text is in.
	}
	return 'public';
}

/** Reviews everything waiting, one at a time. */
export async function reviewPending(db: DatabaseSync, call: Caller, log: (m: string) => void = console.error): Promise<number> {
	const ids = db.prepare("SELECT id FROM texts WHERE status = 'reviewing' AND review_json IS NULL ORDER BY rowid").all() as { id: string }[];
	let n = 0;
	for (const { id } of ids) {
		try {
			await reviewText(db, call, id);
			n++;
		} catch (e) {
			log(`review of ${id} failed: ${(e as Error).message}`);
		}
	}
	return n;
}

/** The admin's decision, when there is no review model or a text was reported. */
export function adminDecide(
	db: DatabaseSync,
	textId: string,
	decision: 'public' | 'rejected' | 'removed',
	tags?: { genre?: string; topics?: string[]; flags?: Partial<Record<string, FlagLevel>> }
): void {
	const n = db.prepare('UPDATE texts SET status = ? WHERE id = ?').run(decision, textId).changes;
	if (!Number(n)) throw new TextError('No such text');
	if (tags) setTags(db, textId, tags.genre ?? null, tags.topics ?? [], tags.flags ?? {});
	if (decision === 'public') db.prepare('DELETE FROM reports WHERE text_id = ?').run(textId);
}

export function waitingForAdmin(db: DatabaseSync) {
	return db
		.prepare(
			`SELECT t.id, t.title, t.body, t.status, t.review_json, (SELECT COUNT(*) FROM reports r WHERE r.text_id = t.id) AS reports
			 FROM texts t WHERE t.status = 'reviewing' ORDER BY t.rowid LIMIT 100`
		)
		.all() as { id: string; title: string; body: string; status: string; review_json: string | null; reports: number }[];
}

export function reportText(db: DatabaseSync, userId: string, textId: string, reason: string, now = Date.now()): void {
	const t = db.prepare('SELECT status FROM texts WHERE id = ?').get(textId) as { status: string } | undefined;
	if (!t || t.status !== 'public') throw new TextError('No such text');
	db.prepare('INSERT OR REPLACE INTO reports (text_id, user_id, reason, at) VALUES (?, ?, ?, ?)').run(textId, userId, reason.slice(0, 500), now);
	const n = Number((db.prepare('SELECT COUNT(*) AS n FROM reports WHERE text_id = ?').get(textId) as { n: number }).n);
	// Enough reports take it out of the library until the admin looks again.
	if (n >= REPORTS_TO_RECHECK) db.prepare("UPDATE texts SET status = 'reviewing' WHERE id = ?").run(textId);
}

export interface LibraryFilter {
	genre?: string;
	topic?: string;
	/** Flags the reader allows at "strong" (others hide strong texts). */
	allowStrong?: string[];
	/** Hide texts with any of these flags at all. */
	hide?: string[];
	sort?: 'suggested' | 'new' | 'liked';
	limit?: number;
}

export interface LibraryEntry {
	id: string;
	title: string;
	length: number;
	createdDay: string;
	genre: string | null;
	topics: string[];
	flags: { flag: string; level: string }[];
	/** Share of the words the reader knows or has seen. */
	coverage: number;
	/** Words in it the reader doesn't know. */
	newWords: number;
	liked: number;
	readers: number;
	read: boolean;
}

const SUGGEST_LOW = 0.9;
const SUGGEST_IDEAL = 0.965;

/** The library for one reader, with their own coverage of every text. */
export function library(db: DatabaseSync, userId: string, f: LibraryFilter = {}, now = Date.now()): LibraryEntry[] {
	const texts = db
		.prepare(
			`SELECT t.id, t.title, t.length, t.created_day,
			   (SELECT COUNT(*) FROM readings r WHERE r.text_id = t.id AND r.finished_at IS NOT NULL) AS readers,
			   (SELECT COUNT(*) FROM readings r WHERE r.text_id = t.id AND r.rating = 'right') AS liked,
			   EXISTS (SELECT 1 FROM readings r WHERE r.text_id = t.id AND r.user_id = ? AND r.finished_at IS NOT NULL) AS read
			 FROM texts t WHERE t.status = 'public' ORDER BY t.rowid DESC LIMIT 2000`
		)
		.all(userId) as { id: string; title: string; length: number; created_day: string; readers: number; liked: number; read: number }[];
	if (texts.length === 0) return [];
	const tags = new Map<string, { kind: string; value: string; level: string | null }[]>();
	for (const t of db.prepare("SELECT text_id, kind, value, level FROM text_tags WHERE text_id IN (SELECT id FROM texts WHERE status = 'public')").all() as {
		text_id: string;
		kind: string;
		value: string;
		level: string | null;
	}[]) {
		if (!tags.has(t.text_id)) tags.set(t.text_id, []);
		tags.get(t.text_id)!.push(t);
	}
	const vocab = new Map<string, { word: string; count: number }[]>();
	for (const v of db.prepare("SELECT text_id, word, count FROM text_vocab WHERE text_id IN (SELECT id FROM texts WHERE status = 'public')").all() as {
		text_id: string;
		word: string;
		count: number;
	}[]) {
		if (!vocab.has(v.text_id)) vocab.set(v.text_id, []);
		vocab.get(v.text_id)!.push({ word: v.word, count: Number(v.count) });
	}
	const k = new Knowledge(wordLevels(db, userId, now).levels);
	const allow = new Set(f.allowStrong ?? []);
	const hide = new Set(f.hide ?? []);
	const out: LibraryEntry[] = [];
	for (const t of texts) {
		const tg = tags.get(t.id) ?? [];
		const flags = tg.filter((x) => x.kind === 'flag').map((x) => ({ flag: x.value, level: x.level ?? 'mild' }));
		if (flags.some((x) => hide.has(x.flag) || (x.level === 'strong' && !allow.has(x.flag)))) continue;
		const genre = tg.find((x) => x.kind === 'genre')?.value ?? null;
		const topics = tg.filter((x) => x.kind === 'topic').map((x) => x.value);
		if (f.genre && genre !== f.genre) continue;
		if (f.topic && !topics.includes(f.topic)) continue;
		let total = 0;
		let covered = 0;
		let newWords = 0;
		for (const v of vocab.get(t.id) ?? []) {
			total += v.count;
			if (k.readingLevel(v.word) !== 'unknown') covered += v.count;
			else newWords++;
		}
		out.push({
			id: t.id,
			title: t.title,
			length: Number(t.length),
			createdDay: t.created_day,
			genre,
			topics,
			flags,
			coverage: total ? covered / total : 0,
			newWords,
			liked: Number(t.liked),
			readers: Number(t.readers),
			read: Number(t.read) === 1
		});
	}
	const sort = f.sort ?? 'suggested';
	if (sort === 'suggested') {
		// Unread texts closest to the reader's sweet spot first; too-hard ones last.
		const score = (e: LibraryEntry) => (e.read ? 10 : 0) + (e.coverage < SUGGEST_LOW ? 5 : 0) + Math.abs(e.coverage - SUGGEST_IDEAL);
		out.sort((a, b) => score(a) - score(b));
	} else if (sort === 'liked') out.sort((a, b) => b.liked - a.liked || b.readers - a.readers);
	return out.slice(0, f.limit ?? 200);
}
