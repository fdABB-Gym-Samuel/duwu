import { getApp } from '../../../lib/server/app';
import { shelf } from '../../../lib/server/texts/read';
import { listsFor } from '../../../lib/server/lists';

export const load = ({ locals }) => {
	const app = getApp();
	const user = locals.user!;
	return { texts: shelf(app.db, user.id), lists: listsFor(app.db, user.id).filter((l) => l.own) };
};
