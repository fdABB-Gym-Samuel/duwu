import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createApp, setApp, type App } from '../lib/server/app';
import { openDb } from '../lib/server/db';
import { loadConfig } from '../lib/server/config';
import { seedStarterTexts } from '../lib/server/starter';
import { library } from '../lib/server/texts/library';
import { createSession, type User, getUser } from '../lib/server/auth';
import { GET as health } from './healthz/+server';
import { GET as sourcesGet, POST as sourcesPost } from './api/sources/+server';
import { GET as listsGet } from './api/lists/+server';
import { POST as wordsPost } from './api/words/[action]/+server';
import { GET as authGet, POST as authPost } from './api/auth/[action]/+server';
import { POST as generatePost } from './api/generate/+server';
import { PATCH as mePatch } from './api/me/+server';

let app: App;
let user: User;

beforeAll(() => {
	const config = loadConfig({ ORIGIN: 'https://duwu.example', DUWU_SECRET_KEY: 'k', DUWU_ALLOW_PRIVATE_ADDRESSES: '1' });
	app = createApp({ db: openDb(':memory:'), config, reviewer: null });
	setApp(app);
	app.db.prepare("INSERT INTO users (id, name, created_at, is_admin) VALUES ('u', 'U', 0, 1)").run();
	createSession(app.db, 'u');
	user = getUser(app.db, 'u')!;
});
afterAll(() => setApp(null));

const post = (body: unknown) => new Request('https://duwu.example/x', { method: 'POST', body: JSON.stringify(body) });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ev = (o: Record<string, unknown>) => ({ locals: { user: null }, params: {}, url: new URL('https://duwu.example/x'), ...o }) as any;

describe('routes', () => {
	test('library limits come from the environment', () => {
		const base = { ORIGIN: 'https://duwu.example', DUWU_SECRET_KEY: 'k' };
		expect(loadConfig(base).library).toEqual({ unreviewed: true, reviewsPerDay: 50, reviewsPerUserPerDay: 3, sharesPerUserPerDay: 20 });
		expect(loadConfig({ ...base, DUWU_UNREVIEWED: '0', DUWU_REVIEWS_PER_DAY: '5' }).library).toMatchObject({ unreviewed: false, reviewsPerDay: 5 });
		expect(() => loadConfig({ ...base, DUWU_REVIEWS_PER_USER: 'lots' })).toThrow(/whole number/);
	});

	test('a new library starts with the sample texts, once', () => {
		const n = seedStarterTexts(app);
		expect(n).toBeGreaterThan(10);
		expect(seedStarterTexts(app)).toBe(0);
		const texts = library(app.db, 'u', { limit: 1000 });
		expect(texts).toHaveLength(n);
		expect(texts.every((t) => t.reviewed)).toBe(true);
		app.db.prepare("UPDATE texts SET status = 'removed'").run();
	});

	test('health', async () => {
		expect(await health().text()).toBe('ok');
	});

	test('signed-out requests are refused', async () => {
		const r = await sourcesGet(ev({}));
		expect(r.status).toBe(401);
		expect(await r.json()).toEqual({ error: 'Sign in first' });
	});

	test('me says whether sign-up needs an invite', async () => {
		const r = await authGet(ev({ params: { action: 'me' } }));
		expect(await r.json()).toMatchObject({ user: null, signupNeedsInvite: true });
	});

	test('built-in lists are seeded, and "I know HSK 1" marks them', async () => {
		const lists = (await (await listsGet(ev({ locals: { user } }))).json()).lists as { id: string; size: number }[];
		const hsk1 = lists.find((l) => l.id === 'hsk2-1')!;
		expect(hsk1.size).toBeGreaterThan(100);
		const r = await wordsPost(ev({ locals: { user }, params: { action: 'know-list' }, request: post({ listId: 'hsk2-1' }) }));
		expect((await r.json()).marked).toBe(hsk1.size);
	});

	test('a word lookup returns entries with tone marks', async () => {
		const r = await wordsPost(ev({ locals: { user }, params: { action: 'lookup' }, request: post({ word: '辣椒' }) }));
		const b = await r.json();
		expect(b.entries[0].pinyinMarks).toBe('là jiāo');
	});

	test('generate returns a model request for the browser', async () => {
		const r = await generatePost(ev({ locals: { user }, request: post({ genre: 'mystery', length: 'short', listId: 'hsk2-2', target: 3, poolSize: 12 }) }));
		const b = await r.json();
		expect(r.status).toBe(200);
		expect(b.plan.pool).toHaveLength(12);
		expect(b.request.schema.required).toContain('sections');
		const bad = await generatePost(ev({ locals: { user }, request: post({ genre: 'nope', length: 'short', listId: 'hsk2-2' }) }));
		expect(bad.status).toBe(400);
	});

	test('sources: a local AnkiConnect is added without the server calling it', async () => {
		const r = await sourcesPost(ev({ locals: { user }, request: post({ kind: 'ankiconnect-local' }) }));
		expect(r.status).toBe(201);
		expect((await r.json()).source.config.url).toBe('http://localhost:8765');
	});

	test('settings are validated', async () => {
		expect((await mePatch(ev({ locals: { user }, request: post({ settings: { targetCoverage: 0.5 } }) }))).status).toBe(400);
		expect((await mePatch(ev({ locals: { user }, request: post({ language: 'sv' }) }))).status).toBe(200);
	});

	test('admins create invites', async () => {
		const r = await authPost(ev({ locals: { user }, params: { action: 'invite' }, request: post({}), cookies: {} }));
		expect((await r.json()).code).toMatch(/^[\w-]{8}$/);
	});

	test('sign up and sign in with email and password set the session cookie', async () => {
		const set: string[] = [];
		const cookies = { set: (name: string, value: string) => set.push(`${name}=${value}`), get: () => undefined };
		const { code } = await (await authPost(ev({ locals: { user }, params: { action: 'invite' }, request: post({}), cookies }))).json();
		const reg = await authPost(ev({ params: { action: 'password-register' }, request: post({ name: 'Pat', email: 'pat@example.com', password: 'a long password', invite: code }), cookies }));
		expect(reg.status).toBe(200);
		expect((await reg.json()).recoveryCodes).toHaveLength(10);
		const bad = await authPost(ev({ params: { action: 'password-login' }, request: post({ email: 'pat@example.com', password: 'nope' }), cookies }));
		expect(bad.status).toBe(401);
		const ok = await authPost(ev({ params: { action: 'password-login' }, request: post({ email: 'pat@example.com', password: 'a long password' }), cookies }));
		expect((await ok.json()).user).toMatchObject({ name: 'Pat', email: 'pat@example.com' });
		expect(set).toHaveLength(2);
		expect(set.every((c) => c.startsWith('duwu_session='))).toBe(true);
	});
});
