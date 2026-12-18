import type { Handle } from '@sveltejs/kit/hooks';
import { getApp, SESSION_COOKIE, userFromCookie } from './lib/server/app';

// Loads the dictionary and opens the database when the server starts.
export const init = () => {
	getApp();
};

export const handle: Handle = async ({ event, resolve }) => {
	event.locals.user = userFromCookie(getApp(), event.cookies.get(SESSION_COOKIE));
	return resolve(event);
};
