import { json } from '@sveltejs/kit';
import { deleteShot, getDb, getShotById, updateShot } from '#lib/server/db.js';
import {
	estimateSpeechDuration,
	normalizeDurationSeconds
} from '#lib/utils/speechTimer.js';

/** @type {import('./$types').RequestHandler} */
export async function PATCH({ params, request }) {
	const db = getDb();
	const shotId = Number(params.shotId);
	if (!Number.isInteger(shotId) || shotId <= 0) {
		return json({ error: 'Invalid shotId' }, { status: 400 });
	}

	const existing = getShotById(db, shotId);
	if (!existing) {
		return json({ error: 'Shot not found' }, { status: 404 });
	}

	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}

	/** @type {Record<string, any>} */
	const patch = {};
	const allowedKeys = [
		'shot_order',
		'shot_size',
		'used_tags',
		'dialogue',
		'estimated_duration',
		'image_prompt',
		'video_prompt',
		'audio_prompt',
		'is_extend',
		'is_lipsync',
		'status'
	];

	for (const key of allowedKeys) {
		if (body[key] !== undefined) {
			patch[key] = body[key];
		}
	}

	if (patch.estimated_duration !== undefined) {
		patch.estimated_duration = normalizeDurationSeconds(
			patch.estimated_duration,
			existing.estimated_duration
		);
	}

	if (patch.dialogue !== undefined && patch.estimated_duration === undefined) {
		patch.estimated_duration = estimateSpeechDuration(patch.dialogue);
	}

	try {
		const updated = updateShot(db, shotId, patch);
		return json({ shot: updated });
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Failed to update shot';
		return json({ error: message }, { status: 400 });
	}
}

/** @type {import('./$types').RequestHandler} */
export async function DELETE({ params }) {
	const db = getDb();
	const shotId = Number(params.shotId);
	if (!Number.isInteger(shotId) || shotId <= 0) {
		return json({ error: 'Invalid shotId' }, { status: 400 });
	}

	const deleted = deleteShot(db, shotId);
	if (!deleted) {
		return json({ error: 'Shot not found' }, { status: 404 });
	}

	return json({ deleted: true, id: shotId });
}
