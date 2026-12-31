import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from './db';
import * as auth from './auth';
import { Dictionary } from './text/dictionary';
import { initSegmenter } from './text/segment';
import { markKnown } from './learner/knowledge';
import { addSource, checkAddress, inspectSource, listSources, receiveRows, refreshSource, SourceError, type SourceEnv } from './learner/sources';
import { createList } from './lists';
import { start, startChapter, submit } from './generate/service';
import { finish, readText, saveGrammar, saveProgress, shelf, TextError } from './texts/read';
import { adminDecide, library, passes, reportText, requestReview, reviewPending, reviewsLeft, shareText } from './texts/library';
import { DEFAULT_LIBRARY_LIMITS } from './config';
import type { Caller } from '../generate/providers';
import type { ReviewResult } from '../generate/schema';

let dict: Dictionary;
beforeAll(() => {
	dict = Dictionary.load();
	initSegmenter(dict);
});

const CFG: auth.AuthConfig = { origin: 'https://duwu.example', rpId: 'duwu.example', rpName: 'duwu', openSignup: false };

/** Stand-ins for a real authenticator. */
let creds = 0;
const VERIFY: auth.Verifiers = {
	registration: (async () => ({
		verified: true,
		registrationInfo: { credential: { id: creds++ === 0 ? 'cred-1' : `cred-x${creds}`, publicKey: new Uint8Array([1, 2, 3]), counter: 0, transports: ['internal'] } }
	})) as never,
	authentication: (async () => ({ verified: true, authenticationInfo: { newCounter: 5 } })) as never
};
const REG = {} as never;

async function signUp(db: ReturnType<typeof openDb>, name: string, invite?: string, now = 1000) {
	const { challengeId } = await auth.registrationOptions(db, CFG, name, invite, now);
	return auth.register(db, CFG, challengeId, REG, now, VERIFY);
}

