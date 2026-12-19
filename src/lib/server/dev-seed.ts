import type { App } from './app';
import { createSession } from './auth';
import { markKnown } from './learner/knowledge';
import { listWords } from './lists';
import { seedStarterTexts } from './starter';

/**
 * Dev only: a signed-in admin who knows HSK 3.0 levels 1–4 and keeps forgetting a few words, and some sample texts, so
 * every page can be seen without a passkey or a model. Never in builds.
 */

export const DEV_SESSION = 'dev-session-token';

export function devSeed(app: App): void {
	const { db } = app;
	if (db.prepare("SELECT 1 FROM users WHERE id = 'dev'").get()) return;
	db.prepare("INSERT INTO users (id, name, created_at, is_admin) VALUES ('dev', 'Dev', 0, 1)").run();
	db.prepare("INSERT INTO users (id, name, created_at) VALUES ('writer', 'Writer', 0)").run();
	for (const list of ['hsk3-1', 'hsk3-2', 'hsk3-3', 'hsk3-4']) {
		const words = listWords(db, 'dev', list)!.map((w) => w.word);
		markKnown(db, 'dev', words, 0);
		markKnown(db, 'writer', words, 0);
	}
	// A few words the dev user keeps failing in "Anki" (for the struggling-words tools).
	const now = Date.now();
	const fail = db.prepare(
		"INSERT INTO word_states (user_id, source_id, word, level, interval_days, lapses, recent_fails, updated_at) VALUES ('dev', 'dev-anki', ?, 'known', 3, ?, ?, ?)"
	);
	for (const [w, n] of [['着急', 4], ['辣椒', 3], ['危险', 3], ['醒', 2], ['矛盾', 2], ['危机', 2]] as const) fail.run(w, n, n, now);
	// Haiku's texts too, on the unreviewed shelf (a review would catch their slips).
	seedStarterTexts(app, { withUnreviewed: true });
}

function createDevSession(app: App) {
	const token = createSession(app.db, 'dev');
	// Remember it so /dev/login can hand it out.
	devToken = token;
}

export let devToken: string | null = null;

export function ensureDevSession(app: App): string {
	if (!devToken) createDevSession(app);
	return devToken!;
}
