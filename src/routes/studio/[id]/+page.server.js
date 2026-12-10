import { getDb, listProjectMessages } from '#lib/server/db.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ params }) {
	return {
		messages: listProjectMessages(getDb(), params.id)
	};
}
