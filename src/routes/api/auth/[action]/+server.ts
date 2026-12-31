import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { body, handle, requireAdmin, requireUser, setSessionCookie, ApiError } from '../../../../lib/server/api';
import * as auth from '../../../../lib/server/auth';

/**
 * POST /api/auth/:action
 *   register-options {name, invite?} · register {challengeId, response}
 *   login-options · login {challengeId, response} · recover {code} · logout
 *   password-register {name, email, password, invite?} · password-login {email, password}
 *   password {email, password} · remove-password      (signed in: set, change or drop)
 *   passkey-options · passkey {challengeId, response}   (signed in: add a passkey)
 *   recovery-codes                                      (signed in: new codes)
 *   invite                                              (admin: new invite code)
 */
export const POST = ({ params, request, locals, cookies, url }) =>
	handle(async () => {
		const app = getApp();
		const { db } = app;
		const now = app.now();
		const secure = url.protocol === 'https:';
		switch (params.action) {
			case 'register-options': {
				const b = await body<{ name?: string; invite?: string }>(request);
				return json(await auth.registrationOptions(db, app.auth, String(b.name ?? ''), b.invite, now));
			}
			case 'register': {
				const b = await body<{ challengeId: string; response: never }>(request);
				const r = await auth.register(db, app.auth, String(b.challengeId), b.response, now);
				setSessionCookie(cookies, r.session, secure);
				return json({ user: r.user, recoveryCodes: r.recoveryCodes });
			}
			case 'login-options':
				return json(await auth.loginOptions(db, app.auth, now));
			case 'login': {
				const b = await body<{ challengeId: string; response: never }>(request);
				const r = await auth.login(db, app.auth, String(b.challengeId), b.response, now);
				setSessionCookie(cookies, r.session, secure);
				return json({ user: r.user });
			}
			case 'recover': {
				const b = await body<{ code?: string }>(request);
				const r = auth.recover(db, String(b.code ?? ''), now);
				setSessionCookie(cookies, r.session, secure);
				return json({ user: r.user });
			}
			case 'password-register': {
				const b = await body<{ name?: string; email?: string; password?: string; invite?: string }>(request);
				const r = await auth.registerWithPassword(
					db,
					app.auth,
					{ name: String(b.name ?? ''), email: String(b.email ?? ''), password: String(b.password ?? ''), invite: b.invite },
					now
				);
				setSessionCookie(cookies, r.session, secure);
				return json({ user: r.user, recoveryCodes: r.recoveryCodes });
			}
			case 'password-login': {
				const b = await body<{ email?: string; password?: string }>(request);
				const r = await auth.loginWithPassword(db, String(b.email ?? ''), String(b.password ?? ''), now);
				setSessionCookie(cookies, r.session, secure);
				return json({ user: r.user });
			}
			case 'password': {
				const b = await body<{ email?: string; password?: string }>(request);
				const user = await auth.setPassword(db, requireUser(locals), { email: String(b.email ?? ''), password: String(b.password ?? '') }, cookies.get(auth.SESSION_COOKIE));
				return json({ user });
			}
			case 'remove-password':
				return json({ user: auth.removePassword(db, requireUser(locals)) });
			case 'logout':
				auth.endSession(db, cookies.get(auth.SESSION_COOKIE));
				cookies.delete(auth.SESSION_COOKIE, { path: '/' });
				return json({ ok: true });
			case 'passkey-options':
				return json(await auth.addPasskeyOptions(db, app.auth, requireUser(locals), now));
			case 'passkey': {
				const b = await body<{ challengeId: string; response: never }>(request);
				await auth.addPasskey(db, app.auth, requireUser(locals), String(b.challengeId), b.response, now);
				return json({ ok: true });
			}
			case 'recovery-codes':
				return json({ recoveryCodes: auth.newRecoveryCodes(db, requireUser(locals).id) });
			case 'invite':
				requireAdmin(locals);
				return json({ code: auth.createInvite(db, now) });
			case 'delete-account':
				auth.deleteAccount(db, requireUser(locals).id);
				cookies.delete(auth.SESSION_COOKIE, { path: '/' });
				return json({ ok: true });
		}
		throw new ApiError('Not found', 404);
	});

/** GET /api/auth/me · GET /api/auth/invites (admin) */
export const GET = ({ params, locals }) =>
	handle(() => {
		const app = getApp();
		if (params.action === 'me') return json({ user: locals.user, signupNeedsInvite: !auth.signupAllowed(app.db, app.auth, undefined) });
		if (params.action === 'invites') {
			requireAdmin(locals);
			return json({ invites: auth.listInvites(app.db) });
		}
		throw new ApiError('Not found', 404);
	});
