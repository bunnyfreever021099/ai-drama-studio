import { getDb, listProjectsWithSummaries } from '#lib/server/db.js';
import { runningProjectIds } from '#lib/server/jobs.js';
import { getAuthStatus } from '#lib/server/oauth.js';

/** Data every Studio page needs: sign-in state, the story list, which stories the AI is busy on. */
/** @type {import('./$types').LayoutServerLoad} */
export async function load() {
	const db = getDb();
	return {
		authStatus: getAuthStatus(db),
		projects: listProjectsWithSummaries(db),
		runningProjectIds: runningProjectIds()
	};
}
