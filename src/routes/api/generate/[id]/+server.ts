import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { body, handle, requireUser } from '../../../../lib/server/api';
import { submit } from '../../../../lib/server/generate/service';

/** POST /api/generate/:id {model, output}: the model's answer; accepted, a repair request, or failed. */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const b = await body<{ model?: string; output?: unknown }>(request);
		return json(submit(getApp(), user.id, params.id, String(b.model ?? 'unknown').slice(0, 100), b.output));
	});
