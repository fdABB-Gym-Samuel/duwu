import { json } from '@sveltejs/kit';
import { getApp } from '../../../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../../../lib/server/api';
import { inspectSource, receiveRows, refreshSource, removeSource, setMapping } from '../../../../../lib/server/learner/sources';

/**
 * POST /api/sources/:id/:action
 *   inspect {decks?}  decks and fields (server-read sources)
 *   mapping {decks, wordField, readingField?}
 *   refresh           read it now (server-read sources)
 *   rows {rows}       rows the browser read from local Anki
 *   remove
 */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const env = getApp().sources;
		switch (params.action) {
			case 'inspect': {
				const b = await body<{ decks?: string[] }>(request).catch(() => ({ decks: undefined }));
				return json(await inspectSource(env, user.id, params.id, b.decks));
			}
			case 'mapping':
				return json({ source: setMapping(env.db, user.id, params.id, await body(request)) });
			case 'refresh':
				return json({ source: await refreshSource(env, user.id, params.id) });
			case 'rows': {
				const b = await body<{ rows: unknown }>(request);
				return json({ source: receiveRows(env, user.id, params.id, b.rows) });
			}
			case 'remove':
				removeSource(env, user.id, params.id);
				return json({ ok: true });
		}
		throw new ApiError('Not found', 404);
	});
