import type { DatabaseSync } from 'node:sqlite';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
	generateAuthenticationOptions,
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	verifyRegistrationResponse
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';

/**
 * Accounts with passkeys only: no passwords, no email. Sign-up needs an
 * invite (the first account is the admin and needs none) unless open sign-up
 * is on. Ten recovery codes are shown once at sign-up; a code signs you in so
 * you can add a new passkey.
 */

export const SESSION_COOKIE = 'duwu_session';
export const SESSION_DAYS = 30;
const CHALLENGE_MS = 5 * 60_000;
const DAY = 86_400_000;
export const RECOVERY_CODES = 10;

export interface AuthConfig {
	origin: string;
	rpId: string;
	rpName: string;
	openSignup: boolean;
}

export class AuthError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

/** Swappable for tests (real WebAuthn responses need a real authenticator). */
export interface Verifiers {
	registration: typeof verifyRegistrationResponse;
	authentication: typeof verifyAuthenticationResponse;
}
const REAL: Verifiers = { registration: verifyRegistrationResponse, authentication: verifyAuthenticationResponse };

export interface User {
	id: string;
	name: string;
	language: string;
	isAdmin: boolean;
	settings: Record<string, unknown>;
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function rowToUser(r: { id: string; name: string; language: string; is_admin: number; settings_json: string }): User {
	return { id: r.id, name: r.name, language: r.language, isAdmin: Number(r.is_admin) === 1, settings: JSON.parse(r.settings_json) };
}

export function getUser(db: DatabaseSync, id: string): User | null {
	const r = db.prepare('SELECT id, name, language, is_admin, settings_json FROM users WHERE id = ?').get(id) as Parameters<typeof rowToUser>[0] | undefined;
	return r ? rowToUser(r) : null;
}

function userCount(db: DatabaseSync): number {
	return Number((db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n);
}

function saveChallenge(db: DatabaseSync, challenge: string, userId: string | null, data: object, now: number): string {
	db.prepare('DELETE FROM challenges WHERE expires_at < ?').run(now);
	const id = randomUUID();
	db.prepare('INSERT INTO challenges (id, challenge, user_id, data_json, expires_at) VALUES (?, ?, ?, ?, ?)').run(
		id,
		challenge,
		userId,
		JSON.stringify(data),
		now + CHALLENGE_MS
	);
	return id;
}

/** Takes a challenge (once). */
function takeChallenge(db: DatabaseSync, id: string, now: number) {
	const r = db.prepare('SELECT challenge, user_id, data_json, expires_at FROM challenges WHERE id = ?').get(id) as
		| { challenge: string; user_id: string | null; data_json: string; expires_at: number }
		| undefined;
	db.prepare('DELETE FROM challenges WHERE id = ?').run(id);
	if (!r || Number(r.expires_at) < now) throw new AuthError('That took too long. Try again.');
	return { challenge: r.challenge, userId: r.user_id, data: JSON.parse(r.data_json) as Record<string, string> };
}

function inviteUsable(db: DatabaseSync, code: string): boolean {
	return !!db.prepare('SELECT 1 FROM invites WHERE code = ? AND used_by IS NULL').get(code.trim());
}

/** Can someone sign up with this invite (or without one)? */
export function signupAllowed(db: DatabaseSync, cfg: AuthConfig, invite: string | undefined): boolean {
	return userCount(db) === 0 || cfg.openSignup || (!!invite && inviteUsable(db, invite));
}

// ---- Sign-up -------------------------------------------------------------

export async function registrationOptions(db: DatabaseSync, cfg: AuthConfig, name: string, invite: string | undefined, now = Date.now()) {
	name = name.trim();
	if (!name || name.length > 40) throw new AuthError('Choose a name of 1–40 characters');
	if (!signupAllowed(db, cfg, invite)) throw new AuthError('That invite code is not valid', 403);
	const userId = randomUUID();
	const options = await generateRegistrationOptions({
		rpName: cfg.rpName,
		rpID: cfg.rpId,
		userName: name,
		userID: new TextEncoder().encode(userId),
		attestationType: 'none',
		authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }
	});
	const challengeId = saveChallenge(db, options.challenge, null, { name, invite: invite?.trim() ?? '', userId }, now);
	return { challengeId, options };
}

function storePasskey(db: DatabaseSync, userId: string, cred: { id: string; publicKey: Uint8Array; counter: number; transports?: string[] }, now: number) {
	db.prepare('INSERT INTO passkeys (id, user_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
		cred.id,
		userId,
		cred.publicKey,
		cred.counter,
		JSON.stringify(cred.transports ?? []),
		now
	);
}

export function newRecoveryCodes(db: DatabaseSync, userId: string): string[] {
	const codes = Array.from({ length: RECOVERY_CODES }, () => {
		const s = randomBytes(8).toString('hex');
		return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8, 12)}-${s.slice(12)}`;
	});
	db.prepare('DELETE FROM recovery_codes WHERE user_id = ?').run(userId);
	const add = db.prepare('INSERT INTO recovery_codes (user_id, code_hash) VALUES (?, ?)');
	for (const c of codes) add.run(userId, sha(c));
	return codes;
}

export async function register(
	db: DatabaseSync,
	cfg: AuthConfig,
	challengeId: string,
	response: RegistrationResponseJSON,
	now = Date.now(),
	verify: Verifiers = REAL
): Promise<{ user: User; session: string; recoveryCodes: string[] }> {
	const c = takeChallenge(db, challengeId, now);
	if (c.userId !== null || !c.data.name) throw new AuthError('Not a sign-up');
	let result;
	try {
		result = await verify.registration({ response, expectedChallenge: c.challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId });
	} catch (e) {
		throw new AuthError(`The passkey could not be verified: ${(e as Error).message}`);
	}
	if (!result.verified) throw new AuthError('The passkey could not be verified');
	db.exec('BEGIN');
	try {
		// Checked again inside the transaction: an invite is used once.
		const first = userCount(db) === 0;
		if (!first && !cfg.openSignup) {
			const used = db.prepare('UPDATE invites SET used_by = ?, used_at = ? WHERE code = ? AND used_by IS NULL');
			db.prepare('INSERT INTO users (id, name, created_at, is_admin) VALUES (?, ?, ?, 0)').run(c.data.userId, c.data.name, now);
			if (Number(used.run(c.data.userId, now, c.data.invite).changes) !== 1) throw new AuthError('That invite code has been used', 403);
		} else {
			db.prepare('INSERT INTO users (id, name, created_at, is_admin) VALUES (?, ?, ?, ?)').run(c.data.userId, c.data.name, now, first ? 1 : 0);
		}
		storePasskey(db, c.data.userId, result.registrationInfo.credential, now);
		const recoveryCodes = newRecoveryCodes(db, c.data.userId);
		const session = createSession(db, c.data.userId, now);
		db.exec('COMMIT');
		return { user: getUser(db, c.data.userId)!, session, recoveryCodes };
	} catch (e) {
		db.exec('ROLLBACK');
		throw e;
	}
}

// ---- Adding another passkey (signed in) ----------------------------------

export async function addPasskeyOptions(db: DatabaseSync, cfg: AuthConfig, user: User, now = Date.now()) {
	const existing = db.prepare('SELECT id, transports FROM passkeys WHERE user_id = ?').all(user.id) as { id: string; transports: string }[];
	const options = await generateRegistrationOptions({
		rpName: cfg.rpName,
		rpID: cfg.rpId,
		userName: user.name,
		userID: new TextEncoder().encode(user.id),
		attestationType: 'none',
		excludeCredentials: existing.map((p) => ({ id: p.id, transports: JSON.parse(p.transports) })),
		authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }
	});
	return { challengeId: saveChallenge(db, options.challenge, user.id, {}, now), options };
}

export async function addPasskey(
	db: DatabaseSync,
	cfg: AuthConfig,
	user: User,
	challengeId: string,
	response: RegistrationResponseJSON,
	now = Date.now(),
	verify: Verifiers = REAL
): Promise<void> {
	const c = takeChallenge(db, challengeId, now);
	if (c.userId !== user.id) throw new AuthError('Not your challenge', 403);
	const result = await verify.registration({ response, expectedChallenge: c.challenge, expectedOrigin: cfg.origin, expectedRPID: cfg.rpId });
	if (!result.verified) throw new AuthError('The passkey could not be verified');
	storePasskey(db, user.id, result.registrationInfo.credential, now);
}

// ---- Sign-in -------------------------------------------------------------

export async function loginOptions(db: DatabaseSync, cfg: AuthConfig, now = Date.now()) {
	const options = await generateAuthenticationOptions({ rpID: cfg.rpId, userVerification: 'preferred' });
	return { challengeId: saveChallenge(db, options.challenge, null, { login: '1' }, now), options };
}

export async function login(
	db: DatabaseSync,
	cfg: AuthConfig,
	challengeId: string,
	response: AuthenticationResponseJSON,
	now = Date.now(),
	verify: Verifiers = REAL
): Promise<{ user: User; session: string }> {
	const c = takeChallenge(db, challengeId, now);
	if (!c.data.login) throw new AuthError('Not a sign-in');
	const p = db.prepare('SELECT id, user_id, public_key, counter, transports FROM passkeys WHERE id = ?').get(response.id) as
		| { id: string; user_id: string; public_key: Uint8Array; counter: number; transports: string }
		| undefined;
	if (!p) throw new AuthError('This passkey is not registered here', 401);
	let result;
	try {
		result = await verify.authentication({
			response,
			expectedChallenge: c.challenge,
			expectedOrigin: cfg.origin,
			expectedRPID: cfg.rpId,
			credential: { id: p.id, publicKey: new Uint8Array(p.public_key), counter: Number(p.counter), transports: JSON.parse(p.transports) }
		});
	} catch (e) {
		throw new AuthError(`Sign-in failed: ${(e as Error).message}`, 401);
	}
	if (!result.verified) throw new AuthError('Sign-in failed', 401);
	db.prepare('UPDATE passkeys SET counter = ? WHERE id = ?').run(result.authenticationInfo.newCounter, p.id);
	return { user: getUser(db, p.user_id)!, session: createSession(db, p.user_id, now) };
}

/** Signs in with a recovery code (each works once). */
export function recover(db: DatabaseSync, code: string, now = Date.now()): { user: User; session: string } {
	const hash = sha(code.trim().toLowerCase());
	const r = db.prepare('SELECT user_id FROM recovery_codes WHERE code_hash = ? AND used_at IS NULL').get(hash) as { user_id: string } | undefined;
	if (!r) throw new AuthError('That recovery code is not valid', 401);
	db.prepare('UPDATE recovery_codes SET used_at = ? WHERE code_hash = ? AND user_id = ?').run(now, hash, r.user_id);
	return { user: getUser(db, r.user_id)!, session: createSession(db, r.user_id, now) };
}

// ---- Sessions ------------------------------------------------------------

/** Returns the cookie value; only its hash is stored. */
export function createSession(db: DatabaseSync, userId: string, now = Date.now()): string {
	const token = randomBytes(32).toString('base64url');
	db.prepare('INSERT INTO sessions (id, user_id, expires_at) VALUES (?, ?, ?)').run(sha(token), userId, now + SESSION_DAYS * DAY);
	return token;
}

/** The signed-in user, extending the session when it is more than a day old. */
export function sessionUser(db: DatabaseSync, token: string | undefined, now = Date.now()): User | null {
	if (!token) return null;
	const id = sha(token);
	const s = db.prepare('SELECT user_id, expires_at FROM sessions WHERE id = ?').get(id) as { user_id: string; expires_at: number } | undefined;
	if (!s) return null;
	if (Number(s.expires_at) < now) {
		db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
		return null;
	}
	if (Number(s.expires_at) - now < (SESSION_DAYS - 1) * DAY) db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(now + SESSION_DAYS * DAY, id);
	return getUser(db, s.user_id);
}

export function endSession(db: DatabaseSync, token: string | undefined): void {
	if (token) db.prepare('DELETE FROM sessions WHERE id = ?').run(sha(token));
}

// ---- Invites -------------------------------------------------------------

export function createInvite(db: DatabaseSync, now = Date.now()): string {
	const code = randomBytes(6).toString('base64url');
	db.prepare('INSERT INTO invites (code, created_at) VALUES (?, ?)').run(code, now);
	return code;
}

export function listInvites(db: DatabaseSync) {
	return db.prepare('SELECT code, created_at, used_at FROM invites ORDER BY created_at DESC').all() as { code: string; created_at: number; used_at: number | null }[];
}

/** Deletes an account and everything private to it. Texts it wrote stay (they never named it). */
export function deleteAccount(db: DatabaseSync, userId: string): void {
	db.prepare('UPDATE invites SET used_by = NULL WHERE used_by = ?').run(userId);
	db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}
