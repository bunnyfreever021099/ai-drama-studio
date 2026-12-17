import { json } from '@sveltejs/kit';
import {
	archiveProjectChatSession,
	getDb,
	getProjectById,
	listProjectChatSessions,
	resumeProjectChatSession
} from '#lib/server/db.js';
import { ChatTurnError, clearJob, isRunning, startChatTurn } from '#lib/server/jobs.js';

/**
 * List archived chat sessions for a project (used by `/resume`).
 * @type {import('./$types').RequestHandler}
 */
export async function GET({ url }) {
	const rawId = Number(url.searchParams.get('projectId'));
	if (!Number.isInteger(rawId) || rawId <= 0) {
		return json({ error: 'projectId ไม่ถูกต้อง' }, { status: 400 });
	}
	const db = getDb();
	if (!getProjectById(db, rawId)) {
		return json({ error: 'ไม่พบเรื่องนี้' }, { status: 404 });
	}
	return json({ sessions: listProjectChatSessions(db, rawId) });
}

/**
 * Start an AI Director turn in the background and return right away,
 * or handle `/new` and `/resume` session switching.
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
	const projectId = Number.isInteger(rawId) && rawId > 0 ? rawId : null;
	const db = getDb();
	const trimmed = String(body?.message ?? '').trim().toLowerCase();

	if (trimmed === '/new') {
		if (!projectId || !getProjectById(db, projectId)) {
			return json({ error: 'ไม่พบเรื่องนี้' }, { status: 404 });
		}
		if (isRunning(projectId)) {
			return json({ error: 'AI กำลังทำงานอยู่ กรุณากดหยุดก่อนเริ่มแชตใหม่' }, { status: 409 });
		}
		archiveProjectChatSession(db, projectId);
		clearJob(projectId);
		return json({ projectId, cleared: true });
	}

	const resumeId = Number(body?.resumeSessionId);
	if (Number.isInteger(resumeId) && resumeId > 0) {
		if (!projectId || !getProjectById(db, projectId)) {
			return json({ error: 'ไม่พบเรื่องนี้' }, { status: 404 });
		}
		if (isRunning(projectId)) {
			return json({ error: 'AI กำลังทำงานอยู่ กรุณากดหยุดก่อนสลับแชต' }, { status: 409 });
		}
		const resumed = resumeProjectChatSession(db, projectId, resumeId);
		if (!resumed) {
			return json({ error: 'ไม่พบ Session แชตที่เลือก' }, { status: 404 });
		}
		clearJob(projectId);
		return json({ projectId, resumed: true, session: resumed });
	}

	try {
		const started = startChatTurn({
			db,
			projectId,
			message: body?.message,
			attachments: body?.attachments,
			images: body?.images,
			retry: Boolean(body?.retry)
		});
		return json({ projectId: started.projectId });
	} catch (err) {
		if (err instanceof ChatTurnError) return json({ error: err.message }, { status: err.status });
		throw err;
	}
}
