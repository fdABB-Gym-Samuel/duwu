import * as ac from '../anki/ankiconnect';
import { api } from './api';

/**
 * Local Anki, read by the browser through AnkiConnect (Anki on the reader's
 * own computer can't be reached by the server). The rows go to duwu.
 */

export const ANKICONNECT_CODE = '2055492159';

export async function probe(url: string): Promise<{ ok: true; version: number } | { ok: false; reason: 'unreachable' | 'blocked' | 'error'; message: string }> {
	try {
		return { ok: true, version: await ac.version({ url }) };
	} catch (e) {
		// A CORS refusal and Anki being closed look the same from here; try a no-cors ping to tell them apart.
		try {
			await fetch(url, { mode: 'no-cors' });
			return { ok: false, reason: 'blocked', message: 'Anki is running, but AnkiConnect does not allow this site yet.' };
		} catch {
			return { ok: false, reason: 'unreachable', message: (e as Error).message };
		}
	}
}

export async function decksAndFields(url: string, decks?: string[]) {
	const names = await ac.deckNames({ url });
	const fields = await ac.fieldNames({ url }, decks?.length ? decks : names);
	return { decks: names, fields };
}

/** Reads the mapped decks and sends the rows to duwu. */
export async function syncLocal(sourceId: string, url: string, mapping: ac.Mapping, onProgress?: (done: number, total: number) => void) {
	const rows = await ac.snapshot({ url }, mapping, onProgress);
	return api.post<{ source: { words: number } }>(`/api/sources/${sourceId}/rows`, { rows });
}

/** Guesses the field holding the word: common names first. */
export function guessWordField(fields: string[]): string | undefined {
	const prefer = ['Hanzi', 'Simplified', 'Chinese', 'Word', 'Expression', 'Front', 'Sentence'];
	return prefer.find((p) => fields.includes(p)) ?? fields.find((f) => /hanzi|simpl|chinese|word|汉字|简体/i.test(f)) ?? fields[0];
}

export function guessReadingField(fields: string[]): string | undefined {
	return fields.find((f) => /pinyin|reading|拼音/i.test(f));
}

export async function addCard(url: string, deckName: string, word: string, pinyin: string, meaning: string, sentence: string) {
	await ac.call({ url }, 'createDeck', { deck: deckName });
	return ac.addNote(
		{ url },
		{
			deckName,
			modelName: 'Basic',
			fields: { Front: word, Back: `${pinyin}<br>${meaning}<br><br>${sentence}` },
			tags: ['duwu']
		}
	);
}
