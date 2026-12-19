import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

/** One CC-CEDICT entry. */
export interface Entry {
	trad: string;
	simp: string;
	/** Numbered pinyin, e.g. "la4 jiao1". */
	pinyin: string;
	senses: string[];
}

const LINE = /^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/\s*$/;

/** One line of CC-CEDICT, or null for comments and anything malformed. */
export function parseCedictLine(line: string): Entry | null {
	if (line.startsWith('#')) return null;
	const m = LINE.exec(line);
	if (!m) return null;
	return { trad: m[1], simp: m[2], pinyin: m[3], senses: m[4].split('/').filter((s) => s !== '') };
}

/** The directory holding the vendored data files (see data/SOURCES.md). */
export function dataDir(): string {
	return process.env.DUWU_DATA ?? join(process.cwd(), 'data');
}

/** Reads a gzipped data file as text. */
export function readDataFile(name: string, dir = dataDir()): string {
	return gunzipSync(readFileSync(join(dir, name))).toString('utf8');
}

/** CC-CEDICT, indexed by simplified headword. */
export class Dictionary {
	private readonly bySimp = new Map<string, Entry[]>();

	constructor(entries: Iterable<Entry>) {
		for (const e of entries) {
			const list = this.bySimp.get(e.simp);
			if (list) list.push(e);
			else this.bySimp.set(e.simp, [e]);
		}
	}

	static parse(text: string): Dictionary {
		const entries: Entry[] = [];
		for (const line of text.split('\n')) {
			const e = parseCedictLine(line);
			if (e) entries.push(e);
		}
		return new Dictionary(entries);
	}

	static load(dir = dataDir()): Dictionary {
		return Dictionary.parse(readDataFile('cedict_ts.u8.gz', dir));
	}

	has(word: string): boolean {
		return this.bySimp.has(word);
	}

	/**
	 * A string the dictionary doesn't list as one word, split into the fewest
	 * words it does list (五张 → 五 + 张, 一个五十多岁 → 一个 + 五十 + 多 + 岁).
	 * Single characters always count, so this always splits.
	 */
	split(text: string): string[] {
		const chars = [...text];
		const best: (string[] | null)[] = [[]];
		for (let i = 1; i <= chars.length; i++) {
			best[i] = null;
			for (let j = Math.max(0, i - 8); j < i; j++) {
				const prev = best[j];
				const piece = chars.slice(j, i).join('');
				if (!prev || (i - j > 1 && !this.has(piece))) continue;
				if (!best[i] || prev.length + 1 < best[i]!.length) best[i] = [...prev, piece];
			}
		}
		return best[chars.length] ?? chars;
	}

	lookup(word: string): Entry[] {
		return this.bySimp.get(word) ?? [];
	}

	words(): IterableIterator<string> {
		return this.bySimp.keys();
	}

	get size(): number {
		return this.bySimp.size;
	}
}
