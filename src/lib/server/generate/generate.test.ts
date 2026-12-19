import { beforeAll, describe, expect, test } from 'vitest';
import { openDb } from '../db';
import { Dictionary } from '../text/dictionary';
import { initSegmenter } from '../text/segment';
import { numberedToMarks } from '../text/pinyin';
import { parseHsk } from '../text/hsk';
import { builtinLists, createList, parseWordList, seedBuiltinLists, listsFor, listWords } from '../lists';
import { markKnown, recordEvent, saveSnapshot } from '../learner/knowledge';
import { struggles } from '../learner/struggles';
import { runTool } from './tools';
import { openAiCompatibleCaller } from '../../generate/providers';
import { WRITER_TOOLS } from '../../generate/tools';
import { adjustDifficulty, choosePool, makePlan } from '../plan/plan';
import { start, submit, usefulGloss, MAX_ATTEMPTS, type Context } from './service';
import { writeRequest } from './prompt';

let dict: Dictionary;
beforeAll(() => {
	dict = Dictionary.load();
	initSegmenter(dict);
});

// Words the test reader knows: enough to write the sample story.
const KNOWN = (
	'下雨 了 没有 带 伞 就 跑 进 路边 的 一家 小 面馆 面 馆 不 大 只有 五 张 桌子 可是 很 暖和 老板 是 一个 五十 多 岁 女人 她 笑 着 问 吃 什么 ' +
	'看 墙上 菜单 说 一碗 牛肉 少 放 等 时候 他 听见 窗外 雨声 越来越 旁边 老人 一边 喝茶 喝 茶 报纸 好像 一点 也 来 汤 热 也 多 今天 觉得 一件 坏事 坏 事 ' +
	'我 你 我们 他们 这 那 有 在 去 来 和 很 好 人 天 年 月 日 上 下 里 外 中 大 小 多 少 都 也 还 又 再 会 能 要 想 知道 时间 地方 东西 朋友'
).split(' ');

const STORY = {
	title: '雨天的面馆',
	sections: [
		'下雨了。',
		'【小林】没有带伞，就跑进了路边的一家小面馆。',
		'面馆不大，只有五张桌子，可是很暖和。',
		'老板是一个五十多岁的女人，她笑着问：“吃什么？”',
		'【小林】看了看墙上的菜单，说：“一碗牛肉面，少放辣椒。”',
		'等面的时候，他听见窗外的雨声越来越大，可是他一点也不着急。'
	],
	translations: ['It started to rain.', 'Xiao Lin ran into a noodle shop.', 'It was small but warm.', 'The owner asked what he wanted.', 'A bowl of beef noodles, easy on the chili.', 'He waited, in no hurry.'],
	declared_words: []
};

function setup(): Context {
	const db = openDb(':memory:');
	db.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 0), ('v', 'V', 0)").run();
	markKnown(db, 'u', KNOWN, 0);
	REQ.listId = createList(db, 'u', 'Next', [{ word: '辣椒', gloss: 'chili' }, { word: '着急', gloss: 'worried' }, { word: '排队' }, { word: '打折' }]);
	return { db, dict, hsk: new Map([['辣椒', 5]]), now: () => 1_000 };
}

const REQ = { genre: 'slice of life', length: 'short' as const, listId: '', target: 2, poolSize: 4 };

describe('pinyin', () => {
	test('numbered to tone marks', () => {
		expect(numberedToMarks('la4 jiao1')).toBe('là jiāo');
		expect(numberedToMarks('nu:3 er2')).toBe('nǚ ér');
		expect(numberedToMarks('xiu1 xi5')).toBe('xiū xi');
		expect(numberedToMarks('Zhong1 guo2')).toBe('Zhōng guó');
		expect(numberedToMarks('gou3')).toBe('gǒu');
	});
});

