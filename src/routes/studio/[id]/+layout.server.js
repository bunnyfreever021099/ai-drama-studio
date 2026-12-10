import { error } from '@sveltejs/kit';
import { getDb, getProjectById, listAssetsByProject, listEpisodesByProject } from '#lib/server/db.js';
import { getJob } from '#lib/server/jobs.js';

/**
 * Shared by every tab of a story (chat, episodes, pictures) so the header,
 * tab counts and AI status are the same everywhere.
 * @type {import('./$types').LayoutServerLoad}
 */
export async function load({ params }) {
	const db = getDb();
	const project = getProjectById(db, params.id);
	if (!project) error(404, 'ไม่พบเรื่องนี้');
	return {
		project,
		episodes: listEpisodesByProject(db, project.id),
		assets: listAssetsByProject(db, project.id),
		job: getJob(project.id)
	};
}
