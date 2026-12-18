import { error } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { readText, TextError } from '../../../../lib/server/texts/read';
import { listSources } from '../../../../lib/server/learner/sources';

export const load = ({ params, locals }) => {
	const app = getApp();
	const user = locals.user!;
	try {
		const text = readText(app.db, user.id, params.id, app.now());
		const local = listSources(app.db, user.id).find((s) => s.kind === 'ankiconnect-local');
		const lesson = Number(
			(app.db.prepare('SELECT COUNT(*) AS n FROM readings WHERE user_id = ? AND started_at <= COALESCE((SELECT started_at FROM readings WHERE user_id = ? AND text_id = ?), ?)').get(user.id, user.id, params.id, app.now()) as { n: number }).n
		);
		return { text, ankiUrl: local?.config.url ?? null, lesson: Math.max(1, lesson + (text.reading ? 0 : 1)) };
	} catch (e) {
		if (e instanceof TextError) error(404, 'No such text');
		throw e;
	}
};