describe('lists', () => {
	const words = parseHsk(['阿姨\tā yí\taunt\t3\t4\t4355', '爱\tài\tlove\t1\t1\t300', '啊\ta\tah\t0\t7\t0'].join('\n'));
	test('built-in lists from the HSK data, most frequent first', () => {
		const lists = builtinLists(words);
		expect(lists.find((l) => l.id === 'hsk2-3')?.words.map((w) => w.word)).toEqual(['阿姨']);
		expect(lists.find((l) => l.id === 'hsk3-7')?.words.map((w) => w.word)).toEqual(['啊']);
		expect(lists.find((l) => l.id === 'freq')?.words.map((w) => w.word)).toEqual(['爱', '阿姨']);
	});

	test('seeding once, and a user sees built-in lists and only their own', () => {
		const ctx = setup();
		seedBuiltinLists(ctx.db, words);
		seedBuiltinLists(ctx.db, words);
		const mine = listsFor(ctx.db, 'u');
		expect(mine.some((l) => l.id === 'hsk2-1' && l.size === 1)).toBe(true);
		expect(mine.some((l) => l.id === REQ.listId && l.own)).toBe(true);
		expect(listsFor(ctx.db, 'v').some((l) => l.id === REQ.listId)).toBe(false);
		expect(listWords(ctx.db, 'v', REQ.listId)).toBeNull();
	});

	test('pasted words: one per line or CSV, Chinese only, no repeats', () => {
		expect(parseWordList('辣椒,là jiāo,chili\nhello\n排队\n辣椒\n"打折","dǎ zhé","discount, sale"')).toEqual([
			{ word: '辣椒', pinyin: 'là jiāo', gloss: 'chili' },
			{ word: '排队', pinyin: undefined, gloss: undefined },
			{ word: '打折', pinyin: 'dǎ zhé', gloss: 'discount, sale' }
		]);
	});
});

describe('plan', () => {
	test('the pool skips known, unwanted and removed words, and prefers known characters', () => {
		const list = ['甲乙', '辣椒', '面包', '着急', '排队', '打折'].map((word) => ({ word }));
		const levels = new Map([['面包', 'known' as const]]);
		const known = new Set([...'着急排队']);
		const pool = choosePool(list, levels, new Set(['打折']), (c) => known.has(c), 2, ['甲乙']);
		expect(pool.map((w) => w.word)).toEqual(['着急', '排队']);
	});

	test('a plan: pool, target range, practise words and allowed vocabulary', () => {
		const levels = new Map([['面馆', 'learning' as const], ['桌子', 'known' as const]]);
		const plan = makePlan({ ...REQ, target: 3 }, [{ word: '辣椒' }, { word: '着急' }], levels, new Set(), () => false);
		expect(plan.pool.map((w) => w.word)).toEqual(['辣椒', '着急']);
		expect([plan.minPool, plan.maxPool]).toEqual([1, 2]);
		expect(plan.practise).toEqual(['面馆']);
		expect(plan.allowed.sort()).toEqual(['桌子', '面馆']);
		expect(writeRequest(plan, 'en').messages[0].content).toContain('辣椒、着急');
	});

	test('difficulty moves a little at a time, within 95–98%', () => {
		expect(adjustDifficulty({ targetCoverage: 0.96 }, 'easy', 2).targetCoverage).toBe(0.955);
		expect(adjustDifficulty({ targetCoverage: 0.979 }, 'hard', 2).targetCoverage).toBe(0.98);
		expect(adjustDifficulty({ targetCoverage: 0.96 }, 'right', 10).targetCoverage).toBe(0.9625);
	});
});

