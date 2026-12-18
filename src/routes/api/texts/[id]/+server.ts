import { json } from '@sveltejs/kit';
import { getApp } from '../../../../lib/server/app';
import { handle, requireUser } from '../../../../lib/server/api';
import { readText } from '../../../../lib/server/texts/read';

/** GET /api/texts/:id: the text for the reader, with their level on every word. */
export const GET = ({ params, locals }) => handle(() => json(readText(getApp().db, requireUser(locals).id, params.id, getApp().now())));
