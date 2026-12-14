import { json } from '@sveltejs/kit';
import { getAssetById, getDb, updateAsset } from '#lib/server/db.js';
import { isImageUploadPath } from '#lib/server/uploads.js';

/**
 * Set or clear a character/set reference picture.
 * @type {import('./$types').RequestHandler}
 */
export async function PATCH({ params, request }) {
	const db = getDb();
	const assetId = Number(params.assetId);
	if (!Number.isInteger(assetId) || !getAssetById(db, assetId)) {
		return json({ error: 'ไม่พบรายการนี้' }, { status: 404 });
	}
	let body;
	try {
		body = await request.json();
	} catch {
		return json({ error: 'Invalid JSON payload' }, { status: 400 });
	}
	const raw = body?.image_path;
	if (raw !== null && !isImageUploadPath(raw)) {
		return json({ error: 'รูปไม่ถูกต้อง' }, { status: 400 });
	}
	const asset = updateAsset(db, assetId, { image_path: raw });
	return json({ asset });
}
