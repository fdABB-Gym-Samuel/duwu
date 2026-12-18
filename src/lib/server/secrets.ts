import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/**
 * Encrypts secrets stored for users (a sync server's key, a remote
 * AnkiConnect API key) with AES-256-GCM. The key comes from the server's
 * environment (DUWU_SECRET_KEY), never the database.
 */

function keyFrom(secret: string): Buffer {
	return createHash('sha256').update(secret).digest();
}

export function encrypt(plain: string, secret: string): string {
	const iv = randomBytes(12);
	const cipher = createCipheriv('aes-256-gcm', keyFrom(secret), iv);
	const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
	return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

export function decrypt(sealed: string, secret: string): string {
	const [v, iv, tag, data] = sealed.split('.');
	if (v !== 'v1' || !iv || !tag || data === undefined) throw new Error('Not an encrypted secret');
	const decipher = createDecipheriv('aes-256-gcm', keyFrom(secret), Buffer.from(iv, 'base64url'));
	decipher.setAuthTag(Buffer.from(tag, 'base64url'));
	return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
