import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { zstdDecompressSync } from 'node:zlib';
import { unzipSync } from 'fflate';
import { stateFromAnki, wordFromField, readingFromField, type CardRow } from '../../anki/cards';

/**
 * Reads an exported Anki package (.apkg deck package or .colpkg collection
 * package) from any Anki app. Newer exports hold a zstd-compressed database
 * (collection.anki21b, schema 18); older ones a plain one (collection.anki21
 * or collection.anki2, schema 11). The file is only read and then discarded.
 */

export interface PackageInfo {
	decks: { name: string; cards: number }[];
	/** Field names of the note types used, for choosing the word field. */
	fields: string[];
}

export class PackageError extends Error {}

function openCollection(pkg: Uint8Array): { db: DatabaseSync; close: () => void } {
	let files: Record<string, Uint8Array>;
	try {
		files = unzipSync(pkg);
	} catch {
		throw new PackageError('Not an Anki export (.apkg or .colpkg)');
	}
	let data: Uint8Array | undefined;
	if (files['collection.anki21b']) data = zstdDecompressSync(files['collection.anki21b']);
	else data = files['collection.anki21'] ?? files['collection.anki2'];
	if (!data) throw new PackageError('No collection inside the export');
	const dir = mkdtempSync(join(tmpdir(), 'duwu-apkg-'));
	const path = join(dir, 'collection.sqlite');
	writeFileSync(path, data);
	const db = new DatabaseSync(path, { readOnly: true });
	return {
		db,
		close: () => {
			db.close();
			rmSync(dir, { recursive: true, force: true });
		}
	};
}

interface Schema {
	deckNames: Map<number, string>;
	fieldNames: Map<number, string[]>;
}

/** Deck and field names, from either schema. */
function readSchema(db: DatabaseSync): Schema {
	const deckNames = new Map<number, string>();
	const fieldNames = new Map<number, string[]>();
	const hasNotetypes = db
		.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notetypes'")
		.get();
	if (hasNotetypes) {
		for (const r of db.prepare('SELECT id, name FROM decks').all() as { id: number; name: string }[])
			deckNames.set(Number(r.id), r.name.replaceAll('\x1f', '::'));
		for (const r of db.prepare('SELECT ntid, name FROM fields ORDER BY ntid, ord').all() as { ntid: number; name: string }[]) {
			const list = fieldNames.get(Number(r.ntid)) ?? [];
			list.push(r.name);
			fieldNames.set(Number(r.ntid), list);
		}
	} else {
		const col = db.prepare('SELECT models, decks FROM col').get() as { models: string; decks: string };
		for (const d of Object.values(JSON.parse(col.decks)) as { id: number; name: string }[]) deckNames.set(Number(d.id), d.name);
		for (const m of Object.values(JSON.parse(col.models)) as { id: number; flds: { name: string; ord: number }[] }[])
			fieldNames.set(Number(m.id), [...m.flds].sort((a, b) => a.ord - b.ord).map((f) => f.name));
	}
	return { deckNames, fieldNames };
}

/** What's in an export: its decks (with card counts) and field names. */
export function inspectPackage(pkg: Uint8Array): PackageInfo {
	const { db, close } = openCollection(pkg);
	try {
		const s = readSchema(db);
		const counts = db.prepare('SELECT did, COUNT(*) AS n FROM cards GROUP BY did').all() as { did: number; n: number }[];
		const decks = counts
			.map((c) => ({ name: s.deckNames.get(Number(c.did)) ?? `Deck ${c.did}`, cards: Number(c.n) }))
			.sort((a, b) => a.name.localeCompare(b.name));
		const used = db.prepare('SELECT DISTINCT mid FROM notes').all() as { mid: number }[];
		const fields = new Set<string>();
		for (const u of used) for (const f of s.fieldNames.get(Number(u.mid)) ?? []) fields.add(f);
		return { decks, fields: [...fields] };
	} finally {
		close();
	}
}

/** Card rows from the chosen decks (sub-decks included) and fields. */
export function readPackage(pkg: Uint8Array, m: { decks: string[]; wordField: string; readingField?: string }): CardRow[] {
	const { db, close } = openCollection(pkg);
	try {
		const s = readSchema(db);
		const wanted = new Set<number>();
		for (const [id, name] of s.deckNames)
			if (m.decks.some((d) => name === d || name.startsWith(d + '::'))) wanted.add(id);
		const fails = recentFails(db);
		const rows: CardRow[] = [];
		const cards = db
			.prepare('SELECT c.id, c.did, c.type, c.queue, c.ivl, c.lapses, n.mid, n.flds FROM cards c JOIN notes n ON n.id = c.nid')
			.all() as { id: number; did: number; type: number; queue: number; ivl: number; lapses: number; mid: number; flds: string }[];
		for (const c of cards) {
			if (!wanted.has(Number(c.did))) continue;
			const names = s.fieldNames.get(Number(c.mid)) ?? [];
			const values = c.flds.split('\x1f');
			const wi = names.indexOf(m.wordField);
			if (wi < 0) continue;
			const word = wordFromField(values[wi] ?? '');
			if (!word) continue;
			const ri = m.readingField ? names.indexOf(m.readingField) : -1;
			rows.push({
				word,
				reading: ri >= 0 ? readingFromField(values[ri] ?? '') : undefined,
				state: stateFromAnki(Number(c.type), Number(c.queue)),
				// Negative intervals are seconds (learning steps); count them as 0 days.
				interval: Math.max(0, Number(c.ivl)),
				lapses: Number(c.lapses),
				fails: fails.get(Number(c.id)) ?? 0
			});
		}
		return rows;
	} finally {
		close();
	}
}

export const FAIL_WINDOW_DAYS = 30;

/**
 * "Again" presses per card in the 30 days before the last review in the
 * package (so an older export still shows what was hard then).
 */
function recentFails(db: DatabaseSync): Map<number, number> {
	const out = new Map<number, number>();
	try {
		const last = db.prepare('SELECT MAX(id) AS m FROM revlog').get() as { m: number | null };
		if (last.m === null) return out;
		const since = Number(last.m) - FAIL_WINDOW_DAYS * 86_400_000;
		for (const r of db.prepare('SELECT cid, COUNT(*) AS n FROM revlog WHERE ease = 1 AND type IN (0, 1, 2, 3) AND id > ? GROUP BY cid').all(since) as { cid: number; n: number }[])
			out.set(Number(r.cid), Number(r.n));
	} catch {
		// No review log in this package.
	}
	return out;
}
