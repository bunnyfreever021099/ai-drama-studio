import { json } from '@sveltejs/kit';
import { cancelJob, getJob } from '#lib/server/jobs.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url }) {
	const projectId = Number(url.searchParams.get('projectId'));
	if (!Number.isInteger(projectId) || projectId <= 0) {
		return json({ error: 'projectId ไม่ถูกต้อง' }, { status: 400 });
	}
	return json({ job: getJob(projectId) });
}

/** @type {import('./$types').RequestHandler} */
export async function DELETE({ url, request }) {
	let projectId = Number(url.searchParams.get('projectId'));
	if ((!Number.isInteger(projectId) || projectId <= 0) && request.headers.get('content-type')?.includes('application/json')) {
		try {
			const body = await request.json();
			projectId = Number(body?.projectId);
		} catch {
			// invalid JSON body handled below as 400
		}
	}
	if (!Number.isInteger(projectId) || projectId <= 0) {
		return json({ error: 'projectId ไม่ถูกต้อง' }, { status: 400 });
	}
	const { cancelled, job } = cancelJob(projectId);
	return json({ cancelled, job });
}
