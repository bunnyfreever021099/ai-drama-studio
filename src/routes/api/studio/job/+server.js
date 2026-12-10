import { json } from '@sveltejs/kit';
import { getJob } from '#lib/server/jobs.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url }) {
	const projectId = Number(url.searchParams.get('projectId'));
	if (!Number.isInteger(projectId) || projectId <= 0) {
		return json({ error: 'projectId ไม่ถูกต้อง' }, { status: 400 });
	}
	return json({ job: getJob(projectId) });
}
