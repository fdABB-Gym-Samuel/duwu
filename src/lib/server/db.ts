import { DatabaseSync } from 'node:sqlite';

/**
 * The whole schema. Privacy rule: `texts` and everything hanging off it never
 * name a user; the link between a user and a text they generated lives only
 * in `generations`, which is never exposed to anyone else.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	language TEXT NOT NULL DEFAULT 'en',
	settings_json TEXT NOT NULL DEFAULT '{}',
	is_admin INTEGER NOT NULL DEFAULT 0,
	email TEXT,
	password_hash TEXT
);
CREATE TABLE IF NOT EXISTS passkeys (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	public_key BLOB NOT NULL,
	counter INTEGER NOT NULL,
	transports TEXT NOT NULL DEFAULT '[]',
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS recovery_codes (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	code_hash TEXT NOT NULL,
	used_at INTEGER,
	PRIMARY KEY (user_id, code_hash)
);
CREATE TABLE IF NOT EXISTS sessions (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
	code TEXT PRIMARY KEY,
	created_at INTEGER NOT NULL,
	used_by TEXT REFERENCES users(id),
	used_at INTEGER
);
CREATE TABLE IF NOT EXISTS challenges (
	id TEXT PRIMARY KEY,
	challenge TEXT NOT NULL,
	user_id TEXT,
	data_json TEXT NOT NULL DEFAULT '{}',
	expires_at INTEGER NOT NULL
);

-- Where a user's words come from, and the latest snapshot of each source.
CREATE TABLE IF NOT EXISTS anki_sources (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('ankiconnect-local','ankiconnect-remote','syncserver','upload','lists')),
	config_json TEXT NOT NULL DEFAULT '{}',
	secret_enc TEXT,
	last_synced_at INTEGER,
	last_error TEXT
);
CREATE TABLE IF NOT EXISTS word_states (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	source_id TEXT NOT NULL,
	word TEXT NOT NULL,
	reading TEXT,
	level TEXT NOT NULL CHECK (level IN ('solid','known','learning','seen')),
	interval_days REAL NOT NULL DEFAULT 0,
	lapses INTEGER NOT NULL DEFAULT 0,
	-- "Again" presses in the last 30 days of reviews.
	recent_fails INTEGER NOT NULL DEFAULT 0,
	due_at INTEGER,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, source_id, word)
);
CREATE INDEX IF NOT EXISTS word_states_user ON word_states (user_id, word);
-- The user's own marks: from "I know HSK 1-3", marking while reading, or skipping a word.
CREATE TABLE IF NOT EXISTS word_marks (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	word TEXT NOT NULL,
	mark TEXT NOT NULL CHECK (mark IN ('known','unknown','not_interested')),
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (user_id, word)
);
-- Reading evidence (lookups etc.), private to the user.
CREATE TABLE IF NOT EXISTS word_events (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	word TEXT NOT NULL,
	text_id TEXT,
	kind TEXT NOT NULL CHECK (kind IN ('lookup','explain','card','translate')),
	at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS word_events_user ON word_events (user_id, word, at);

-- "Learn next" lists: built-in (owner NULL) or a user's own.
CREATE TABLE IF NOT EXISTS lists (
	id TEXT PRIMARY KEY,
	owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	description TEXT NOT NULL DEFAULT '',
	created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS list_words (
	list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
	rank INTEGER NOT NULL,
	word TEXT NOT NULL,
	pinyin TEXT,
	gloss TEXT,
	PRIMARY KEY (list_id, rank)
);

-- Texts. No user column, ever.
CREATE TABLE IF NOT EXISTS texts (
	id TEXT PRIMARY KEY,
	title TEXT NOT NULL,
	body TEXT NOT NULL,
	language TEXT NOT NULL DEFAULT 'en',
	model TEXT NOT NULL,
	created_day TEXT NOT NULL,
	length INTEGER NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('private','reviewing','public','rejected','removed')),
	review_json TEXT,
	metrics_json TEXT NOT NULL DEFAULT '{}'
);
CREATE TABLE IF NOT EXISTS text_sections (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	start INTEGER NOT NULL,
	end INTEGER NOT NULL,
	PRIMARY KEY (text_id, position)
);
CREATE TABLE IF NOT EXISTS section_translations (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	language TEXT NOT NULL,
	translation TEXT NOT NULL,
	PRIMARY KEY (text_id, position, language)
);
CREATE TABLE IF NOT EXISTS text_tokens (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	position INTEGER NOT NULL,
	start INTEGER NOT NULL,
	end INTEGER NOT NULL,
	word TEXT NOT NULL,
	kind TEXT NOT NULL,
	PRIMARY KEY (text_id, position)
);
CREATE TABLE IF NOT EXISTS text_vocab (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	word TEXT NOT NULL,
	pinyin TEXT,
	gloss TEXT,
	hsk INTEGER,
	count INTEGER NOT NULL,
	PRIMARY KEY (text_id, word)
);
CREATE INDEX IF NOT EXISTS text_vocab_word ON text_vocab (word);
CREATE TABLE IF NOT EXISTS text_tags (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	kind TEXT NOT NULL CHECK (kind IN ('genre','topic','flag')),
	value TEXT NOT NULL,
	level TEXT CHECK (level IN ('none','mild','strong')),
	PRIMARY KEY (text_id, kind, value)
);
CREATE TABLE IF NOT EXISTS grammar_notes (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	language TEXT NOT NULL,
	notes_json TEXT NOT NULL,
	model TEXT NOT NULL,
	PRIMARY KEY (text_id, language)
);

-- Private: who generated which text, and how. Never exposed to other users.
CREATE TABLE IF NOT EXISTS generations (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	text_id TEXT REFERENCES texts(id) ON DELETE SET NULL,
	state TEXT NOT NULL CHECK (state IN ('planned','writing','repairing','accepted','failed')),
	plan_json TEXT NOT NULL,
	attempts INTEGER NOT NULL DEFAULT 0,
	last_check_json TEXT,
	model TEXT,
	created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS generations_user ON generations (user_id, created_at);

-- Private reading history and feedback.
CREATE TABLE IF NOT EXISTS readings (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	started_at INTEGER NOT NULL,
	finished_at INTEGER,
	position INTEGER NOT NULL DEFAULT 0,
	seconds INTEGER NOT NULL DEFAULT 0,
	lookups INTEGER NOT NULL DEFAULT 0,
	translations INTEGER NOT NULL DEFAULT 0,
	rating TEXT CHECK (rating IN ('easy','right','hard')),
	saved INTEGER NOT NULL DEFAULT 0,
	PRIMARY KEY (user_id, text_id)
);
-- Stories in chapters: the plan for the whole story, private to whoever writes it.
CREATE TABLE IF NOT EXISTS series (
	id TEXT PRIMARY KEY,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	chapters INTEGER NOT NULL,
	request_json TEXT NOT NULL,
	story_plan_json TEXT NOT NULL DEFAULT '[]',
	language TEXT NOT NULL,
	created_at INTEGER NOT NULL
);
-- Small facts about this server, e.g. that the starter texts were added.
CREATE TABLE IF NOT EXISTS app_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
-- Every review the host's model ran, for the daily limit.
CREATE TABLE IF NOT EXISTS review_runs (at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reports (
	text_id TEXT NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	reason TEXT NOT NULL,
	at INTEGER NOT NULL,
	PRIMARY KEY (text_id, user_id)
);
`;

export function openDb(path: string): DatabaseSync {
	const db = new DatabaseSync(path);
	db.exec('PRAGMA journal_mode = WAL');
	db.exec('PRAGMA foreign_keys = ON');
	db.exec(SCHEMA);
	// Columns added after the first schema.
	const cols = (db.prepare("SELECT name FROM pragma_table_info('word_states')").all() as { name: string }[]).map((c) => c.name);
	if (!cols.includes('recent_fails')) db.exec('ALTER TABLE word_states ADD COLUMN recent_fails INTEGER NOT NULL DEFAULT 0');
	const columns = (table: string) => (db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name);
	const textCols = columns('texts');
	if (!textCols.includes('reviewed')) {
		// Texts already public got there through the review (or the admin).
		db.exec('ALTER TABLE texts ADD COLUMN reviewed INTEGER NOT NULL DEFAULT 0');
		db.exec("UPDATE texts SET reviewed = 1 WHERE status = 'public'");
	}
	for (const [col, type] of [['shared_at', 'INTEGER'], ['review_requested_at', 'INTEGER'], ['series_id', 'TEXT'], ['chapter', 'INTEGER']] as const)
		if (!textCols.includes(col)) db.exec(`ALTER TABLE texts ADD COLUMN ${col} ${type}`);
	const userCols = columns('users');
	for (const col of ['email', 'password_hash'])
		if (!userCols.includes(col)) db.exec(`ALTER TABLE users ADD COLUMN ${col} TEXT`);
	// Stored lowercased; NULLs (passkey-only accounts) don't clash.
	db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users(email)');
	const genCols = columns('generations');
	for (const [col, type] of [['series_id', 'TEXT'], ['chapter', 'INTEGER']] as const)
		if (!genCols.includes(col)) db.exec(`ALTER TABLE generations ADD COLUMN ${col} ${type}`);
	return db;
}
