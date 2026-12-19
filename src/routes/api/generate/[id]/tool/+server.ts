import { json } from '@sveltejs/kit';
import { getApp } from '../../../../../lib/server/app';
import { body, handle, requireUser } from '../../../../../lib/server/api';
import { runTool } from '../../../../../lib/server/generate/tools';

/** POST /api/generate/:id/tool {name, input}: one tool call from the writing model. */
export const POST = ({ params, request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const b = await body<{ name?: string; input?: unknown }>(request);
		return json({ result: runTool(getApp(), user.id, params.id, String(b.name ?? ''), b.input) });
	});
