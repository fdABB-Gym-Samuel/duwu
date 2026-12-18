import { json } from '@sveltejs/kit';
import { getApp } from '../../../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../../../lib/server/api';
import { finish, saveGrammar, saveProgress, setSaved } from '../../../../../lib/server/texts/read';
import { reportText, shareText } from '../../../../../lib/server/texts/library';

/**
 * POST /api/texts/:id/:action
 *   progress {position, seconds, lookups, translations} · save {saved}
 *   finish {rating: easy|right|hard} · grammar {notes, model}  (own private texts)
 *   share (own texts: into review for the library) · report {reason}
 */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const app = getApp();
		const { db } = app;
		const now = app.now();
		const id = params.id;
		switch (params.action) {
			case 'progress':
				saveProgress(db, user.id, id, await body(request), now);
				return json({ ok: true });
			case 'save': {
				const b = await body<{ saved?: boolean }>(request);
				setSaved(db, user.id, id, b.saved !== false, now);
				return json({ ok: true });
			}
			case 'finish': {
				const b = await body<{ rating?: 'easy' | 'right' | 'hard' }>(request);
				return json(finish(db, user.id, id, b.rating as 'right', now));
			}
			case 'grammar': {
				const b = await body<{ notes?: unknown; model?: string }>(request);
				return json({ notes: saveGrammar(db, user.id, id, b.notes, String(b.model ?? 'unknown')) });
			}
			case 'share':
				shareText(db, user.id, id);
				app.review();
				return json({ status: 'reviewing', automatic: app.hasReviewer });
			case 'report': {
				const b = await body<{ reason?: string }>(request);
				reportText(db, user.id, id, String(b.reason ?? ''), now);
				return json({ ok: true });
			}
		}
		throw new ApiError('Not found', 404);
	});
