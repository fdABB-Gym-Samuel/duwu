import { json } from '@sveltejs/kit';
import { READ_SIZES, ZH_FONTS } from '../../../lib/fonts';
import { getApp } from '../../../lib/server/app';
import { ApiError, body, handle, requireUser } from '../../../lib/server/api';
import { FLAGS } from '../../../lib/generate/genres';
import { MAX_READ_TO_LEARN } from '../../../lib/server/learner/knowledge';
import { MAX_COVERAGE, MIN_COVERAGE } from '../../../lib/server/plan/plan';

const LANGUAGES = ['en', 'sv', 'de', 'fr', 'es'];

/** PATCH /api/me {name?, language?, settings?}: the reader's own settings. */
export const PATCH = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const app = getApp();
		const b = await body<{ name?: string; language?: string; settings?: Record<string, unknown> }>(request);
		if (b.name !== undefined) {
			const name = String(b.name).trim();
			if (!name || name.length > 40) throw new ApiError('Choose a name of 1–40 characters');
			app.db.prepare('UPDATE users SET name = ? WHERE id = ?').run(name, user.id);
		}
		if (b.language !== undefined) {
			if (!LANGUAGES.includes(String(b.language))) throw new ApiError('Unsupported language');
			app.db.prepare('UPDATE users SET language = ? WHERE id = ?').run(b.language, user.id);
		}
		if (b.settings !== undefined) {
			const s = { ...user.settings };
			const flags = (v: unknown) => (Array.isArray(v) ? v.filter((f) => (FLAGS as readonly string[]).includes(f)) : []);
			if ('allowStrong' in b.settings) s.allowStrong = flags(b.settings.allowStrong);
			if ('hideFlags' in b.settings) s.hideFlags = flags(b.settings.hideFlags);
			if ('zhFont' in b.settings) {
				if (!(String(b.settings.zhFont) in ZH_FONTS)) throw new ApiError('Unknown font');
				s.zhFont = String(b.settings.zhFont);
			}
			if ('readSize' in b.settings) {
				if (!(String(b.settings.readSize) in READ_SIZES)) throw new ApiError('Unknown text size');
				s.readSize = String(b.settings.readSize);
			}
			if ('readToLearn' in b.settings) {
				const n = Number(b.settings.readToLearn);
				if (!Number.isInteger(n) || n < 0 || n > MAX_READ_TO_LEARN) throw new ApiError(`Choose 0–${MAX_READ_TO_LEARN} texts`);
				s.readToLearn = n;
			}
			if ('showUnreviewed' in b.settings) s.showUnreviewed = b.settings.showUnreviewed !== false;
			if ('targetCoverage' in b.settings) {
				const t = Number(b.settings.targetCoverage);
				if (!(t >= MIN_COVERAGE && t <= MAX_COVERAGE)) throw new ApiError('Difficulty out of range');
				s.targetCoverage = t;
			}
			if ('defaultList' in b.settings) s.defaultList = String(b.settings.defaultList).slice(0, 100);
			app.db.prepare('UPDATE users SET settings_json = ? WHERE id = ?').run(JSON.stringify(s), user.id);
		}
		return json({ ok: true });
	});
