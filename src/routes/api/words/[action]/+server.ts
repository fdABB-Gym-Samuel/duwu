import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../../lib/server/api';
import { markKnown, recordEvent, setMark, wordLevels, type Mark } from '../../../../lib/server/learner/knowledge';
import { listWords } from '../../../../lib/server/lists';
import { Knowledge } from '../../../../lib/server/text/coverage';
import { numberedToMarks } from '../../../../lib/server/text/pinyin';

const HAN = /^\p{Script=Han}{1,12}$/u;

/**
 * POST /api/words/:action
 *   lookup {word, textId?}      dictionary entries (and counts as a lookup)
 *   event {word, kind, textId?} explain / card / translate
 *   mark {word, mark|null}      known / unknown / not_interested
 *   know-list {listId, upTo?}   "I know these": marks a list's words known
 */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const app = getApp();
		const b = await body<{ word?: string; textId?: string; kind?: string; mark?: Mark | null; listId?: string; upTo?: number }>(request);
		const word = String(b.word ?? '');
		const textId = typeof b.textId === 'string' ? b.textId : null;
		switch (params.action) {
			case 'lookup': {
				if (!word || word.length > 20) throw new ApiError('Invalid word');
				const entries = app.dict.lookup(word).map((e) => ({ ...e, pinyinMarks: numberedToMarks(e.pinyin) }));
				if (HAN.test(word)) recordEvent(app.db, user.id, word, 'lookup', textId, app.now());
				return json({ word, entries, level: new Knowledge(wordLevels(app.db, user.id, app.now()).levels).readingLevel(word), hsk: app.hsk.get(word) ?? null });
			}
			case 'event': {
				if (!HAN.test(word) || !['explain', 'card', 'translate'].includes(String(b.kind))) throw new ApiError('Invalid event');
				recordEvent(app.db, user.id, word, b.kind as 'explain', textId, app.now());
				return json({ ok: true });
			}
			case 'mark': {
				if (!HAN.test(word)) throw new ApiError('Invalid word');
				if (b.mark !== null && !['known', 'unknown', 'not_interested'].includes(String(b.mark))) throw new ApiError('Invalid mark');
				setMark(app.db, user.id, word, b.mark ?? null, app.now());
				return json({ ok: true });
			}
			case 'know-list': {
				const words = listWords(app.db, user.id, String(b.listId));
				if (!words) throw new ApiError('No such list', 404);
				const upTo = Number.isInteger(b.upTo) ? Number(b.upTo) : words.length;
				markKnown(app.db, user.id, words.slice(0, upTo).map((w) => w.word), app.now());
				return json({ marked: Math.min(upTo, words.length) });
			}
		}
		throw new ApiError('Not found', 404);
	});
