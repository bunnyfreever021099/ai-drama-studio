import { redirect } from '@sveltejs/kit';

/** Old story overview now lives in the chat Studio. @type {import('./$types').RequestHandler} */
export function GET({ params }) {
	redirect(308, `/studio/${params.projectId}`);
}
