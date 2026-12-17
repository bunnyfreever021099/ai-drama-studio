import { json, redirect } from '@sveltejs/kit';
import { getDb, getEpisodeById, updateEpisode } from '#lib/server/db.js';
import { isImageUploadPath } from '#lib/server/uploads.js';

/** @type {import('./$types').RequestHandler} */
export function GET({ params }) {
	redirect(308, `/studio/${params.projectId}/episodes/${params.episodeId}`);
}

/**
 * Save or clear attached Storyboard Grid images for an episode.
 * @type {import('./$types').RequestHandler}
 */
export async function PATCH({ params, request }) {
	const db = getDb();
	const ep = getEpisodeById(db, params.episodeId);
	if (!ep || String(ep.project_id) !== String(params.projectId)) {
		return json({ error: 'ไม่พบตอนนี้' }, { status: 404 });
	}
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}
	const raw = body?.storyboard_images;
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
		return json({ error: 'ข้อมูลรูป Storyboard ไม่ถูกต้อง' }, { status: 400 });
	}
	/** @type {Record<string, string>} */
	const clean = {};
	for (const [k, v] of Object.entries(raw)) {
		if (v === null || v === '') continue;
		if (!isImageUploadPath(v)) {
			return json({ error: 'พาธรูป Storyboard ไม่ถูกต้อง' }, { status: 400 });
		}
		clean[String(k)] = v;
	}
	const updated = updateEpisode(db, ep.id, { storyboard_images: clean });
	return json({ episode: updated, storyboard_images: clean });
}
