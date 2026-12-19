import { json } from '@sveltejs/kit';
import { getApp } from '../../../lib/server/app';
import { handle, requireUser } from '../../../lib/server/api';
import { library } from '../../../lib/server/texts/library';
import { shelf } from '../../../lib/server/texts/read';

/**
 * GET /api/library?genre=&topic=&sort=suggested|new|liked&shelf=1
 * The shared library with the reader's own coverage of each text; with
 * shelf=1, the reader's own and saved texts instead.
 */
export const GET = ({ url, locals }) =>
	handle(() => {
		const user = requireUser(locals);
		const app = getApp();
		if (url.searchParams.get('shelf')) return json({ texts: shelf(app.db, user.id) });
		const s = user.settings as { allowStrong?: string[]; hideFlags?: string[]; showUnreviewed?: boolean };
		const sort = url.searchParams.get('sort');
		return json({
			texts: library(
				app.db,
				user.id,
				{
					genre: url.searchParams.get('genre') ?? undefined,
					topic: url.searchParams.get('topic') ?? undefined,
					sort: sort === 'new' || sort === 'liked' ? sort : 'suggested',
					allowStrong: Array.isArray(s.allowStrong) ? s.allowStrong : [],
					hide: Array.isArray(s.hideFlags) ? s.hideFlags : [],
					unreviewed: s.showUnreviewed !== false
				},
				app.now()
			)
		});
	});
