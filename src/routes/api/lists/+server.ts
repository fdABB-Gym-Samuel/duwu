import { json } from '@sveltejs/kit';
import { getApp } from '../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../lib/server/api';
import { createList, listsFor, parseWordList } from '../../../lib/server/lists';

/** GET /api/lists: built-in lists and the reader's own. */
export const GET = ({ locals }) => handle(() => json({ lists: listsFor(getApp().db, requireUser(locals).id) }));

/** POST /api/lists {name, text}: a new list from pasted words (one per line, or CSV). */
export const POST = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const b = await body<{ name?: string; text?: string }>(request);
		const name = String(b.name ?? '').trim();
		if (!name || name.length > 60) throw new ApiError('Give the list a name');
		const words = parseWordList(String(b.text ?? '').slice(0, 2_000_000));
		if (words.length === 0) throw new ApiError('No Chinese words found');
		return json({ id: createList(getApp().db, user.id, name, words), size: words.length }, { status: 201 });
	});
