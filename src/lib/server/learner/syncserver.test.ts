import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { decrypt, encrypt } from '../secrets';
import { cards, isAnkiWeb, login, normaliseEndpoint, SyncServerError } from './syncserver';

/** A stand-in helper: answers from a canned JSON file, echoing the request to stderr. */
function fakeHelper(answer: unknown): string {
	const dir = mkdtempSync(join(tmpdir(), 'duwu-helper-'));
	const path = join(dir, 'helper.sh');
	writeFileSync(join(dir, 'answer.json'), JSON.stringify(answer));
	writeFileSync(path, `#!/bin/sh\ncat > /dev/null\ncat '${join(dir, 'answer.json')}'\n`);
	chmodSync(path, 0o755);
	return path;
}

describe('sync server client', () => {
	test('maps the helper cards like AnkiConnect cards', async () => {
		const helper = fakeHelper({
			cards: [
				{ fields: { Front: '辣椒', Back: 'chili' }, type: 2, queue: 2, interval: 30, lapses: 0, fails: 3 },
				{ fields: { Front: 'hello', Back: '' }, type: 0, queue: 0, interval: 0, lapses: 0 }
			]
		});
		const rows = await cards('https://anki.example.org', 'k', '/tmp/x', { decks: ['Chinese'], wordField: 'Front' }, helper);
		expect(rows).toEqual([{ word: '辣椒', reading: undefined, state: 'review', interval: 30, lapses: 0, fails: 3 }]);
	});

	test('helper errors keep their kind', async () => {
		const helper = fakeHelper({ error: 'invalid username or password', kind: 'auth' });
		await expect(login('https://anki.example.org', 'a', 'b', helper)).rejects.toMatchObject({ kind: 'auth' });
		await expect(login('https://anki.example.org', 'a', 'b', '/nonexistent/helper')).rejects.toBeInstanceOf(SyncServerError);
	});

	test('addresses', () => {
		expect(normaliseEndpoint('https://anki.example.org/sync')).toBe('https://anki.example.org/sync/');
		// ankiweb.net is the website; its sync server lives elsewhere.
		expect(normaliseEndpoint('https://ankiweb.net/')).toBe('https://sync.ankiweb.net/');
		expect(normaliseEndpoint('https://sync5.ankiweb.net')).toBe('https://sync5.ankiweb.net/');
		expect(isAnkiWeb('https://sync2.ankiweb.net/')).toBe(true);
		expect(isAnkiWeb('https://ankiweb.net')).toBe(true);
		expect(isAnkiWeb('https://anki.example.org/')).toBe(false);
	});
});

describe('secrets', () => {
	test('round trip, and a wrong key fails', () => {
		const sealed = encrypt('hkey-123', 'server secret');
		expect(sealed).not.toContain('hkey-123');
		expect(decrypt(sealed, 'server secret')).toBe('hkey-123');
		expect(() => decrypt(sealed, 'other secret')).toThrow();
	});
});
