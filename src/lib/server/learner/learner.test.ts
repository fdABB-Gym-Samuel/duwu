import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdCompressSync } from 'node:zlib';
import { zipSync } from 'fflate';
import { describe, expect, test } from 'vitest';
import { cardLevel, stateFromAnki, wordFromField, type CardRow } from '../../anki/cards';
import { rowFromCard, snapshot, type CardInfo } from '../../anki/ankiconnect';
import { openDb } from '../db';
import { inspectPackage, readPackage, PackageError } from './apkg';
import { markKnown, readCounts, recordEvent, saveSnapshot, setMark, wordLevels } from './knowledge';
import { saveText } from '../texts/store';

const card = (word: string, state: CardRow['state'], interval = 0, lapses = 0): CardRow => ({ word, state, interval, lapses });

describe('card levels', () => {
	test('new cards count for nothing, studied suspended ones are seen, learning is learning, review is known or solid', () => {
		expect(cardLevel(card('一', 'new'))).toBeNull();
		expect(cardLevel(card('一', 'suspended', 40))).toBe('seen');
		expect(cardLevel(card('一', 'relearning', 1))).toBe('learning');
		expect(cardLevel(card('一', 'review', 5))).toBe('known');
		expect(cardLevel(card('一', 'review', 30))).toBe('solid');
		expect(cardLevel(card('一', 'review', 30, 5))).toBe('known');
	});

	test("Anki's type and queue numbers", () => {
		expect(stateFromAnki(0, 0)).toBe('new');
		expect(stateFromAnki(2, 2)).toBe('review');
		expect(stateFromAnki(3, 1)).toBe('relearning');
		expect(stateFromAnki(2, -1)).toBe('suspended');
		expect(stateFromAnki(0, -1)).toBe('new');
	});

	test('the word in a field: tags, entities and sound removed, first run of characters', () => {
		expect(wordFromField('<b>辣椒</b>')).toBe('辣椒');
		expect(wordFromField('了 (le)')).toBe('了');
		expect(wordFromField('[sound:la.mp3]&nbsp;辣椒<br>chili')).toBe('辣椒');
		expect(wordFromField('chili')).toBeNull();
	});
});

describe('AnkiConnect', () => {
	const info = (word: string, type: number, queue: number, interval: number): CardInfo => ({
		cardId: 1,
		note: 1,
		deckName: 'HSK',
		modelName: 'Basic',
		fields: { Hanzi: { value: word, order: 0 }, Pinyin: { value: 'là jiāo', order: 1 } },
		type,
		queue,
		interval,
		lapses: 0
	});

	test('a card becomes a row through the mapping', () => {
		expect(rowFromCard(info('辣椒', 2, 2, 30), { decks: ['HSK'], wordField: 'Hanzi', readingField: 'Pinyin' })).toEqual({
			word: '辣椒',
			reading: 'là jiāo',
			state: 'review',
			interval: 30,
			lapses: 0
		});
		expect(rowFromCard(info('辣椒', 2, 2, 30), { decks: ['HSK'], wordField: 'Missing' })).toBeNull();
	});

	test('snapshot asks for the decks and reads cards in batches', async () => {
		const calls: { action: string; params: Record<string, unknown> }[] = [];
		const fake = (async (_url: string, init: RequestInit) => {
			const body = JSON.parse(String(init.body));
			calls.push(body);
			const result =
				body.action === 'findCards'
					? [1, 2]
					: [info('辣椒', 0, 0, 0), info('面馆', 2, 2, 25)];
			return new Response(JSON.stringify({ result, error: null }));
		}) as typeof fetch;
		const rows = await snapshot({ url: 'http://localhost:8765', fetch: fake }, { decks: ['HSK 1', 'My "deck"'], wordField: 'Hanzi' });
		expect(rows.map((r) => [r.word, r.state])).toEqual([
			['辣椒', 'new'],
			['面馆', 'review']
		]);
		expect(calls[0].params.query).toBe('"deck:HSK 1" OR "deck:My \\"deck\\""');
	});
});

