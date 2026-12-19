import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { Dictionary } from '../text/dictionary';
import { numberedToMarks } from '../text/pinyin';
import type { Token } from '../text/segment';

/**
 * Stores a checked text: the body, its sections and translations, its tokens
 * (the shared word boundaries) and its vocabulary list. No user is named
 * anywhere here; who asked for it is recorded only in `generations`.
 */

export interface NewText {
	title: string;
	plain: string;
	sections: { start: number; end: number }[];
	translations: string[];
	language: string;
	tokens: Token[];
	model: string;
	genre?: string;
	metrics?: Record<string, unknown>;
	/** A chapter of a story in chapters. */
	seriesId?: string;
	chapter?: number;
}

export interface VocabEntry {
	word: string;
	pinyin: string | null;
	gloss: string | null;
	hsk: number | null;
	count: number;
}

/** Every dictionary word in the text, with pinyin, a short gloss and HSK level. */
export function vocabulary(tokens: Token[], dict: Dictionary, hsk: Map<string, number>): VocabEntry[] {
	const counts = new Map<string, number>();
	for (const t of tokens) if (t.kind === 'word') counts.set(t.text, (counts.get(t.text) ?? 0) + 1);
	const out: VocabEntry[] = [];
	for (const [word, count] of counts) {
		const e = dict.lookup(word)[0];
		if (!e) continue;
		out.push({
			word,
			pinyin: numberedToMarks(e.pinyin),
			gloss: e.senses.slice(0, 2).join('; '),
			hsk: hsk.get(word) ?? null,
			count
		});
	}
	return out;
}

/** The UTC day, the only date shown publicly (so nobody can match a text to when someone wrote it). */
export function publicDay(now: number): string {
	return new Date(now).toISOString().slice(0, 10);
}

export function saveText(db: DatabaseSync, t: NewText, vocab: VocabEntry[], now = Date.now(), transaction = true): string {
	const id = randomUUID();
	if (transaction) db.exec('BEGIN');
	try {
		db.prepare(
			`INSERT INTO texts (id, title, body, language, model, created_day, length, status, metrics_json, series_id, chapter)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 'private', ?, ?, ?)`
		).run(id, t.title, t.plain, t.language, t.model, publicDay(now), [...t.plain].length, JSON.stringify(t.metrics ?? {}), t.seriesId ?? null, t.chapter ?? null);
		const sec = db.prepare('INSERT INTO text_sections (text_id, position, start, end) VALUES (?, ?, ?, ?)');
		const tr = db.prepare('INSERT INTO section_translations (text_id, position, language, translation) VALUES (?, ?, ?, ?)');
		t.sections.forEach((s, i) => {
			sec.run(id, i, s.start, s.end);
			tr.run(id, i, t.language, t.translations[i]);
		});
		const tok = db.prepare('INSERT INTO text_tokens (text_id, position, start, end, word, kind) VALUES (?, ?, ?, ?, ?, ?)');
		t.tokens.forEach((k, i) => tok.run(id, i, k.start, k.end, k.text, k.kind));
		const voc = db.prepare('INSERT INTO text_vocab (text_id, word, pinyin, gloss, hsk, count) VALUES (?, ?, ?, ?, ?, ?)');
		for (const v of vocab) voc.run(id, v.word, v.pinyin, v.gloss, v.hsk, v.count);
		if (t.genre) db.prepare("INSERT INTO text_tags (text_id, kind, value, level) VALUES (?, 'genre', ?, NULL)").run(id, t.genre);
		if (transaction) db.exec('COMMIT');
	} catch (e) {
		if (transaction) db.exec('ROLLBACK');
		throw e;
	}
	return id;
}
