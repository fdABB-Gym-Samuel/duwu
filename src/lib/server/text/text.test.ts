import { beforeAll, describe, expect, test } from 'vitest';
import { Dictionary, parseCedictLine } from './dictionary';
import { initSegmenter, segment, stripNameMarks } from './segment';
import { checkGenerated, sameText } from './sections';
import { Knowledge, checkPlan, coverage, readableFromParts, type Level } from './coverage';

// A sample text written for these tests (and the design sketches).
const STORY =
	'下雨了。【小林】没有带伞，就跑进了路边的一家小面馆。面馆不大，只有五张桌子，可是很暖和。' +
	'老板是一个五十多岁的女人，她笑着问：“吃什么？”【小林】看了看墙上的菜单，说：“一碗牛肉面，少放辣椒。”';

let dict: Dictionary;
beforeAll(() => {
	dict = Dictionary.load();
	initSegmenter(dict);
});

describe('dictionary', () => {
	test('parses a CC-CEDICT line', () => {
		expect(parseCedictLine('辣椒 辣椒 [la4 jiao1] /hot pepper/chili/')).toEqual({
			trad: '辣椒',
			simp: '辣椒',
			pinyin: 'la4 jiao1',
			senses: ['hot pepper', 'chili']
		});
		expect(parseCedictLine('# comment')).toBeNull();
	});

	test('loads the vendored snapshot', () => {
		expect(dict.size).toBeGreaterThan(100_000);
		expect(dict.lookup('辣椒')[0].pinyin).toBe('la4 jiao1');
	});
});

describe('segment', () => {
	test('tokens join back into exactly the text', () => {
		const { tokens, plain, errors } = segment(STORY);
		expect(errors).toEqual([]);
		expect(tokens.map((t) => t.text).join('')).toBe(plain);
		for (const t of tokens) expect(plain.slice(t.start, t.end)).toBe(t.text);
	});

	test('keeps dictionary words whole', () => {
		const words = segment(STORY).tokens.filter((t) => t.kind === 'word').map((t) => t.text);
		for (const w of ['面馆', '暖和', '菜单', '辣椒', '老板', '桌子']) expect(words).toContain(w);
	});

	test('marked names are single name tokens, never split', () => {
		const { tokens } = segment('【小林】没有带伞。【欧阳明月】笑了。');
		const names = tokens.filter((t) => t.kind === 'name').map((t) => t.text);
		expect(names).toEqual(['小林', '欧阳明月']);
	});

	test('punctuation is not a word', () => {
		const kinds = segment('吃什么？“好。”').tokens.filter((t) => t.kind === 'punct');
		expect(kinds.map((t) => t.text).join('')).toBe('？“。”');
	});

	test('bad name marks are reported', () => {
		expect(stripNameMarks('【小林没有带伞').errors).toEqual(['a name mark is never closed']);
		expect(stripNameMarks('小林】').errors).toEqual(['a name mark closes without opening']);
		expect(stripNameMarks('【】').errors).toEqual(['an empty name mark']);
		expect(stripNameMarks('【小林，】').errors[0]).toMatch(/punctuation/);
	});
});

describe('sections', () => {
	const sections = ['下雨了。', '【小林】没有带伞，就跑进了路边的一家小面馆。'];
	const translations = ['It started to rain.', "Xiao Lin hadn't brought an umbrella, so he ran into a noodle shop."];

	test('joins sections and records their spans', () => {
		const c = checkGenerated({ sections, translations });
		expect(c.errors).toEqual([]);
		expect(c.plain).toBe('下雨了。小林没有带伞，就跑进了路边的一家小面馆。');
		expect(c.sections).toEqual([
			{ start: 0, end: 4 },
			{ start: 4, end: 24 }
		]);
		expect(sameText(c.marked, c.plain)).toBe(true);
	});

	test('needs one translation per section', () => {
		expect(checkGenerated({ sections, translations: translations.slice(1) }).errors).toEqual([
			'2 sections but 1 translations'
		]);
	});

	test('rejects empty sections and translations', () => {
		const c = checkGenerated({ sections: ['下雨了。', '  '], translations: ['It rained.', ''] });
		expect(c.errors).toEqual(['section 2 is empty', 'translation 2 is empty']);
	});

	test('flags very long sections without rejecting them', () => {
		const c = checkGenerated({ sections: ['好'.repeat(130)], translations: ['Good.'] });
		expect(c.errors).toEqual([]);
		expect(c.warnings).toEqual(['section 1 is 130 characters long']);
	});
});

describe('coverage', () => {
	const reader = (words: string[], level: Level = 'known') => new Knowledge(words.map((w) => [w, level]));
	const KNOWN = [
		...'下雨了没有带伞就跑进路边的一家小不大只有五张可是很是个多岁女人她笑着问吃什么看墙上说碗少放十'.split(''),
		'下雨', '没有', '路边', '一家', '只有', '桌子', '可是', '老板', '一个', '女人', '什么', '墙上', '菜单', '一碗', '牛肉', '面', '牛肉面'
	];

	test('combinations of known words count as covered, real compounds do not', () => {
		const k = reader([...KNOWN, '东', '西']);
		expect(readableFromParts('一个五十多岁', k)).toBe(true);
		expect(readableFromParts('五张', k)).toBe(true);
		// Dictionary words have to be known themselves, however well their parts are.
		expect(readableFromParts('牛肉面', k)).toBe(false);
		expect(readableFromParts('东西', k)).toBe(false);
		expect(readableFromParts('辣椒', k)).toBe(false);
	});

	test('separates planned new words (the pool) from unplanned ones', () => {
		const k = new Knowledge([...KNOWN.map((w): [string, Level] => [w, 'known']), ['暖和', 'learning']]);
		const c = coverage(segment(STORY).tokens, k, ['辣椒', '排队']);
		expect([...c.planned.keys()]).toEqual(['辣椒']);
		expect([...c.unplanned.keys()]).toContain('面馆');
		expect(c.covered).toBe(c.words - [...c.planned.values(), ...c.unplanned.values()].reduce((a, b) => a + b, 0));
	});

	test('names, punctuation and numbers never count', () => {
		const c = coverage(segment('【小林】！123').tokens, reader([]));
		expect(c.words).toBe(0);
		expect(c.ratio).toBe(1);
	});

	test('checks a plan: coverage floor and how many pool words', () => {
		const k = reader(KNOWN);
		const c = coverage(segment(STORY).tokens, k, ['辣椒', '面馆', '暖和']);
		expect(checkPlan(c, { minCoverage: 0.9, minPool: 2, maxPool: 4 }).ok).toBe(true);
		expect(checkPlan(c, { minCoverage: 0.99, minPool: 4, maxPool: 5 }).problems).toEqual([
			expect.stringMatching(/^coverage .* is below 99%$/),
			'uses 3 pool words, wants at least 4'
		]);
	});
});