describe('auth', () => {
	beforeEach(() => {
		creds = 0;
	});

	test('the first account is the admin; others need a single-use invite', async () => {
		const db = openDb(':memory:');
		const admin = await signUp(db, 'Sam');
		expect(admin.user.isAdmin).toBe(true);
		expect(admin.recoveryCodes).toHaveLength(10);
		await expect(auth.registrationOptions(db, CFG, 'Bo', undefined)).rejects.toThrow(/invite/);
		const code = auth.createInvite(db);
		const bo = await signUp(db, 'Bo', code);
		expect(bo.user.isAdmin).toBe(false);
		await expect(auth.registrationOptions(db, CFG, 'Cy', code)).rejects.toThrow(/invite/);
	});

	test('two sign-ups racing for one invite: only one gets in', async () => {
		const db = openDb(':memory:');
		await signUp(db, 'Sam');
		const code = auth.createInvite(db);
		const a = await auth.registrationOptions(db, CFG, 'A', code, 1000);
		const b = await auth.registrationOptions(db, CFG, 'B', code, 1000);
		await auth.register(db, CFG, a.challengeId, REG, 1000, VERIFY);
		const verifyOther = { ...VERIFY, registration: (async () => ({ verified: true, registrationInfo: { credential: { id: 'cred-2', publicKey: new Uint8Array([4]), counter: 0 } } })) as never };
		await expect(auth.register(db, CFG, b.challengeId, REG, 1000, verifyOther)).rejects.toThrow(/used/);
		expect((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBe(2);
	});

	test('sessions: sign in, expiry, sign out; challenges are single-use and expire', async () => {
		const db = openDb(':memory:');
		const { session } = await signUp(db, 'Sam');
		expect(auth.sessionUser(db, session, 2000)?.name).toBe('Sam');
		expect(auth.sessionUser(db, 'forged', 2000)).toBeNull();
		const opts = await auth.loginOptions(db, CFG, 3000);
		const r = await auth.login(db, CFG, opts.challengeId, { id: 'cred-1' } as never, 3000, VERIFY);
		expect(r.user.name).toBe('Sam');
		expect((db.prepare('SELECT counter FROM passkeys').get() as { counter: number }).counter).toBe(5);
		await expect(auth.login(db, CFG, opts.challengeId, { id: 'cred-1' } as never, 3000, VERIFY)).rejects.toThrow(/too long/);
		const late = await auth.loginOptions(db, CFG, 3000);
		await expect(auth.login(db, CFG, late.challengeId, { id: 'cred-1' } as never, 3000 + 10 * 60_000, VERIFY)).rejects.toThrow(/too long/);
		expect(auth.sessionUser(db, r.session, 3000 + 31 * 86_400_000)).toBeNull();
		auth.endSession(db, session);
		expect(auth.sessionUser(db, session, 2000)).toBeNull();
	});

	test('a recovery code works once', async () => {
		const db = openDb(':memory:');
		const { recoveryCodes } = await signUp(db, 'Sam');
		expect(auth.recover(db, recoveryCodes[3].toUpperCase()).user.name).toBe('Sam');
		expect(() => auth.recover(db, recoveryCodes[3])).toThrow(/not valid/);
	});

	test('email and password: sign up, sign in, wrong guesses lock the email for a while', async () => {
		const db = openDb(':memory:');
		const sam = await auth.registerWithPassword(db, CFG, { name: 'Sam', email: ' Sam@Example.com ', password: 'correct horse' }, 1000);
		expect(sam.user).toMatchObject({ isAdmin: true, email: 'sam@example.com' });
		expect(sam.recoveryCodes).toHaveLength(10);
		expect((db.prepare('SELECT password_hash FROM users').get() as { password_hash: string }).password_hash).toMatch(/^scrypt\$/);
		// The second account needs an invite, a fresh email, a real address and a long enough password.
		await expect(auth.registerWithPassword(db, CFG, { name: 'Bo', email: 'bo@example.com', password: 'longenough' })).rejects.toThrow(/invite/);
		const code = auth.createInvite(db);
		await expect(auth.registerWithPassword(db, CFG, { name: 'Bo', email: 'SAM@example.com', password: 'longenough', invite: code })).rejects.toThrow(/already/);
		await expect(auth.registerWithPassword(db, CFG, { name: 'Bo', email: 'bo', password: 'longenough', invite: code })).rejects.toThrow(/email address/);
		await expect(auth.registerWithPassword(db, CFG, { name: 'Bo', email: 'bo@example.com', password: 'short', invite: code })).rejects.toThrow(/at least 8/);
		// The invite survives the failed attempts.
		expect((await auth.registerWithPassword(db, CFG, { name: 'Bo', email: 'bo@example.com', password: 'longenough', invite: code })).user.isAdmin).toBe(false);

		expect((await auth.loginWithPassword(db, 'SAM@example.com', 'correct horse', 2000)).user.name).toBe('Sam');
		await expect(auth.loginWithPassword(db, 'nobody@example.com', 'correct horse', 2000)).rejects.toThrow(/Wrong email or password/);
		for (let i = 0; i < 5; i++) await expect(auth.loginWithPassword(db, 'sam@example.com', 'wrong', 3000)).rejects.toThrow(/Wrong/);
		await expect(auth.loginWithPassword(db, 'sam@example.com', 'correct horse', 3000)).rejects.toThrow(/Too many/);
		expect((await auth.loginWithPassword(db, 'sam@example.com', 'correct horse', 3000 + 15 * 60_000)).user.name).toBe('Sam');
	});

	test('a recovery code lets you set a new password, which signs out other sessions', async () => {
		const db = openDb(':memory:');
		const { recoveryCodes, session: old } = await auth.registerWithPassword(db, CFG, { name: 'Sam', email: 'sam@example.com', password: 'forgotten one' }, 1000);
		const { user, session } = auth.recover(db, recoveryCodes[0], 2000);
		await auth.setPassword(db, user, { email: 'sam@example.com', password: 'remembered one' }, session);
		expect(auth.sessionUser(db, session, 2000)?.name).toBe('Sam');
		expect(auth.sessionUser(db, old, 2000)).toBeNull();
		await expect(auth.loginWithPassword(db, 'sam@example.com', 'forgotten one', 2000)).rejects.toThrow(/Wrong/);
		expect((await auth.loginWithPassword(db, 'sam@example.com', 'remembered one', 2000)).user.name).toBe('Sam');
		// Without a passkey, the password is the only way in, so it stays.
		expect(() => auth.removePassword(db, user)).toThrow(/passkey first/);
	});

	test('a passkey account can add a password, and drop it again', async () => {
		const db = openDb(':memory:');
		const { user, session } = await signUp(db, 'Sam');
		expect(user.email).toBeNull();
		await expect(auth.loginWithPassword(db, 'sam@example.com', 'a password', 2000)).rejects.toThrow(/Wrong/);
		expect((await auth.setPassword(db, user, { email: 'sam@example.com', password: 'a password' }, session)).email).toBe('sam@example.com');
		expect((await auth.loginWithPassword(db, 'sam@example.com', 'a password', 2000)).user.id).toBe(user.id);
		expect(auth.removePassword(db, user).email).toBeNull();
		await expect(auth.loginWithPassword(db, 'sam@example.com', 'a password', 2000)).rejects.toThrow(/Wrong/);
	});

	test('older databases gain the email and password columns', () => {
		const dir = mkdtempSync(join(tmpdir(), 'duwu-'));
		const path = join(dir, 'old.db');
		const old = openDb(path);
		old.exec('DROP INDEX users_email; ALTER TABLE users DROP COLUMN email; ALTER TABLE users DROP COLUMN password_hash');
		old.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 0)").run();
		old.close();
		const db = openDb(path);
		expect(auth.getUser(db, 'u')?.email).toBeNull();
	});
});

function fakeAnkiConnect(): typeof fetch {
	return (async (_url: string, init: RequestInit) => {
		const req = JSON.parse(String(init.body));
		const result =
			req.action === 'version'
				? 6
				: req.action === 'deckNames'
					? ['Chinese', 'Default']
					: req.action === 'findCards'
						? [1, 2]
						: req.action === 'cardsInfo'
							? req.params.cards.map((id: number) => ({
									cardId: id,
									note: id,
									deckName: 'Chinese',
									modelName: 'Basic',
									fields: { Front: { value: id === 1 ? '辣椒' : '面馆', order: 0 }, Back: { value: '', order: 1 } },
									type: 2,
									queue: 2,
									interval: 30,
									lapses: 0
								}))
							: null;
		return new Response(JSON.stringify({ result, error: null }));
	}) as typeof fetch;
}

describe('sources', () => {
	function env(over: Partial<SourceEnv> = {}): SourceEnv {
		const db = openDb(':memory:');
		db.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 0), ('v', 'V', 0)").run();
		return { db, secretKey: 'k', collectionsDir: mkdtempSync(join(tmpdir(), 'duwu-col-')), allowPrivate: true, fetch: fakeAnkiConnect(), now: () => 5000, ...over };
	}

	test('the server refuses private addresses unless allowed', async () => {
		await expect(checkAddress('http://127.0.0.1:8765', false)).rejects.toThrow(/private/);
		await expect(checkAddress('http://192.168.1.4:8765', false)).rejects.toThrow(/private/);
		await expect(checkAddress('http://[::1]:8765', false)).rejects.toThrow(/private/);
		await expect(checkAddress('file:///etc/passwd', false)).rejects.toThrow(/https/);
		await expect(checkAddress('http://127.0.0.1:8765', true)).resolves.toBeInstanceOf(URL);
	});

	test('a remote AnkiConnect: key sealed, inspected and read by the server', async () => {
		const e = env();
		const s = await addSource(e, 'u', { kind: 'ankiconnect-remote', url: 'http://10.0.0.2:8765', key: 'secret-key' });
		expect(s.hasSecret).toBe(true);
		expect(JSON.stringify(e.db.prepare('SELECT * FROM anki_sources').all())).not.toContain('secret-key');
		expect((await inspectSource(e, 'u', s.id)).decks.map((d) => d.name)).toEqual(['Chinese', 'Default']);
		await expect(refreshSource(e, 'u', s.id)).rejects.toThrow(/Choose decks/);
		e.db.prepare('UPDATE anki_sources SET config_json = ? WHERE id = ?').run(JSON.stringify({ url: 'http://10.0.0.2:8765/', mapping: { decks: ['Chinese'], wordField: 'Front' } }), s.id);
		expect((await refreshSource(e, 'u', s.id)).words).toBe(2);
		// Another user can't touch it.
		await expect(refreshSource(e, 'v', s.id)).rejects.toBeInstanceOf(SourceError);
	});

	test('rows from the browser are cleaned', () => {
		const e = env();
		const id = 'local';
		e.db.prepare("INSERT INTO anki_sources (id, user_id, kind, config_json) VALUES ('local', 'u', 'ankiconnect-local', '{}')").run();
		const s = receiveRows(e, 'u', id, [
			{ word: '辣椒', state: 'review', interval: 40, lapses: 0 },
			{ word: '<script>', state: 'review', interval: 1, lapses: 0 },
			{ word: '面馆', state: 'bogus', interval: 1, lapses: 0 }
		]);
		expect(s.words).toBe(1);
		expect(listSources(e.db, 'u')).toHaveLength(1);
		expect(() => receiveRows(e, 'v', id, [])).toThrow(SourceError);
	});
});