describe('knowledge', () => {
	const setup = () => {
		const db = openDb(':memory:');
		db.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 0)").run();
		db.prepare("INSERT INTO anki_sources (id, user_id, kind) VALUES ('desk', 'u', 'ankiconnect-local'), ('phone', 'u', 'upload')").run();
		return db;
	};

	test('one row per word, its best card', () => {
		const db = setup();
		expect(saveSnapshot(db, 'u', 'desk', [card('辣椒', 'new'), card('辣椒', 'review', 40), card('面馆', 'learning')], 100)).toBe(2);
		const { levels } = wordLevels(db, 'u', 100);
		expect(levels.get('辣椒')).toBe('solid');
		expect(levels.get('面馆')).toBe('learning');
	});

	test('a deck kept for later (cards never studied) makes no word known', () => {
		const db = setup();
		saveSnapshot(db, 'u', 'desk', [card('伞', 'new'), card('带', 'new'), card('下雨', 'review', 5)], 100);
		const { levels } = wordLevels(db, 'u', 100);
		expect(levels.has('伞')).toBe(false);
		expect(levels.has('带')).toBe(false);
		expect(levels.get('下雨')).toBe('known');
	});

	test('a new snapshot of a source replaces the old one', () => {
		const db = setup();
		saveSnapshot(db, 'u', 'desk', [card('辣椒', 'review', 5)], 100);
		saveSnapshot(db, 'u', 'desk', [card('面馆', 'review', 5)], 200);
		expect([...wordLevels(db, 'u', 200).levels.keys()]).toEqual(['面馆']);
	});

	test('across sources, the newest data for a word wins', () => {
		const db = setup();
		saveSnapshot(db, 'u', 'desk', [card('辣椒', 'review', 40)], 100);
		saveSnapshot(db, 'u', 'phone', [card('辣椒', 'relearning', 1)], 200);
		expect(wordLevels(db, 'u', 200).levels.get('辣椒')).toBe('learning');
	});

	test('marks: known adds, unknown removes, not interested is kept apart; a newer sync wins', () => {
		const db = setup();
		saveSnapshot(db, 'u', 'desk', [card('辣椒', 'new')], 100);
		markKnown(db, 'u', ['你好', '辣椒'], 150);
		setMark(db, 'u', '面馆', 'not_interested', 150);
		let w = wordLevels(db, 'u', 150);
		expect(w.levels.get('你好')).toBe('known');
		expect(w.levels.get('辣椒')).toBe('known');
		expect(w.notInterested.has('面馆')).toBe(true);
		setMark(db, 'u', '辣椒', 'unknown', 160);
		expect(wordLevels(db, 'u', 160).levels.has('辣椒')).toBe(false);
		saveSnapshot(db, 'u', 'desk', [card('辣椒', 'review', 3)], 170);
		w = wordLevels(db, 'u', 170);
		expect(w.levels.get('辣椒')).toBe('known');
	});

	/** A two-section text: 雨伞 in the first section, 地铁 in the second. Returns its id. */
	const text = (db: DatabaseSync) =>
		saveText(
			db,
			{
				title: 't',
				plain: '我有雨伞。我坐地铁。',
				sections: [{ start: 0, end: 5 }, { start: 5, end: 10 }],
				translations: ['a', 'b'],
				language: 'en',
				model: 'm',
				tokens: [
					{ text: '雨伞', start: 2, end: 4, kind: 'word' },
					{ text: '地铁', start: 7, end: 9, kind: 'word' }
				] as never
			},
			[
				{ word: '雨伞', pinyin: null, gloss: null, hsk: null, count: 1 },
				{ word: '地铁', pinyin: null, gloss: null, hsk: null, count: 1 }
			],
			0
		);
	const reading = (db: DatabaseSync, id: string, at: number, position: number, finished = false) =>
		db.prepare('INSERT INTO readings (user_id, text_id, started_at, finished_at, position) VALUES (?, ?, ?, ?, ?)').run('u', id, at, finished ? at : null, position);

	test('reading: met makes a word learning, as far as you got; enough clean reads make it known', () => {
		const db = setup();
		db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify({ readToLearn: 3 }), 'u');
		// Stopped in the first section: 地铁 not reached yet.
		const first = text(db);
		reading(db, first, 10, 0);
		let w = wordLevels(db, 'u', 10).levels;
		expect(w.get('雨伞')).toBe('learning');
		expect(w.has('地铁')).toBe(false);
		// Looked up in a text: met there, but it doesn't count towards known.
		recordEvent(db, 'u', '地铁', 'lookup', first, 11);
		expect(readCounts(db, 'u', '地铁').get('地铁')).toEqual({ texts: 1, clean: 0, lastAt: 10 });
		for (const at of [20, 30]) reading(db, text(db), at, 0, true);
		w = wordLevels(db, 'u', 30).levels;
		expect(w.get('雨伞')).toBe('known');
		expect(w.get('地铁')).toBe('learning');
		// Anki knowing it better still wins.
		saveSnapshot(db, 'u', 'desk', [card('地铁', 'review', 40)], 40);
		expect(wordLevels(db, 'u', 40).levels.get('地铁')).toBe('solid');
	});

	test('reading: "I don\'t know this" wins until you read it again, and 0 turns it off', () => {
		const db = setup();
		reading(db, text(db), 10, 5, true);
		expect(wordLevels(db, 'u', 10).levels.get('雨伞')).toBe('learning');
		setMark(db, 'u', '雨伞', 'unknown', 20);
		expect(wordLevels(db, 'u', 20).levels.has('雨伞')).toBe(false);
		reading(db, text(db), 30, 5, true);
		expect(wordLevels(db, 'u', 30).levels.get('雨伞')).toBe('learning');
		db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify({ readToLearn: 0 }), 'u');
		expect(wordLevels(db, 'u', 30).levels.has('地铁')).toBe(false);
	});

	test('a word looked up three times in a month drops a step', () => {
		const db = setup();
		saveSnapshot(db, 'u', 'desk', [card('辣椒', 'review', 40)], 0);
		const day = 24 * 3600 * 1000;
		for (const at of [day, 2 * day, 3 * day]) recordEvent(db, 'u', '辣椒', 'lookup', null, at);
		expect(wordLevels(db, 'u', 4 * day).levels.get('辣椒')).toBe('known');
		expect(wordLevels(db, 'u', 40 * day).levels.get('辣椒')).toBe('solid');
	});
});

