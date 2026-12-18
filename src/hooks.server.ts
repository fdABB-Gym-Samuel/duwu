import type { Handle } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { getApp, SESSION_COOKIE, userFromCookie } from './lib/server/app';

// Loads the dictionary and opens the database when the server starts.
export const init = async () => {
	const app = getApp();
	// Dev only; `dev` is a build-time constant, so builds drop the seed.
	if (dev && process.env.DUWU_DEV_SEED) (await import('./lib/server/dev-seed')).devSeed(app);
};

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = userFromCookie(getApp(), event.cookies.get(SESSION_COOKIE));
	return resolve(event);
};