describe('generation', () => {
	test('a good text is accepted and stored, with no user named on it', () => {
		const ctx = setup();
		const { generationId, request } = start(ctx, 'u', REQ, 'en');
		expect(request.system).toMatch(/units of meaning/);
		const out = submit(ctx, 'u', generationId, 'test-model', STORY);
		expect(out.status).toBe('accepted');
		const id = (out as { textId: string }).textId;
		const text = ctx.db.prepare('SELECT * FROM texts WHERE id = ?').get(id) as Record<string, unknown>;
		expect(text.status).toBe('private');
		expect(text.created_day).toBe('1970-01-01');
		expect(Object.keys(text)).not.toContain('user_id');
		expect(String(text.body)).not.toContain('【');
		const vocab = ctx.db.prepare('SELECT word, pinyin, hsk FROM text_vocab WHERE text_id = ? AND word = ?').get(id, '辣椒');
		expect(vocab).toEqual({ word: '辣椒', pinyin: 'là jiāo', hsk: 5 });
		const names = ctx.db.prepare("SELECT word FROM text_tokens WHERE text_id = ? AND kind = 'name'").all(id) as { word: string }[];
		expect(names.map((n) => n.word)).toEqual(['小林', '小林']);
	});

	test('unknown words get a repair request naming the words and their sections', () => {
		const ctx = setup();
		const { generationId } = start(ctx, 'u', REQ, 'en');
		const bad = { ...STORY, sections: [...STORY.sections.slice(0, 5), '他忽然想起了一个很重要的约会，可是外面的天气实在太糟糕了。'] };
		const out = submit(ctx, 'u', generationId, 'm', bad);
		expect(out.status).toBe('repair');
		if (out.status !== 'repair') return;
		expect(out.problems.unknown.map((u) => u.word)).toContain('约会');
		expect(out.problems.unknown.find((u) => u.word === '约会')?.sections).toEqual([6]);
		expect(out.request.messages.at(-1)?.content).toMatch(/约会 \(section 6\)/);
		expect(out.request.messages).toHaveLength(3);
	});

	test('structure problems are repaired too: one translation per section', () => {
		const ctx = setup();
		const { generationId } = start(ctx, 'u', REQ, 'en');
		const out = submit(ctx, 'u', generationId, 'm', { ...STORY, translations: STORY.translations.slice(1) });
		expect(out.status).toBe('repair');
		if (out.status === 'repair') expect(out.problems.structure).toEqual(['6 sections but 5 translations']);
	});

	test('gives up after the last attempt, and only the owner can submit', () => {
		const ctx = setup();
		const { generationId } = start(ctx, 'u', REQ, 'en');
		expect(() => submit(ctx, 'v', generationId, 'm', STORY)).toThrow(/No such generation/);
		let out;
		for (let i = 0; i < MAX_ATTEMPTS; i++) out = submit(ctx, 'u', generationId, 'm', 'not json');
		expect(out?.status).toBe('failed');
		expect(() => submit(ctx, 'u', generationId, 'm', STORY)).toThrow(/finished/);
	});

	test('a reader with too few known words is told to connect Anki first', () => {
		const ctx = setup();
		expect(() => start(ctx, 'v', { ...REQ, listId: 'hsk2-1' }, 'en')).toThrow();
	});
});

describe('struggling words and the writing tools', () => {
	/** u keeps failing 牛肉 and 菜单 in Anki and keeps looking up 暖和. */
	function struggling(ctx: Context) {
		saveSnapshot(ctx.db, 'u', 'anki', [
			{ word: '牛肉', state: 'review', interval: 3, lapses: 4, fails: 3 },
			{ word: '菜单', state: 'review', interval: 3, lapses: 1, fails: 1 },
			{ word: '老板', state: 'review', interval: 40, lapses: 0, fails: 0 }
		], 500);
		for (let i = 0; i < 3; i++) recordEvent(ctx.db, 'u', '暖和', 'lookup', null, 900);
	}

	test('struggles rank Anki fails over lookups and find shared characters', () => {
		const ctx = setup();
		struggling(ctx);
		saveSnapshot(ctx.db, 'u', 'anki2', [{ word: '牛奶', state: 'review', interval: 3, lapses: 0, fails: 1 }], 500);
		const s = struggles(ctx.db, 'u', 1_000);
		expect(s.words.map((w) => [w.word, w.fails, w.lookups])).toEqual([
			['牛肉', 3, 0],
			['暖和', 0, 3],
			['牛奶', 1, 0],
			['菜单', 1, 0]
		]);
		expect(s.characters[0]).toEqual({ char: '牛', score: 8, words: ['牛肉', '牛奶'] });
	});

	test('the plan practises struggling words first, and focus says so in the prompt', () => {
		const ctx = setup();
		struggling(ctx);
		const { request, plan } = start(ctx, 'u', { ...REQ, focus: true }, 'en');
		expect(plan.practise.slice(0, 3)).toEqual(['牛肉', '暖和', '菜单']);
		expect(request.messages[0].content).toMatch(/keeps forgetting\. Use as many of these as fit naturally[^\n]*牛肉、暖和、菜单/);
	});

	test('a new word counts as used even when its parts are known', () => {
		const ctx = setup();
		markKnown(ctx.db, 'u', ['只', '是'], 0);
		const id = createList(ctx.db, 'u', 'Parts', [{ word: '只是' }, { word: '辣椒' }]);
		const { generationId } = start(ctx, 'u', { ...REQ, listId: id, target: 2, poolSize: 2 }, 'en');
		const r = runTool(ctx, 'u', generationId, 'check_text', { text: '面馆很小，只是很暖和。' }) as { new_words_used: { word: string }[] };
		expect(r.new_words_used.map((w) => w.word)).toEqual(['只是']);
	});

	test('tools answer from the reader’s words, only for their own unfinished generation', () => {
		const ctx = setup();
		struggling(ctx);
		const { generationId } = start(ctx, 'u', REQ, 'en');
		const s = runTool(ctx, 'u', generationId, 'struggling_words', { limit: 2 }) as { words: { word: string; pinyin: string; failed_in_anki_last_30_days: number }[] };
		expect(s.words.map((w) => w.word)).toEqual(['牛肉', '暖和']);
		expect(s.words[0]).toMatchObject({ pinyin: 'niú ròu', failed_in_anki_last_30_days: 3 });

		const c = runTool(ctx, 'u', generationId, 'check_text', { text: '【小林】吃了一碗牛肉面，没有带伞，可是他很着急，因为约会要迟到了。' }) as Record<string, unknown>;
		expect((c.not_in_learners_list as { word: string }[]).map((w) => w.word)).toEqual(expect.arrayContaining(['约会', '迟到']));
		expect(c.new_words_used).toEqual([{ word: '着急', count: 1 }]);
		expect(c.passes_word_checks).toBe(false);

		const k = runTool(ctx, 'u', generationId, 'known_words_with', { character: '牛' }) as { words: { word: string }[] };
		expect(k.words.map((w) => w.word)).toContain('牛肉');
		expect(runTool(ctx, 'u', generationId, 'lookup_word', { word: '辣椒' })).toMatchObject({ learner_knows: 'unknown', is_new_word: true, pinyin: 'là jiāo' });
		expect(runTool(ctx, 'u', generationId, 'nope', {})).toEqual({ error: 'No tool named nope' });

		expect(() => runTool(ctx, 'v', generationId, 'struggling_words', {})).toThrow(/No such generation/);
		submit(ctx, 'u', generationId, 'm', STORY);
		expect(() => runTool(ctx, 'u', generationId, 'struggling_words', {})).toThrow(/finished/);
	});
});

