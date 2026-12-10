import { redirect } from '@sveltejs/kit';
import { getDb, listEpisodesByProject } from '#lib/server/db.js';

/**
 * "ตอนและช็อต" tab without a chosen episode: open the one most likely being worked
 * on (has shots, not all done), else the first with shots, else the first.
 * @type {import('./$types').RequestHandler}
 */
export function GET({ params }) {
	const episodes = listEpisodesByProject(getDb(), params.id);
	const target =
		episodes.find((/** @type {any} */ ep) => ep.shot_count && ep.completed_shot_count < ep.shot_count) ??
		episodes.find((/** @type {any} */ ep) => ep.shot_count) ??
		episodes[0];
	redirect(307, target ? `/studio/${params.id}/episodes/${target.id}` : `/studio/${params.id}`);
}
