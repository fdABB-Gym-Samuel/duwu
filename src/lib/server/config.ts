import { existsSync } from 'node:fs';

export interface Config {
	origin: string;
	rpId: string;
	rpName: string;
	/** Seals stored secrets (sync keys, remote AnkiConnect keys). */
	secretKey: string;
	dbPath: string;
	openSignup: boolean;
	/** Let the server call private and loopback addresses (remote AnkiConnect, sync servers on a LAN). */
	allowPrivateAddresses: boolean;
	/** Where duwu keeps its copies of users' collections from sync servers. */
	collectionsDir: string;
	/** The host's review of texts before they enter the library. Off without a key. */
	review: { apiKey: string | null; model: string };
	/** What the library lets readers share, and how much review the host pays for. */
	library: LibraryLimits;
	/** Start an empty library with the sample texts. */
	starterTexts: boolean;
}

export interface LibraryLimits {
	/** Shared texts go public at once on an "unreviewed" shelf; off: every shared text waits for review. */
	unreviewed: boolean;
	/** Reviews the host's model runs in any 24 hours, for everyone together. */
	reviewsPerDay: number;
	/** Reviews one reader can ask for in 24 hours. */
	reviewsPerUserPerDay: number;
	/** Texts one reader can share in 24 hours. */
	sharesPerUserPerDay: number;
}

export const DEFAULT_LIBRARY_LIMITS: LibraryLimits = { unreviewed: true, reviewsPerDay: 50, reviewsPerUserPerDay: 3, sharesPerUserPerDay: 20 };

/** Pure: builds config from an env map. Throws a clear error for missing required vars. */
export function loadConfig(env: Record<string, string | undefined>): Config {
	const required = (name: string): string => {
		const v = env[name];
		if (!v) throw new Error(`Missing required environment variable ${name}`);
		return v;
	};
	const count = (name: string, fallback: number) => {
		const v = env[name];
		if (v === undefined || v === '') return fallback;
		const n = Number(v);
		if (!Number.isInteger(n) || n < 0) throw new Error(`${name} must be a whole number`);
		return n;
	};
	const origin = required('ORIGIN').replace(/\/$/, '');
	const dataDir = env.DUWU_STATE_DIR || '.';
	return {
		origin,
		rpId: new URL(origin).hostname,
		rpName: env.DUWU_NAME || 'duwu',
		secretKey: required('DUWU_SECRET_KEY'),
		dbPath: env.DATABASE_PATH || `${dataDir}/duwu.db`,
		openSignup: env.DUWU_OPEN_SIGNUP === '1' || env.DUWU_OPEN_SIGNUP === 'true',
		allowPrivateAddresses: env.DUWU_ALLOW_PRIVATE_ADDRESSES === '1' || env.DUWU_ALLOW_PRIVATE_ADDRESSES === 'true',
		collectionsDir: env.DUWU_COLLECTIONS_DIR || `${dataDir}/collections`,
		review: { apiKey: env.ANTHROPIC_API_KEY || null, model: env.DUWU_REVIEW_MODEL || 'claude-opus-5-5' },
		starterTexts: !['0', 'false'].includes(env.DUWU_STARTER_TEXTS ?? ''),
		library: {
			unreviewed: !['0', 'false'].includes(env.DUWU_UNREVIEWED ?? ''),
			reviewsPerDay: count('DUWU_REVIEWS_PER_DAY', DEFAULT_LIBRARY_LIMITS.reviewsPerDay),
			reviewsPerUserPerDay: count('DUWU_REVIEWS_PER_USER', DEFAULT_LIBRARY_LIMITS.reviewsPerUserPerDay),
			sharesPerUserPerDay: count('DUWU_SHARES_PER_USER', DEFAULT_LIBRARY_LIMITS.sharesPerUserPerDay)
		}
	};
}

let envLoaded = false;

// The node adapter exposes process.env at runtime; `vite dev` does not load
// .env into it, so do that once outside production.
export function config(): Config {
	if (!envLoaded) {
		envLoaded = true;
		if (process.env.NODE_ENV !== 'production' && existsSync('.env')) process.loadEnvFile('.env');
	}
	return loadConfig(process.env);
}
