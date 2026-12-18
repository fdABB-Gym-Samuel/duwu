import { json } from '@sveltejs/kit';
import { getApp } from '../../../lib/server/app';
import { body, handle, requireUser } from '../../../lib/server/api';
import { addSource, listSources, type SourceKind } from '../../../lib/server/learner/sources';
import { isAnkiWeb } from '../../../lib/server/learner/syncserver';

/** GET /api/sources: the reader's word sources. */
export const GET = ({ locals }) => handle(() => json({ sources: listSources(getApp().db, requireUser(locals).id) }));

/** POST /api/sources {kind, url?, key?, username?, password?, mapping?}: adds one. */
export const POST = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const b = await body<{ kind: SourceKind; url?: string; key?: string; username?: string; password?: string; mapping?: never }>(request);
		const source = await addSource(getApp().sources, user.id, b);
		return json({ source, ankiWeb: !!b.url && isAnkiWeb(b.url) }, { status: 201 });
	});
