import { json } from '@sveltejs/kit';
import { getDb } from '#lib/server/db.js';
import { ChatTurnError, startChatTurn } from '#lib/server/jobs.js';

/**
 * Start an AI Director turn in the background and return right away.
 * The page follows progress through GET /api/studio/job.
 * @type {import('./$types').RequestHandler}
 */
export async function POST({ request }) {
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}
	const rawId = Number(body?.projectId);
	try {
		const { projectId } = startChatTurn({
			db: getDb(),
			projectId: Number.isInteger(rawId) && rawId > 0 ? rawId : null,
			message: body?.message,
			attachments: body?.attachments,
			images: body?.images,
			retry: Boolean(body?.retry)
		});
		return json({ projectId });
	} catch (err) {
		if (err instanceof ChatTurnError) return json({ error: err.message }, { status: err.status });
		throw err;
	}
}
