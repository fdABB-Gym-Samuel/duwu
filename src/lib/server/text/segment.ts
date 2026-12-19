import * as jieba from 'jieba-wasm';
import { setLexicon } from './coverage';
import { Dictionary, readDataFile } from './dictionary';

/**
 * Splitting Chinese text into words.
 *
 * jieba is the single source of truth for word boundaries, so every text is
 * split the same way for every reader. Its word list is shared by the whole
 * server: jieba's own dictionary, plus CC-CEDICT words it lacks (added at a
 * low frequency so they fill gaps without overriding jieba's usual splits),
 * plus words accepted later (e.g. ones a model declared that are in
 * CC-CEDICT). Per-reader words are deliberately not added: the same text must
 * split the same way for everyone.
 *
 * jieba's HMM guesser is off, so every multi-character token is a dictionary
 * word; anything unknown falls apart into single characters.
 *
 * Names are not jieba's job: the model marks them inline as 【小林】, and they
 * become single tokens of kind "name".
 */

export type TokenKind = 'word' | 'name' | 'punct' | 'number' | 'latin' | 'space';

export interface Token {
	text: string;
	kind: TokenKind;
	/** Offsets into the plain text (marks removed), in UTF-16 code units. */
	start: number;
	end: number;
}

/** Frequency for words jieba lacks: enough to be used, not enough to win over jieba's splits. */
const GAP_FREQ = 3;

let initialised = false;

/** Loads the shared word list into jieba. Safe to call more than once. */
export function initSegmenter(dict: Dictionary, jiebaDictText = readDataFile('jieba-dict.txt.gz')): void {
	setLexicon((w) => dict.has(w));
	if (initialised) return;
	const known = new Set<string>();
	for (const line of jiebaDictText.split('\n')) {
		const word = line.split(' ', 1)[0];
		if (word) known.add(word);
	}
	for (const word of dict.words()) {
		if (!known.has(word) && isHanWord(word)) jieba.add_word(word, GAP_FREQ);
	}
	initialised = true;
}

/** Adds a word to the shared list (e.g. a model-declared word found in CC-CEDICT). */
export function acceptWord(word: string): void {
	jieba.add_word(word, GAP_FREQ);
}

const HAN = /^\p{Script=Han}+$/u;
const PUNCT = /^[\p{P}\p{S}]+$/u;
const NUMBER = /^[\p{Nd}０-９.,]+$/u;
const LATIN = /^[\p{Script=Latin}\p{Nd}'’-]+$/u;
const SPACE = /^\s+$/u;

function isHanWord(word: string): boolean {
	return HAN.test(word);
}

function kindOf(text: string): TokenKind {
	if (SPACE.test(text)) return 'space';
	if (HAN.test(text)) return 'word';
	if (NUMBER.test(text)) return 'number';
	if (PUNCT.test(text)) return 'punct';
	if (LATIN.test(text)) return 'latin';
	return 'word';
}

/** Splits plain text (no name marks) into tokens. */
export function segmentPlain(text: string, offset = 0): Token[] {
	const tokens: Token[] = [];
	let pos = offset;
	for (const piece of jieba.cut(text, false)) {
		tokens.push({ text: piece, kind: kindOf(piece), start: pos, end: pos + piece.length });
		pos += piece.length;
	}
	return tokens;
}

export interface Marked {
	/** The text with 【】 marks removed. */
	plain: string;
	/** Name spans in the plain text. */
	names: { start: number; end: number; text: string }[];
	errors: string[];
}

/** Removes 【name】 marks, recording where the names were. */
export function stripNameMarks(marked: string): Marked {
	let plain = '';
	const names: Marked['names'] = [];
	const errors: string[] = [];
	let open = -1;
	for (const ch of marked) {
		if (ch === '【') {
			if (open >= 0) errors.push('a name mark opens inside another name');
			open = plain.length;
		} else if (ch === '】') {
			if (open < 0) {
				errors.push('a name mark closes without opening');
				continue;
			}
			const text = plain.slice(open, plain.length);
			if (text.length === 0) errors.push('an empty name mark');
			else if (/[\p{P}\s]/u.test(text)) errors.push(`name "${text}" contains punctuation or spaces`);
			else names.push({ start: open, end: plain.length, text });
			open = -1;
		} else {
			plain += ch;
		}
	}
	if (open >= 0) errors.push('a name mark is never closed');
	return { plain, names, errors };
}

/** Splits text with 【name】 marks into tokens; names become single tokens. */
export function segment(marked: string): { tokens: Token[]; plain: string; errors: string[] } {
	const { plain, names, errors } = stripNameMarks(marked);
	const tokens: Token[] = [];
	let pos = 0;
	for (const n of names) {
		if (n.start > pos) tokens.push(...segmentPlain(plain.slice(pos, n.start), pos));
		tokens.push({ text: n.text, kind: 'name', start: n.start, end: n.end });
		pos = n.end;
	}
	if (pos < plain.length) tokens.push(...segmentPlain(plain.slice(pos), pos));
	return { tokens, plain, errors };
}
