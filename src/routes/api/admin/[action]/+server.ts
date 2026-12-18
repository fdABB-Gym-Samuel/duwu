import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { ApiError, body, handle, requireAdmin } from '../../../../lib/server/api';
import { adminDecide, waitingForAdmin } from '../../../../lib/server/texts/library';

/** GET /api/admin/queue: texts waiting for the admin (no review model, or reported). */
export const GET = ({ params, locals }) =>
	handle(() => {
		requireAdmin(locals);
		if (params.action !== 'queue') throw new ApiError('Not found', 404);
		return json({ texts: waitingForAdmin(getApp().db), automatic: getApp().hasReviewer });
	});

/** POST /api/admin/decide {textId, decision, tags?} · POST /api/admin/review (run the review model now) */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		requireAdmin(locals);
		const app = getApp();
		if (params.action === 'decide') {
			const b = await body<{ textId: string; decision: 'public' | 'rejected' | 'removed'; tags?: never }>(request);
			if (!['public', 'rejected', 'removed'].includes(b.decision)) throw new ApiError('Invalid decision');
			adminDecide(app.db, String(b.textId), b.decision, b.tags);
			return json({ ok: true });
		}
		if (params.action === 'review') return json({ reviewed: (await app.review()) ?? 0 });
		throw new ApiError('Not found', 404);
	});
