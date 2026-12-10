import { error } from '@sveltejs/kit';
import { getDb, getEpisodeById, listShotsByEpisode } from '#lib/server/db.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ params }) {
	const db = getDb();
	const episode = getEpisodeById(db, params.episodeId);
	if (!episode || episode.project_id !== Number(params.id)) error(404, 'ไม่พบตอนนี้');
	return { episode, shots: listShotsByEpisode(db, episode.id) };
}