/** Builds an export like Anki's, with the given schema. */
function makePackage(schema: 11 | 18): Uint8Array {
	const dir = mkdtempSync(join(tmpdir(), 'duwu-test-'));
	const path = join(dir, 'c.sqlite');
	const db = new DatabaseSync(path);
	db.exec(`CREATE TABLE notes (id INTEGER PRIMARY KEY, mid INTEGER, flds TEXT);
		CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, type INTEGER, queue INTEGER, ivl INTEGER, lapses INTEGER);`);
	if (schema === 18) {
		db.exec(`CREATE TABLE notetypes (id INTEGER PRIMARY KEY, name TEXT);
			CREATE TABLE fields (ntid INTEGER, ord INTEGER, name TEXT);
			CREATE TABLE decks (id INTEGER PRIMARY KEY, name TEXT);
			INSERT INTO notetypes VALUES (7, 'Chinese');
			INSERT INTO fields VALUES (7, 0, 'Hanzi'), (7, 1, 'Pinyin'), (7, 2, 'Meaning');
			INSERT INTO decks VALUES (1, 'Default'), (2, 'Chinese'), (3, 'Chinese' || char(31) || 'HSK 4');`);
	} else {
		db.exec('CREATE TABLE col (models TEXT, decks TEXT)');
		db.prepare('INSERT INTO col VALUES (?, ?)').run(
			JSON.stringify({ 7: { id: 7, flds: [{ name: 'Pinyin', ord: 1 }, { name: 'Hanzi', ord: 0 }, { name: 'Meaning', ord: 2 }] } }),
			JSON.stringify({ 1: { id: 1, name: 'Default' }, 2: { id: 2, name: 'Chinese' }, 3: { id: 3, name: 'Chinese::HSK 4' } })
		);
	}
	db.exec(`INSERT INTO notes VALUES (1, 7, '辣椒' || char(31) || 'là jiāo' || char(31) || 'chili'),
		(2, 7, '<b>面馆</b>' || char(31) || 'miàn guǎn' || char(31) || 'noodle shop'),
		(3, 7, '你好' || char(31) || 'nǐ hǎo' || char(31) || 'hello');
		INSERT INTO cards VALUES (1, 1, 3, 2, 2, 30, 0), (2, 2, 2, 1, 1, -600, 0), (3, 3, 1, 2, 2, 100, 0);`);
	if (schema === 18) {
		// Fails count back 30 days from the last review: 面馆 twice; 辣椒's fail is too old.
		const day = 86_400_000;
		const last = 1_700_000_000_000;
		db.exec('CREATE TABLE revlog (id INTEGER PRIMARY KEY, cid INTEGER, ease INTEGER, type INTEGER)');
		const r = db.prepare('INSERT INTO revlog VALUES (?, ?, ?, ?)');
		r.run(last - 40 * day, 1, 1, 1);
		r.run(last - 2 * day, 2, 1, 0);
		r.run(last - day, 2, 1, 2);
		r.run(last, 2, 3, 2);
	}
	db.close();
	const data = readFileSync(path);
	rmSync(dir, { recursive: true, force: true });
	return zipSync(schema === 18 ? { 'collection.anki21b': zstdCompressSync(data), 'collection.anki2': new Uint8Array(1) } : { 'collection.anki2': data });
}

describe('uploaded exports', () => {
	for (const schema of [11, 18] as const) {
		test(`reads decks, fields and cards (schema ${schema})`, () => {
			const pkg = makePackage(schema);
			const info = inspectPackage(pkg);
			expect(info.decks).toEqual([
				{ name: 'Chinese', cards: 1 },
				{ name: 'Chinese::HSK 4', cards: 1 },
				{ name: 'Default', cards: 1 }
			]);
			expect(info.fields).toEqual(['Hanzi', 'Pinyin', 'Meaning']);
			const rows = readPackage(pkg, { decks: ['Chinese'], wordField: 'Hanzi', readingField: 'Pinyin' });
			expect(rows).toEqual([
				{ word: '辣椒', reading: 'là jiāo', state: 'review', interval: 30, lapses: 0, fails: 0 },
				{ word: '面馆', reading: 'miàn guǎn', state: 'learning', interval: 0, lapses: 0, fails: schema === 18 ? 2 : 0 }
			]);
		});
	}

	test('rejects files that are not exports', () => {
		expect(() => inspectPackage(new Uint8Array([1, 2, 3]))).toThrow(PackageError);
	});
});
