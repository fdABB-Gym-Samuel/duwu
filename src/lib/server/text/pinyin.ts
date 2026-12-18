/** Numbered pinyin (CC-CEDICT's "la4 jiao1") to tone marks ("là jiāo"). */

const MARKS: Record<string, string[]> = {
	a: ['ā', 'á', 'ǎ', 'à'],
	e: ['ē', 'é', 'ě', 'è'],
	i: ['ī', 'í', 'ǐ', 'ì'],
	o: ['ō', 'ó', 'ǒ', 'ò'],
	u: ['ū', 'ú', 'ǔ', 'ù'],
	ü: ['ǖ', 'ǘ', 'ǚ', 'ǜ']
};

/** One syllable: "jiao1" → "jiāo", "lv4" / "lu:4" → "lǜ", "ma5" → "ma". */
export function syllable(s: string): string {
	const m = /^([a-zü:]+)([1-5])$/i.exec(s);
	if (!m) return s.replace(/u:/gi, 'ü').replace(/v/g, 'ü');
	let base = m[1].replace(/u:/gi, 'ü').replace(/v/g, 'ü');
	const tone = Number(m[2]);
	if (tone === 5) return base;
	const lower = base.toLowerCase();
	// a or e takes the mark; in "ou" the o; otherwise the last vowel.
	let at = lower.search(/[ae]/);
	if (at < 0) at = lower.indexOf('ou');
	if (at < 0) {
		for (let i = lower.length - 1; i >= 0; i--)
			if ('iouü'.includes(lower[i])) {
				at = i;
				break;
			}
	}
	if (at < 0) return base;
	const ch = lower[at];
	let marked = MARKS[ch][tone - 1];
	if (base[at] !== ch) marked = marked.toUpperCase();
	return base.slice(0, at) + marked + base.slice(at + 1);
}

export function numberedToMarks(pinyin: string): string {
	return pinyin
		.split(' ')
		.map((s) => syllable(s))
		.join(' ');
}
