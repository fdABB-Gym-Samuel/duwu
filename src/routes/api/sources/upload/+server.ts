import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { ApiError, handle, requireUser } from '../../../../lib/server/api';
import { inspectUpload, receiveUpload } from '../../../../lib/server/learner/sources';

const MAX_BYTES = 300 * 1024 * 1024;

/**
 * POST /api/sources/upload (multipart: file, and mapping as JSON)
 * Without a mapping: returns the export's decks and fields. With one: reads
 * the words and replaces the reader's earlier upload.
 */
export const POST = ({ request, locals }) =>
	handle(async () => {
		const user = requireUser(locals);
		const form = await request.formData().catch(() => {
			throw new ApiError('Expected a file upload');
		});
		const file = form.get('file');
		if (!(file instanceof File)) throw new ApiError('Choose an .apkg or .colpkg file');
		if (file.size > MAX_BYTES) throw new ApiError('That file is too large (300 MB at most)');
		const pkg = new Uint8Array(await file.arrayBuffer());
		const mapping = form.get('mapping');
		if (typeof mapping !== 'string') return json(inspectUpload(pkg));
		let m;
		try {
			m = JSON.parse(mapping);
		} catch {
			throw new ApiError('Invalid mapping');
		}
		return json({ source: receiveUpload(getApp().sources, user.id, pkg, file.name, m) });
	});
