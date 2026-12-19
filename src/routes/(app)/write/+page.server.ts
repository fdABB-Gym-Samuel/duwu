import { getApp } from '../../../lib/server/app';
import { listsFor, listWords } from '../../../lib/server/lists';
import { wordLevels } from '../../../lib/server/learner/knowledge';
import { storyInfo } from '../../../lib/server/generate/service';

export const load = ({ locals, url }) => {
	const app = getApp();
	const user = locals.user!;
	const lists = listsFor(app.db, user.id);
	const s = user.settings as { defaultList?: string };
	let defaultList = lists.find((l) => l.id === s.defaultList)?.id;
	if (!defaultList) {
		// The first HSK 3.0 level with words the reader doesn't know yet.
		const { levels } = wordLevels(app.db, user.id, app.now());
		defaultList =
			lists
				.filter((l) => l.id.startsWith('hsk3-'))
				.find((l) => listWords(app.db, user.id, l.id)!.some((w) => (levels.get(w.word) ?? 'unknown') === 'unknown'))?.id ?? 'freq';
	}
	const lessons = Number((app.db.prepare('SELECT COUNT(*) AS n FROM generations WHERE user_id = ? AND state = ?').get(user.id, 'accepted') as { n: number }).n);
	const series = url.searchParams.get('series');
	return { lists, defaultList, lesson: lessons + 1, story: series ? storyInfo(app, user.id, series) : null };
};