// ---- Reading and the library ------------------------------------------------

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

function world() {
	const db = openDb(':memory:');
	db.prepare("INSERT INTO users (id, name, created_at) VALUES ('u', 'U', 0), ('v', 'V', 0)").run();
	markKnown(db, 'u', KNOWN, 0);
	markKnown(db, 'v', KNOWN.slice(0, 60), 0);
	const listId = createList(db, 'u', 'Next', [{ word: '辣椒' }, { word: '着急' }]);
	const ctx = { db, dict, hsk: new Map<string, number>(), now: () => 1000 };
	const write = () => {
		const { generationId } = start(ctx, 'u', { genre: 'slice of life', length: 'short', listId, target: 2, poolSize: 2 }, 'en');
		const out = submit(ctx, 'u', generationId, 'm', STORY);
		if (out.status !== 'accepted') throw new Error('setup failed');
		return out.textId;
	};
	return { db, ctx, listId, textId: write(), write };
}

const GOOD: ReviewResult = {
	natural: 5,
	grammatical: 5,
	coherent: 4,
	errors: [],
	genre: 'slice of life',
	topics: ['Food', 'weather'],
	flags: { sexual: 'none', violence: 'none', language: 'none', drugs: 'none', self_harm: 'none', disturbing: 'none' }
};

