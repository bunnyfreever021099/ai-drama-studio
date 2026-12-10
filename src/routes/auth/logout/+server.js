import { json, redirect } from '@sveltejs/kit';
import { revokeAndClearSession } from '#lib/server/oauth.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
	await revokeAndClearSession();

	const accept = request.headers.get('accept') || '';
	if (accept.includes('application/json')) {
		return json({ ok: true });
	}
	redirect(303, '/');
}
