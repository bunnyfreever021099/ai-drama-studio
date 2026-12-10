import { json } from '@sveltejs/kit';
import { UploadValidationError, saveUploadedImage } from '#lib/server/uploads.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
	try {
		const formData = await request.formData();
		const file = formData.get('file');
		if (!(file instanceof File)) {
			return json({ error: 'กรุณาแนบไฟล์รูปภาพในฟิลด์ file' }, { status: 400 });
		}

		const result = await saveUploadedImage(file);
		return json(result);
	} catch (err) {
		if (err instanceof UploadValidationError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : 'อัปโหลดรูปภาพไม่สำเร็จ';
		return json({ error: message }, { status: 500 });
	}
}
