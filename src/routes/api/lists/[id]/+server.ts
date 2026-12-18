import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { ApiError, handle, requireUser } from '../../../../lib/server/api';
import { deleteList, listWords } from '../../../../lib/server/lists';
import { wordLevels } from '../../../../lib/server/learner/knowledge';

/** GET /api/lists/:id: the words, with the reader's level of each. */
export const GET = ({ params, locals }) =>
	handle(() => {
		const user = requireUser(locals);
		const app = getApp();
		const words = listWords(app.db, user.id, params.id);
		if (!words) throw new ApiError('No such list', 404);
		const { levels, notInterested } = wordLevels(app.db, user.id, app.now());
		return json({
			words: words.map((w) => ({ ...w, level: levels.get(w.word) ?? 'unknown', notInterested: notInterested.has(w.word) }))
		});
	});

export const DELETE = ({ params, locals }) =>
	handle(() => {
		if (!deleteList(getApp().db, requireUser(locals).id, params.id)) throw new ApiError('No such list', 404);
		return json({ ok: true });
	});
