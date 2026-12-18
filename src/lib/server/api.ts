import { json } from '@sveltejs/kit';
import type { Cookies } from '@sveltejs/kit';
import { AuthError, SESSION_COOKIE, SESSION_DAYS, type User } from './auth';
import { SourceError } from './learner/sources';
import { GenerationError } from './generate/service';
import { TextError } from './texts/read';

/** Small helpers shared by the JSON endpoints. */

export class ApiError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

export function requireUser(locals: App.Locals): User {
	if (!locals.user) throw new ApiError('Sign in first', 401);
	return locals.user;
}

export function requireAdmin(locals: App.Locals): User {
	const u = requireUser(locals);
	if (!u.isAdmin) throw new ApiError('Only the admin can do that', 403);
	return u;
}

export async function body<T = Record<string, unknown>>(request: Request): Promise<T> {
	try {
		const b = await request.json();
		if (typeof b !== 'object' || b === null) throw new Error();
		return b as T;
	} catch {
		throw new ApiError('Expected a JSON object');
	}
}

/** Runs a handler, turning known errors into JSON answers. */
export async function handle(fn: () => Promise<Response> | Response): Promise<Response> {
	try {
		return await fn();
	} catch (e) {
		if (e instanceof ApiError || e instanceof AuthError || e instanceof SourceError || e instanceof TextError) return json({ error: e.message }, { status: e.status });
		if (e instanceof GenerationError) return json({ error: e.message }, { status: 400 });
		console.error(e);
		return json({ error: 'Something went wrong on the server' }, { status: 500 });
	}
}

export function setSessionCookie(cookies: Cookies, token: string, secure: boolean): void {
	cookies.set(SESSION_COOKIE, token, { path: '/', httpOnly: true, sameSite: 'lax', secure, maxAge: SESSION_DAYS * 86400 });
}
