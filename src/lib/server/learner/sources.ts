import type { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import * as ankiconnect from '../../anki/ankiconnect';
import type { Mapping } from '../../anki/ankiconnect';
import type { CardRow } from '../../anki/cards';
import { decrypt, encrypt } from '../secrets';
import { saveSnapshot } from './knowledge';
import { inspectPackage, readPackage } from './apkg';
import * as sync from './syncserver';

/**
 * A user's word sources (see docs/architecture.md, "Connecting Anki"):
 * - ankiconnect-local: Anki on the reader's own computer; the browser reads it and posts the rows.
 * - ankiconnect-remote: an AnkiConnect the reader exposes; the server reads it.
 * - syncserver: the reader's own Anki sync server; the server keeps a read-only copy.
 * - upload: an exported .apkg/.colpkg.
 */

export type SourceKind = 'ankiconnect-local' | 'ankiconnect-remote' | 'syncserver' | 'upload';

export interface SourceConfig {
	url?: string;
	username?: string;
	mapping?: Mapping;
	filename?: string;
}

export interface Source {
	id: string;
	kind: SourceKind;
	config: SourceConfig;
	hasSecret: boolean;
	lastSyncedAt: number | null;
	lastError: string | null;
	words: number;
}

export class SourceError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

export interface SourceEnv {
	db: DatabaseSync;
	secretKey: string;
	collectionsDir: string;
	/** Lets the server reach private and loopback addresses (for self-hosters whose Anki is on their LAN). */
	allowPrivate: boolean;
	fetch?: typeof fetch;
	syncHelper?: string;
	now?: () => number;
}

const KINDS: SourceKind[] = ['ankiconnect-local', 'ankiconnect-remote', 'syncserver', 'upload'];

function isPrivate(ip: string): boolean {
	if (ip.includes(':')) {
		const v = ip.toLowerCase();
		if (v.startsWith('::ffff:')) return isPrivate(v.slice(7));
		return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80');
	}
	const [a, b] = ip.split('.').map(Number);
	return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** Refuses addresses the server shouldn't be made to call (unless allowed). */
export async function checkAddress(url: string, allowPrivate: boolean): Promise<URL> {
	let u: URL;
	try {
		u = new URL(url);
	} catch {
		throw new SourceError('That is not a valid address');
	}
	if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new SourceError('The address must start with https://');
	if (allowPrivate) return u;
	const host = u.hostname.replace(/^\[|\]$/g, '');
	const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map((a) => a.address);
	if (ips.length === 0) throw new SourceError(`Can't find ${host}`);
	if (ips.some(isPrivate)) throw new SourceError('This server cannot reach private network addresses. Use an address that is reachable from the internet.');
	return u;
}

function serverFetch(env: SourceEnv): typeof fetch {
	const f = env.fetch ?? fetch;
	return (input, init) => f(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(60_000) });
}

function rowToSource(r: { id: string; kind: SourceKind; config_json: string; secret_enc: string | null; last_synced_at: number | null; last_error: string | null; words: number }): Source {
	return {
		id: r.id,
		kind: r.kind,
		config: JSON.parse(r.config_json),
		hasSecret: r.secret_enc !== null,
		lastSyncedAt: r.last_synced_at === null ? null : Number(r.last_synced_at),
		lastError: r.last_error,
		words: Number(r.words)
	};
}

const SELECT = `SELECT s.id, s.kind, s.config_json, s.secret_enc, s.last_synced_at, s.last_error,
	(SELECT COUNT(*) FROM word_states w WHERE w.source_id = s.id) AS words FROM anki_sources s`;

export function listSources(db: DatabaseSync, userId: string): Source[] {
	return (db.prepare(`${SELECT} WHERE s.user_id = ? AND s.kind != 'lists' ORDER BY s.rowid`).all(userId) as Parameters<typeof rowToSource>[0][]).map(rowToSource);
}

export function getSource(db: DatabaseSync, userId: string, id: string): Source {
	const r = db.prepare(`${SELECT} WHERE s.id = ? AND s.user_id = ?`).get(id, userId) as Parameters<typeof rowToSource>[0] | undefined;
	if (!r) throw new SourceError('No such source', 404);
	return rowToSource(r);
}

function secretOf(env: SourceEnv, userId: string, id: string): string | undefined {
	const r = env.db.prepare('SELECT secret_enc FROM anki_sources WHERE id = ? AND user_id = ?').get(id, userId) as { secret_enc: string | null } | undefined;
	return r?.secret_enc ? decrypt(r.secret_enc, env.secretKey) : undefined;
}

function validMapping(m: unknown): Mapping | undefined {
	if (m === undefined || m === null) return undefined;
	const o = m as Mapping;
	if (!Array.isArray(o.decks) || !o.decks.every((d) => typeof d === 'string') || typeof o.wordField !== 'string' || !o.wordField)
		throw new SourceError('Choose the decks and the field with the Chinese word');
	if (o.readingField !== undefined && typeof o.readingField !== 'string') throw new SourceError('Invalid reading field');
	return { decks: o.decks, wordField: o.wordField, readingField: o.readingField || undefined };
}

/**
 * Adds a source. For a sync server, `password` is used once to log in and is
 * not kept; the server's key is stored sealed.
 */
export async function addSource(
	env: SourceEnv,
	userId: string,
	input: { kind: SourceKind; url?: string; key?: string; username?: string; password?: string; mapping?: Mapping }
): Promise<Source> {
	if (!KINDS.includes(input.kind)) throw new SourceError('Unknown kind of source');
	const config: SourceConfig = { mapping: validMapping(input.mapping) };
	let secret: string | undefined;
	if (input.kind === 'ankiconnect-local') {
		config.url = input.url?.trim() || 'http://localhost:8765';
	} else if (input.kind === 'ankiconnect-remote') {
		if (!input.url) throw new SourceError('Enter the address of your AnkiConnect');
		config.url = (await checkAddress(input.url.trim(), env.allowPrivate)).toString();
		secret = input.key?.trim() || undefined;
		await ankiconnect.version({ url: config.url, key: secret, fetch: serverFetch(env) }).catch((e) => {
			throw new SourceError((e as Error).message);
		});
	} else if (input.kind === 'syncserver') {
		if (!input.url || !input.username || !input.password) throw new SourceError('Enter the server address, your username and your password');
		config.url = sync.normaliseEndpoint((await checkAddress(input.url.trim(), env.allowPrivate)).toString());
		config.username = input.username.trim();
		try {
			secret = await sync.login(config.url, config.username, input.password, env.syncHelper);
		} catch (e) {
			throw new SourceError(e instanceof sync.SyncServerError && e.kind === 'auth' ? 'The server did not accept that username and password' : (e as Error).message);
		}
	}
	const id = randomUUID();
	env.db
		.prepare('INSERT INTO anki_sources (id, user_id, kind, config_json, secret_enc) VALUES (?, ?, ?, ?, ?)')
		.run(id, userId, input.kind, JSON.stringify(config), secret ? encrypt(secret, env.secretKey) : null);
	return getSource(env.db, userId, id);
}

export function setMapping(db: DatabaseSync, userId: string, id: string, mapping: Mapping): Source {
	const s = getSource(db, userId, id);
	db.prepare('UPDATE anki_sources SET config_json = ? WHERE id = ?').run(JSON.stringify({ ...s.config, mapping: validMapping(mapping) }), id);
	return getSource(db, userId, id);
}

export function removeSource(env: SourceEnv, userId: string, id: string): void {
	const s = getSource(env.db, userId, id);
	env.db.prepare('DELETE FROM anki_sources WHERE id = ?').run(id);
	if (s.kind === 'syncserver') rmSync(collectionPath(env, id), { force: true });
}

function collectionPath(env: SourceEnv, id: string): string {
	return join(env.collectionsDir, `${id}.anki2`);
}

export interface Inspection {
	decks: { name: string; cards?: number }[];
	fields: string[];
}

/** Decks and fields of a server-reachable source, for choosing the mapping. */
export async function inspectSource(env: SourceEnv, userId: string, id: string, decks?: string[]): Promise<Inspection> {
	const s = getSource(env.db, userId, id);
	try {
		if (s.kind === 'ankiconnect-remote') {
			const conn = { url: s.config.url!, key: secretOf(env, userId, id), fetch: serverFetch(env) };
			const names = await ankiconnect.deckNames(conn);
			const fields = await ankiconnect.fieldNames(conn, decks?.length ? decks : names);
			return { decks: names.map((name) => ({ name })), fields };
		}
		if (s.kind === 'syncserver') return await sync.inspect(s.config.url!, secretOf(env, userId, id)!, collectionPath(env, id), env.syncHelper, moved(env, s));
	} catch (e) {
		throw new SourceError((e as Error).message, 502);
	}
	throw new SourceError('The browser reads this source, not the server');
}

/** Keeps the address a sync server moved this user to. */
function moved(env: SourceEnv, s: Source) {
	return (endpoint: string) => {
		if (/^https?:\/\//.test(endpoint)) env.db.prepare('UPDATE anki_sources SET config_json = ? WHERE id = ?').run(JSON.stringify({ ...s.config, url: sync.normaliseEndpoint(endpoint) }), s.id);
	};
}

function record(env: SourceEnv, userId: string, id: string, rows: CardRow[]): Source {
	saveSnapshot(env.db, userId, id, rows, (env.now ?? Date.now)());
	env.db.prepare('UPDATE anki_sources SET last_error = NULL WHERE id = ?').run(id);
	return getSource(env.db, userId, id);
}

function fail(env: SourceEnv, id: string, e: unknown): never {
	const message = (e as Error).message;
	env.db.prepare('UPDATE anki_sources SET last_error = ? WHERE id = ?').run(message, id);
	throw new SourceError(message, 502);
}

/** Server-side refresh of a remote AnkiConnect or sync server source. */
export async function refreshSource(env: SourceEnv, userId: string, id: string): Promise<Source> {
	const s = getSource(env.db, userId, id);
	const m = s.config.mapping;
	if (!m) throw new SourceError('Choose decks and a word field first');
	let rows: CardRow[];
	try {
		if (s.kind === 'ankiconnect-remote') rows = await ankiconnect.snapshot({ url: s.config.url!, key: secretOf(env, userId, id), fetch: serverFetch(env) }, m);
		else if (s.kind === 'syncserver') rows = await sync.cards(s.config.url!, secretOf(env, userId, id)!, collectionPath(env, id), m, env.syncHelper, moved(env, s));
		else throw new SourceError('The browser reads this source, not the server');
	} catch (e) {
		if (e instanceof SourceError) throw e;
		fail(env, id, e);
	}
	return record(env, userId, id, rows);
}

const MAX_ROWS = 200_000;

/** Rows the browser read from local Anki. */
export function receiveRows(env: SourceEnv, userId: string, id: string, rows: unknown): Source {
	const s = getSource(env.db, userId, id);
	if (s.kind !== 'ankiconnect-local') throw new SourceError('Only a local Anki source takes rows from the browser');
	if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw new SourceError('Invalid rows');
	const STATES = new Set(['new', 'learning', 'review', 'relearning', 'suspended']);
	const clean: CardRow[] = [];
	for (const r of rows as CardRow[]) {
		if (typeof r?.word !== 'string' || !/^\p{Script=Han}{1,12}$/u.test(r.word) || !STATES.has(r.state)) continue;
		clean.push({
			word: r.word,
			reading: typeof r.reading === 'string' ? r.reading.slice(0, 60) : undefined,
			state: r.state,
			interval: Math.max(0, Math.min(36500, Number(r.interval) || 0)),
			lapses: Math.max(0, Math.min(1000, Number(r.lapses) || 0)),
			fails: Math.max(0, Math.min(1000, Number(r.fails) || 0))
		});
	}
	return record(env, userId, id, clean);
}

export function inspectUpload(pkg: Uint8Array): Inspection {
	try {
		return inspectPackage(pkg);
	} catch (e) {
		throw new SourceError((e as Error).message);
	}
}

/** An uploaded export: replaces the user's earlier upload, if any. */
export function receiveUpload(env: SourceEnv, userId: string, pkg: Uint8Array, filename: string, mapping: Mapping): Source {
	const m = validMapping(mapping)!;
	let rows: CardRow[];
	try {
		rows = readPackage(pkg, m);
	} catch (e) {
		throw new SourceError((e as Error).message);
	}
	const existing = env.db.prepare("SELECT id FROM anki_sources WHERE user_id = ? AND kind = 'upload'").get(userId) as { id: string } | undefined;
	const id = existing?.id ?? randomUUID();
	const config = JSON.stringify({ mapping: m, filename: filename.slice(0, 200) });
	if (existing) env.db.prepare('UPDATE anki_sources SET config_json = ? WHERE id = ?').run(config, id);
	else env.db.prepare("INSERT INTO anki_sources (id, user_id, kind, config_json) VALUES (?, ?, 'upload', ?)").run(id, userId, config);
	return record(env, userId, id, rows);
}