function reviewer(review: ReviewResult): Caller {
	return async (req) => {
		if (req.schemaName === 'review') return { output: review, text: '', model: 'reviewer' };
		return { output: { notes: [{ pattern: '越来越 + adj.', meaning: 'more and more', example: '雨声越来越大', explanation: '…' }] }, text: '', model: 'reviewer' };
	};
}

describe('reading', () => {
	test('a private text is the generator’s alone; levels are per reader', () => {
		const { db, textId } = world();
		const t = readText(db, 'u', textId);
		expect(t.mine).toBe(true);
		expect(t.sections).toHaveLength(6);
		expect(t.sections[0].translation).toBe('It started to rain.');
		expect(t.tokens.find((k) => k.text === '辣椒')?.level).toBe('unknown');
		expect(t.tokens.find((k) => k.text === '面馆')?.level).toBe('known');
		expect(() => readText(db, 'v', textId)).toThrow(TextError);
	});

	test('progress, finishing moves difficulty once, grammar notes once', () => {
		const { db, textId } = world();
		saveProgress(db, 'u', textId, { position: 40, seconds: 90, lookups: 1 }, 2000);
		expect(readText(db, 'u', textId).reading?.position).toBe(40);
		expect(finish(db, 'u', textId, 'easy', 3000).targetCoverage).toBe(0.955);
		expect(finish(db, 'u', textId, 'easy', 4000).targetCoverage).toBe(0.955);
		saveGrammar(db, 'u', textId, { notes: [{ pattern: 'p', meaning: 'm', example: 'e', explanation: 'x' }] }, 'm');
		expect(() => saveGrammar(db, 'u', textId, { notes: [] }, 'm')).toThrow(/already/);
		expect(shelf(db, 'u')).toMatchObject([{ id: textId, mine: true, finished: true }]);
	});
});

