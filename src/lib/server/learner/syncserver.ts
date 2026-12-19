import { spawn } from 'node:child_process';
import { rowFromCard, type CardInfo, type Mapping } from '../../anki/ankiconnect';
import type { CardRow } from '../../anki/cards';

/**
 * Talks to a user's own Anki sync server through the duwu-sync helper
 * (helper/duwu_sync.py, Anki's own Python library). Read-only: the helper
 * downloads, never uploads.
 */

export class SyncServerError extends Error {
	constructor(
		message: string,
		readonly kind: 'auth' | 'network' | 'empty' | 'other'
	) {
		super(message);
	}
}

type Request =
	| { op: 'login'; endpoint: string; username: string; password: string }
	| { op: 'inspect'; endpoint: string; hkey: string; collection: string }
	| { op: 'cards'; endpoint: string; hkey: string; collection: string; decks: string[] };

export function helperCommand(): string {
	return process.env.DUWU_SYNC_HELPER ?? 'duwu-sync';
}

async function run<T>(req: Request, command = helperCommand()): Promise<T> {
	const child = spawn(command, [], { stdio: ['pipe', 'pipe', 'pipe'] });
	let out = '';
	let err = '';
	child.stdout.on('data', (d) => (out += d));
	child.stderr.on('data', (d) => (err += d));
	child.stdin.end(JSON.stringify(req));
	const code = await new Promise<number>((resolve, reject) => {
		child.on('error', () => reject(new SyncServerError(`The sync helper (${command}) could not be started`, 'other')));
		child.on('close', (c) => resolve(c ?? 1));
	});
	let answer: (T & { error?: undefined }) | { error: string; kind: SyncServerError['kind'] };
	try {
		answer = JSON.parse(out);
	} catch {
		throw new SyncServerError(`The sync helper failed (exit ${code}): ${err.trim().slice(-300)}`, 'other');
	}
	if (answer.error !== undefined) throw new SyncServerError(answer.error, answer.kind);
	return answer as T;
}

/** A trailing slash is required by Anki behind reverse proxies. */
/** AnkiWeb's sync server; ankiweb.net itself is the website. */
export const ANKIWEB_SYNC = 'https://sync.ankiweb.net/';

export function normaliseEndpoint(url: string): string {
	try {
		const host = new URL(url).hostname.toLowerCase();
		if (host === 'ankiweb.net' || host === 'www.ankiweb.net') return ANKIWEB_SYNC;
	} catch {
		// Not a URL: checked elsewhere.
	}
	return url.endsWith('/') ? url : url + '/';
}

export function isAnkiWeb(url: string): boolean {
	try {
		const host = new URL(url).hostname.toLowerCase();
		return host === 'ankiweb.net' || host.endsWith('.ankiweb.net');
	} catch {
		return false;
	}
}

/** Logs in once; returns the server's key (the password is not kept). */
export async function login(endpoint: string, username: string, password: string, command?: string): Promise<string> {
	const r = await run<{ hkey: string }>({ op: 'login', endpoint: normaliseEndpoint(endpoint), username, password }, command);
	return r.hkey;
}

/**
 * A server can move a user to another address (AnkiWeb does); `onMoved` gets
 * the new one, to use from then on.
 */
export async function inspect(endpoint: string, hkey: string, collection: string, command?: string, onMoved?: (endpoint: string) => void) {
	const r = await run<{ decks: { name: string; cards: number }[]; fields: string[]; endpoint?: string }>(
		{ op: 'inspect', endpoint: normaliseEndpoint(endpoint), hkey, collection },
		command
	);
	if (r.endpoint) onMoved?.(r.endpoint);
	return { decks: r.decks, fields: r.fields };
}

/** Syncs duwu's copy and returns the mapped cards. */
export async function cards(
	endpoint: string,
	hkey: string,
	collection: string,
	m: Mapping,
	command?: string,
	onMoved?: (endpoint: string) => void
): Promise<CardRow[]> {
	const r = await run<{
		cards: { fields: Record<string, string>; type: number; queue: number; interval: number; lapses: number; fails?: number }[];
		endpoint?: string;
	}>({ op: 'cards', endpoint: normaliseEndpoint(endpoint), hkey, collection, decks: m.decks }, command);
	if (r.endpoint) onMoved?.(r.endpoint);
	const rows: CardRow[] = [];
	for (const c of r.cards) {
		const info: CardInfo = {
			cardId: 0,
			note: 0,
			deckName: '',
			modelName: '',
			fields: Object.fromEntries(Object.entries(c.fields).map(([k, v], i) => [k, { value: v, order: i }])),
			type: c.type,
			queue: c.queue,
			interval: c.interval,
			lapses: c.lapses
		};
		const row = rowFromCard(info, m);
		if (row) rows.push({ ...row, fails: Number(c.fails) || 0 });
	}
	return rows;
}
