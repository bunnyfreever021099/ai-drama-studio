import { json } from '@sveltejs/kit';
import {
	getDb,
	getEpisodeById,
	getPreviousShot,
	getProjectById,
	getShotById,
	listAssetsByProject,
	updateShot
} from '#lib/server/db.js';
import { OAuthRequiredError } from '#lib/server/oauth.js';
import { rewriteSingleShot } from '#lib/server/openai.js';
import { estimateSpeechDuration } from '#lib/utils/speechTimer.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
	const db = getDb();
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}

	const shotId = Number(body?.shotId);
	const mode = body?.mode;
	if (!Number.isInteger(shotId) || shotId <= 0) {
		return json({ error: 'กรุณาระบุ shotId ที่ถูกต้อง' }, { status: 400 });
	}
	if (mode !== 'safe_rewrite' && mode !== 'custom_edit') {
		return json({ error: "mode ต้องเป็น 'safe_rewrite' หรือ 'custom_edit'" }, { status: 400 });
	}

	const shot = getShotById(db, shotId);
	if (!shot) {
		return json({ error: 'ไม่พบช็อตที่ต้องการแก้ไข' }, { status: 404 });
	}

	const episode = getEpisodeById(db, shot.episode_id);
	const project = episode ? getProjectById(db, episode.project_id) : null;
	if (!episode || !project) {
		return json({ error: 'ไม่พบข้อมูลตอนหรือโปรเจกต์ของช็อตนี้' }, { status: 404 });
	}

	const previousShot = getPreviousShot(db, episode.id, shot.shot_order);
	const allProjectAssets = listAssetsByProject(db, project.id);

	try {
		const aiResult = await rewriteSingleShot({
			db,
			shot,
			previousShot,
			project,
			episode,
			allProjectAssets,
			mode,
			userInstruction: body?.userInstruction ? String(body.userInstruction) : undefined
		});

		const updatedShot = updateShot(db, shot.id, {
			...aiResult.shotPatch,
			estimated_duration: estimateSpeechDuration(aiResult.shotPatch.dialogue)
		});

		return json({
			shot: updatedShot,
			rewrite_notes: aiResult.rewrite_notes,
			model: aiResult.model
		});
	} catch (err) {
		if (err instanceof OAuthRequiredError) {
			return json({ error: err.message, code: 'OAUTH_REQUIRED' }, { status: 401 });
		}
		const message = err instanceof Error ? err.message : 'ไม่สามารถแก้ Prompt ได้';
		return json({ error: message }, { status: 500 });
	}
}
