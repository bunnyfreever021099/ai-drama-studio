import { redirect } from '@sveltejs/kit';

/** @type {import('./$types').RequestHandler} */
export function GET({ params }) {
	redirect(308, `/studio/${params.projectId}/episodes/${params.episodeId}`);
}
