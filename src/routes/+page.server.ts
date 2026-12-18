import { redirect } from '@sveltejs/kit';
import { getApp } from '../lib/server/app';
import { signupAllowed } from '../lib/server/auth';

export const load = ({ locals, url }) => {
	if (locals.user) redirect(303, '/library');
	const app = getApp();
	return { needsInvite: !signupAllowed(app.db, app.auth, undefined), invite: url.searchParams.get('invite') ?? '' };
};
