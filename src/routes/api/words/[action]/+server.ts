import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../../lib/server/api';
import { markKnown, readCounts, readToLearn, recordEvent, setMark, wordLevels, type Mark } from '../../../../lib/server/learner/knowledge';
import { listWords } from '../../../../lib/server/lists';
import { Knowledge } from '../../../../lib/server/text/coverage';
import { numberedToMarks } from '../../../../lib/server/text/pinyin';

const HAN = /^\p{Script=Han}{1,12}$/u;

/**
 * POST /api/words/:action
 *   lookup {word, textId?}      dictionary entries (and counts as a lookup); a word the
 *                               dictionary doesn't list comes with its parts (五张: 五 + 张)
 *   lookup {word, name: true}   a name: each character's reading and meaning
 *   event {word, kind, textId?} explain / card / translate
 *   mark {word, mark|null}      known / unknown / not_interested
 *   know-list {listId, upTo?}   "I know these": marks a list's words known
 */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const app = getApp();
		const b = await body<{ name?: boolean; word?: string; textId?: string; kind?: string; mark?: Mark | null; listId?: string; upTo?: number }>(request);
		const word = String(b.word ?? '');
		const textId = typeof b.textId === 'string' ? b.textId : null;
		switch (params.action) {
			case 'lookup': {
				if (!word || word.length > 20) throw new ApiError('Invalid word');
				if (b.name === true) {
					// Names aren't words to learn: no lookup is recorded, just how to read them.
					const characters = [...word].map((c, i) => {
						const all = app.dict.lookup(c);
						// The first character of a name is usually a surname (林 lín, not lìn).
						const e = (i === 0 ? all.find((x) => x.senses.some((s) => /^surname /i.test(s))) : undefined) ?? all.find((x) => !x.senses.every((s) => /^surname |variant of/i.test(s))) ?? all[0];
						return { char: c, pinyinMarks: e ? numberedToMarks(e.pinyin).toLowerCase() : '', senses: [...new Set(all.flatMap((x) => x.senses))].filter((s) => !/surname|variant of|^see /i.test(s)).slice(0, 2) };
					});
					return json({ word, name: true, characters });
				}
				const entries = app.dict.lookup(word).map((e) => ({ ...e, pinyinMarks: numberedToMarks(e.pinyin) }));
				if (HAN.test(word)) recordEvent(app.db, user.id, word, 'lookup', textId, app.now());
				const k = new Knowledge(wordLevels(app.db, user.id, app.now()).levels);
				const parts =
					entries.length || !HAN.test(word)
						? []
						: app.dict.split(word).map((p) => {
								// The ordinary reading (zhāng), not the surname (Zhāng).
								const e = app.dict.lookup(p).sort((x, y) => Number(/^[A-Z]/.test(x.pinyin)) - Number(/^[A-Z]/.test(y.pinyin)));
								const senses = [...new Set(e.flatMap((x) => x.senses))].filter((s) => !/surname|variant of/i.test(s));
								// After a number, the measure word is what matters (五张: classifier for flat things).
								const cl = senses.filter((s) => /^classifier/i.test(s));
								return {
									word: p,
									pinyinMarks: e[0] ? numberedToMarks(e[0].pinyin) : '',
									senses: [...new Set([...senses.slice(0, 2), ...cl.slice(0, 1)])],
									level: k.readingLevel(p)
								};
							});
				return json({
					word,
					entries,
					parts,
					level: k.readingLevel(word),
					// Known only because every part is (not a card or a mark of its own).
					fromParts: k.level(word) === 'unknown' && k.readingLevel(word) !== 'unknown',
					hsk: app.hsk.get(word) ?? null,
					// Met while reading in duwu, and how many clean reads make it known.
					read: { ...(readCounts(app.db, user.id, word).get(word) ?? { texts: 0, clean: 0 }), need: readToLearn(app.db, user.id) }
				});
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