describe('library', () => {
	test('share → host review → public, tagged, with no author; others see their own coverage', async () => {
		const { db, textId } = world();
		expect(library(db, 'v')).toEqual([]);
		shareText(db, 'u', textId, { review: true });
		expect(() => shareText(db, 'u', textId)).toThrow(/already/);
		expect(await reviewPending(db, reviewer(GOOD))).toBe(1);
		const [entry] = library(db, 'v');
		expect(entry).toMatchObject({ id: textId, genre: 'slice of life', topics: ['food', 'weather'], reviewed: true });
		expect(entry.coverage).toBeLessThan(library(db, 'u')[0].coverage);
		const t = readText(db, 'v', textId);
		expect(t.mine).toBe(false);
		expect(t.grammar?.[0].pattern).toBe('越来越 + adj.');
		expect(JSON.stringify(t)).not.toContain('"u"');
	});

	test('a poor review is rejected; strong content is hidden unless allowed', async () => {
		expect(passes({ ...GOOD, natural: 2 })).toBe(false);
		const { db, textId } = world();
		shareText(db, 'u', textId, { review: true });
		await reviewPending(db, reviewer({ ...GOOD, flags: { ...GOOD.flags, violence: 'strong' } }));
		expect(library(db, 'v')).toEqual([]);
		expect(library(db, 'v', { allowStrong: ['violence'] })).toHaveLength(1);
		expect(library(db, 'v', { allowStrong: ['violence'], hide: ['violence'] })).toHaveLength(0);
	});

	test('a shared text goes onto the unreviewed shelf at once, costing nothing, and moves up after a review', async () => {
		const { db, textId } = world();
		let calls = 0;
		const counting: Caller = async (req) => (calls++, reviewer(GOOD)(req));
		shareText(db, 'u', textId);
		expect(await reviewPending(db, counting)).toBe(0);
		expect(calls).toBe(0);
		expect(library(db, 'v')).toMatchObject([{ id: textId, reviewed: false, genre: 'slice of life' }]);
		expect(library(db, 'v', { unreviewed: false })).toEqual([]);
		// Any reader may write an unreviewed text's grammar notes with their own model.
		expect(readText(db, 'v', textId).canWriteGrammar).toBe(true);
		requestReview(db, 'u', textId);
		expect(() => requestReview(db, 'u', textId)).toThrow(/already waiting/);
		expect(() => requestReview(db, 'v', textId)).toThrow(/No such text/);
		await reviewPending(db, counting);
		expect(library(db, 'v', { unreviewed: false })).toMatchObject([{ id: textId, reviewed: true }]);
		expect(readText(db, 'v', textId).canWriteGrammar).toBe(false);
		expect(() => saveGrammar(db, 'v', textId, { notes: [] }, 'm')).toThrow();
	});

	test('limits: shares and reviews per reader, and reviews per day for everyone', async () => {
		const { db, write } = world();
		const limits = { ...DEFAULT_LIBRARY_LIMITS, sharesPerUserPerDay: 3, reviewsPerUserPerDay: 2, reviewsPerDay: 1 };
		const now = 10 * 86_400_000;
		const [a, b, c, d] = [write(), write(), write(), write()];
		shareText(db, 'u', a, { review: true }, limits, now);
		shareText(db, 'u', b, { review: true }, limits, now);
		expect(() => shareText(db, 'u', c, { review: true }, limits, now)).toThrow(/2 reviews a day/);
		shareText(db, 'u', c, {}, limits, now);
		expect(() => shareText(db, 'u', d, {}, limits, now)).toThrow(/3 texts a day/);
		expect(() => requestReview(db, 'u', c, limits, now)).toThrow(/2 reviews a day/);
		// One review a day for the whole library: the second waits for tomorrow.
		expect(await reviewPending(db, reviewer(GOOD), () => {}, limits, () => now)).toBe(1);
		expect(reviewsLeft(db, limits, now)).toBe(0);
		expect(await reviewPending(db, reviewer(GOOD), () => {}, limits, () => now + 1000)).toBe(0);
		expect(await reviewPending(db, reviewer(GOOD), () => {}, limits, () => now + 86_400_001)).toBe(1);
		expect(library(db, 'v', { unreviewed: false })).toHaveLength(2);
		// The next day the reader can share and ask again.
		shareText(db, 'u', d, {}, limits, now + 86_400_001);
		requestReview(db, 'u', c, limits, now + 86_400_001);
	});

	test('a host without the unreviewed shelf: shared texts wait, hidden, for review', async () => {
		const { db, textId } = world();
		const limits = { ...DEFAULT_LIBRARY_LIMITS, unreviewed: false };
		expect(shareText(db, 'u', textId, {}, limits)).toEqual({ status: 'reviewing', review: true });
		expect(library(db, 'v')).toEqual([]);
		await reviewPending(db, reviewer(GOOD), () => {}, limits);
		expect(library(db, 'v')).toMatchObject([{ id: textId, reviewed: true }]);
	});

	test('reports send a text back to the admin', async () => {
		const { db, textId } = world();
		shareText(db, 'u', textId, { review: true });
		await reviewPending(db, reviewer(GOOD));
		for (const id of ['a', 'b', 'c']) {
			db.prepare('INSERT INTO users (id, name, created_at) VALUES (?, ?, 0)').run(id, id);
			reportText(db, id, textId, 'wrong');
		}
		expect(library(db, 'v')).toEqual([]);
		adminDecide(db, textId, 'public');
		expect(library(db, 'v')).toHaveLength(1);
	});
});

