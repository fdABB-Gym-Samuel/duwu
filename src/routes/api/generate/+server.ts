import { json } from '@sveltejs/kit';
import { getApp } from '../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../lib/server/api';
import { start } from '../../../lib/server/generate/service';
import { GENRES } from '../../../lib/generate/genres';
import type { Request as PlanRequest } from '../../../lib/server/plan/plan';

/**
 * POST /api/generate {genre, topic?, length, listId, target, poolSize, excluded?, focus?}
 * Plans a text; returns the model request for the browser to send to the reader's model.
 */
export const POST = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const app = getApp();
		const b = await body<PlanRequest>(request);
		if (!(GENRES as readonly string[]).includes(b.genre)) throw new ApiError('Choose a genre');
		if (!['short', 'medium', 'long'].includes(b.length)) throw new ApiError('Choose a length');
		const target = Math.max(0, Math.min(8, Math.floor(Number(b.target) || 0)));
		const poolSize = Math.max(1, Math.min(30, Math.floor(Number(b.poolSize) || 12)));
		const topic = typeof b.topic === 'string' ? b.topic.slice(0, 200) : undefined;
		const excluded = Array.isArray(b.excluded) ? b.excluded.filter((w) => typeof w === 'string').slice(0, 100) : [];
		const r = start(app, user.id, { genre: b.genre, topic, length: b.length, listId: String(b.listId), target, poolSize, excluded, focus: b.focus === true }, user.language);
		return json({
			generationId: r.generationId,
			request: r.request,
			plan: { pool: r.plan.pool, minPool: r.plan.minPool, maxPool: r.plan.maxPool, practise: r.plan.practise, known: r.plan.allowed.length, lengthChars: r.plan.lengthChars }
		});
	});
