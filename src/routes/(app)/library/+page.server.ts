import { getApp } from '../../../lib/server/app';
import { library } from '../../../lib/server/texts/library';

export const load = ({ locals }) => {
	const app = getApp();
	const user = locals.user!;
	const s = user.settings as { allowStrong?: string[]; hideFlags?: string[]; showUnreviewed?: boolean };
	return {
		texts: library(
			app.db,
			user.id,
			{ sort: 'suggested', allowStrong: s.allowStrong ?? [], hide: s.hideFlags ?? [], unreviewed: s.showUnreviewed !== false, limit: 1000 },
			app.now()
		),
		hasSources: !!app.db.prepare('SELECT 1 FROM word_states WHERE user_id = ? UNION SELECT 1 FROM word_marks WHERE user_id = ? LIMIT 1').get(user.id, user.id)
	};
};
