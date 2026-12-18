import { redirect } from '@sveltejs/kit';
import { getApp } from '../../lib/server/app';
import { wordLevels } from '../../lib/server/learner/knowledge';

export const load = ({ locals }) => {
	if (!locals.user) redirect(303, '/');
	const app = getApp();
	let known = 0;
	for (const l of wordLevels(app.db, locals.user.id, app.now()).levels.values()) if (l !== 'unknown') known++;
	return { user: locals.user, known };
};
