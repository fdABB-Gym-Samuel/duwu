import { readDataFile } from './dictionary';

/** One word of the HSK / frequency data (data/hsk.tsv.gz, see data/SOURCES.md). */
export interface HskWord {
	word: string;
	pinyin: string;
	gloss: string;
	/** HSK 2.0 level 1–6, or 0. */
	old: number;
	/** HSK 3.0 level 1–6, 7 for levels 7–9, or 0. */
	new: number;
	/** Corpus frequency rank (lower is more frequent), or 0 if unknown. */
	freq: number;
}

export function parseHsk(text: string): HskWord[] {
	const out: HskWord[] = [];
	for (const line of text.split('\n')) {
		if (!line) continue;
		const [word, pinyin, gloss, old, nw, freq] = line.split('\t');
		out.push({ word, pinyin, gloss, old: Number(old), new: Number(nw), freq: Number(freq) });
	}
	return out;
}

let cache: HskWord[] | null = null;

export function hskWords(): HskWord[] {
	cache ??= parseHsk(readDataFile('hsk.tsv.gz'));
	return cache;
}

/** HSK 3.0 level of a word (0 if not in HSK 3.0), for vocabulary lists. */
export function hskLevelMap(): Map<string, number> {
	const m = new Map<string, number>();
	for (const w of hskWords()) if (w.new && !m.has(w.word)) m.set(w.word, w.new);
	return m;
}
