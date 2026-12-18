import { getApp } from '../../../lib/server/app';
import { listSources } from '../../../lib/server/learner/sources';
import { listsFor } from '../../../lib/server/lists';
import { listInvites } from '../../../lib/server/auth';
import { waitingForAdmin } from '../../../lib/server/texts/library';

export const load = ({ locals }) => {
	const app = getApp();
	const user = locals.user!;
	const passkeys = app.db.prepare('SELECT id, created_at FROM passkeys WHERE user_id = ? ORDER BY created_at').all(user.id) as { id: string; created_at: number }[];
	const codesLeft = Number((app.db.prepare('SELECT COUNT(*) AS n FROM recovery_codes WHERE user_id = ? AND used_at IS NULL').get(user.id) as { n: number }).n);
	return {
		sources: listSources(app.db, user.id),
		lists: listsFor(app.db, user.id).filter((l) => !l.own),
		origin: app.config.origin,
		passkeys: passkeys.map((p) => ({ id: p.id.slice(0, 8), createdAt: Number(p.created_at) })),
		codesLeft,
		admin: user.isAdmin ? { invites: listInvites(app.db), queue: waitingForAdmin(app.db), automatic: app.hasReviewer } : null
	};
};
