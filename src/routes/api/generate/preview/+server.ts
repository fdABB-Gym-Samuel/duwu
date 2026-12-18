import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { body, handle, requireUser } from '../../../../lib/server/api';
import { preview } from '../../../../lib/server/generate/service';

/** POST /api/generate/preview {listId, poolSize, target, excluded?}: the pool and practice words a text would get. */
export const POST = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const b = await body<{ listId?: string; poolSize?: number; target?: number; excluded?: string[] }>(request);
		const plan = preview(getApp(), user.id, {
			genre: '',
			length: 'medium',
			listId: String(b.listId),
			target: Math.max(0, Math.min(8, Number(b.target) || 0)),
			poolSize: Math.max(1, Math.min(30, Number(b.poolSize) || 12)),
			excluded: Array.isArray(b.excluded) ? b.excluded.filter((w) => typeof w === 'string').slice(0, 100) : []
		});
		return json({ pool: plan.pool, practise: plan.practise, known: plan.allowed.length });
	});
