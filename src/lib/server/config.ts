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
}

/** Pure: builds config from an env map. Throws a clear error for missing required vars. */
export function loadConfig(env: Record<string, string | undefined>): Config {
	const required = (name: string): string => {
		const v = env[name];
		if (!v) throw new Error(`Missing required environment variable ${name}`);
		return v;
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
		review: { apiKey: env.ANTHROPIC_API_KEY || null, model: env.DUWU_REVIEW_MODEL || 'claude-opus-5-5' }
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