describe('model tool calls', () => {
	test('an OpenAI-style model calls a tool, gets the answer, then writes', async () => {
		const bodies: { messages: { role: string; content: string | null; tool_call_id?: string }[]; tools?: unknown[] }[] = [];
		const replies = [
			{ choices: [{ message: { content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'struggling_words', arguments: '{"limit":5}' } }] }, finish_reason: 'tool_calls' }] },
			{ choices: [{ message: { content: '{"title":"t"}' }, finish_reason: 'stop' }] }
		];
		const fakeFetch = (async (_url: string, init: { body: string }) => {
			bodies.push(JSON.parse(init.body));
			return new Response(JSON.stringify(replies[bodies.length - 1]));
		}) as unknown as typeof fetch;
		const calls: [string, unknown][] = [];
		const caller = openAiCompatibleCaller({ kind: 'openai-compatible', model: 'm' }, fakeFetch);
		const a = await caller({ system: 's', messages: [{ role: 'user', content: 'u' }], schema: {}, maxTokens: 10, tools: WRITER_TOOLS }, undefined, async (name, input) => {
			calls.push([name, input]);
			return { words: ['牛肉'] };
		});
		expect(calls).toEqual([['struggling_words', { limit: 5 }]]);
		expect(a.output).toEqual({ title: 't' });
		expect(bodies[0].tools).toHaveLength(WRITER_TOOLS.length);
		expect(bodies[1].messages.at(-1)).toEqual({ role: 'tool', tool_call_id: 'c1', content: '{"words":["牛肉"]}' });
	});

	test('without a tool runner, no tools are offered', async () => {
		let sent: { tools?: unknown } = {};
		const fakeFetch = (async (_url: string, init: { body: string }) => {
			sent = JSON.parse(init.body);
			return new Response(JSON.stringify({ choices: [{ message: { content: 'hi' } }] }));
		}) as unknown as typeof fetch;
		await openAiCompatibleCaller({ kind: 'openai-compatible', model: 'm' }, fakeFetch)({ system: 's', messages: [], maxTokens: 10, tools: WRITER_TOOLS });
		expect(sent.tools).toBeUndefined();
	});
});

describe('glosses for the writer', () => {
	test('"variant of" and "surname" glosses are replaced from the dictionary', () => {
		const g = usefulGloss(dict, '白', 'surname Bai');
		expect(g).toBeTruthy();
		expect(g).not.toMatch(/surname|variant/);
		expect(usefulGloss(dict, '岸', 'variant of 岸')).not.toMatch(/variant/);
		expect(usefulGloss(dict, '面馆', 'noodle shop')).toBe('noodle shop');
	});
});

describe('dictionary split', () => {
	test('a token the dictionary lacks splits into the fewest words it has', () => {
		expect(dict.split('五张')).toEqual(['五', '张']);
		expect(dict.split('一个五十多岁')).toEqual(['一个', '五十', '多', '岁']);
	});
});
