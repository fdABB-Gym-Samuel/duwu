import type { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { config as loadConfig, type Config } from './config';
import { openDb } from './db';
import { Dictionary } from './text/dictionary';
import { initSegmenter } from './text/segment';
import { hskLevelMap } from './text/hsk';
import { seedBuiltinLists } from './lists';
import { SESSION_COOKIE, sessionUser, type AuthConfig } from './auth';
import type { SourceEnv } from './learner/sources';
import { anthropicCaller, type Caller } from '../generate/providers';
import { reviewPending } from './texts/library';
import { seedStarterTexts } from './starter';

export interface AppDeps {
	db: DatabaseSync;
	config: Config;
	now?: () => number;
	fetch?: typeof fetch;
}

export function createApp({ db, config, now = Date.now, fetch: f = globalThis.fetch, reviewer }: AppDeps & { reviewer?: Caller | null }) {
	const dict = Dictionary.load();
	initSegmenter(dict);
	const hsk = hskLevelMap();
	seedBuiltinLists(db);
	const auth: AuthConfig = { origin: config.origin, rpId: config.rpId, rpName: config.rpName, openSignup: config.openSignup };
	const sources: SourceEnv = {
		db,
		secretKey: config.secretKey,
		collectionsDir: config.collectionsDir,
		allowPrivate: config.allowPrivateAddresses,
		fetch: f,
		now
	};
	// The host's review model (off without a key: the admin approves by hand).
	const call: Caller | null =
		reviewer !== undefined
			? reviewer
			: config.review.apiKey
				? anthropicCaller({ kind: 'anthropic', model: config.review.model, apiKey: config.review.apiKey }, { browser: false })
				: null;
	let reviewing: Promise<number> | null = null;
	/** Starts reviewing waiting texts in the background (one run at a time). */
	const review = (): Promise<number> | null => {
		if (!call) return null;
		reviewing ??= reviewPending(db, call, console.error, config.library, now).finally(() => (reviewing = null));
		return reviewing;
	};
	return { db, config, dict, hsk, auth, sources, review, hasReviewer: call !== null, now, fetch: f };
}

export type App = ReturnType<typeof createApp>;

let singleton: App | null = null;

export function getApp(): App {
	if (!singleton) {
		const config = loadConfig();
		mkdirSync(config.collectionsDir, { recursive: true });
		singleton = createApp({ db: openDb(config.dbPath), config });
		// The dev server seeds its own (with the unreviewed shelf), see dev-seed.
		if (config.starterTexts && !process.env.DUWU_DEV_SEED) seedStarterTexts(singleton);
		// Reviews left over when the daily limit ran out run once there is room again.
		setInterval(() => singleton?.review(), 60 * 60 * 1000).unref();
		singleton.review();
	}
	return singleton;
}

/** Test seam: replace (or clear) the singleton. */
export function setApp(app: App | null): void {
	singleton = app;
}

export function userFromCookie(app: App, cookie: string | undefined) {
	return sessionUser(app.db, cookie, app.now());
}

export { SESSION_COOKIE };
