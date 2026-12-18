import { error, redirect } from '@sveltejs/kit';
import { dev } from '$app/env';
import { getApp, SESSION_COOKIE } from '../../../lib/server/app';

/** Dev only: signs in as the seeded admin. */
export const GET = async ({ cookies, url }) => {
	if (!dev) error(404);
	const { ensureDevSession } = await import('../../../lib/server/dev-seed');
	cookies.set(SESSION_COOKIE, ensureDevSession(getApp()), { path: '/', httpOnly: true, sameSite: 'lax', secure: false });
	redirect(303, url.searchParams.get('to') ?? '/library');
};