describe('stories in chapters', () => {
	test('chapter 1 plans the story; later chapters get the plan, the story so far and its new words back', () => {
		const { db, ctx, listId } = world();
		const first = start(ctx, 'u', { genre: 'mystery', length: 'short', listId, target: 2, poolSize: 2, chapters: 2 }, 'en');
		expect(first.request.messages[0].content).toContain('chapter 1 of a story in 2 chapters');
		// Chapter 1 without the story plan goes back for repair.
		const missing = submit(ctx, 'u', first.generationId, 'm', STORY);
		expect(missing.status).toBe('repair');
		expect(JSON.stringify(missing)).toContain('story_plan must plan the whole story');
		const one = submit(ctx, 'u', first.generationId, 'm', { ...STORY, outline: ['rain', 'noodles'], story_plan: ['他躲雨。', '他认出了老板。'] });
		if (one.status !== 'accepted') throw new Error(JSON.stringify(one));
		expect(readText(db, 'u', one.textId).story).toMatchObject({ chapter: 1, of: 2, prev: null, next: null, canContinue: true });

		const second = startChapter(ctx, 'u', readText(db, 'u', one.textId).story!.seriesId!);
		const msg = second.request.messages[0].content;
		expect(msg).toContain('chapter 2 of a story in 2 chapters');
		expect(msg).toContain('他认出了老板。');
		expect(msg).toContain('第1章 雨天的面馆');
		expect(msg).toContain('(Its outline: rain / noodles)');
		expect(msg).toContain('last chapter');
		// The new words of chapter 1 count as seen now, and come back.
		expect(second.plan.recycled).toEqual(expect.arrayContaining(['辣椒']));
		expect(second.plan.pool).toEqual([]);
		const two = submit(ctx, 'u', second.generationId, 'm', { ...STORY, title: '老板', outline: [], story_plan: [] });
		if (two.status !== 'accepted') throw new Error(JSON.stringify(two));
		expect(readText(db, 'u', two.textId).story).toMatchObject({ chapter: 2, of: 2, prev: one.textId, canContinue: false });
		expect(readText(db, 'u', one.textId).story).toMatchObject({ next: two.textId, canContinue: false });
		expect(() => startChapter(ctx, 'u', readText(db, 'u', one.textId).story!.seriesId!)).toThrow(/finished/);
		expect(() => startChapter(ctx, 'v', readText(db, 'u', one.textId).story!.seriesId!)).toThrow(/No such story/);
	});
});
