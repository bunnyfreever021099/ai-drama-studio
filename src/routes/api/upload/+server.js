import { json } from '@sveltejs/kit';
import { UploadValidationError, saveUploadedFile, saveUploadedImage } from '#lib/server/uploads.js';

/** @type {import('./$types').RequestHandler} */
export async function POST({ request }) {
	try {
		const formData = await request.formData();
		const file = formData.get('file');
		const scope = String(formData.get('scope') ?? '').trim().toLowerCase();
		if (!(file instanceof File)) {
			return json({ error: 'กรุณาแนบไฟล์ในฟิลด์ file' }, { status: 400 });
		}

		const result = scope === 'image' ? await saveUploadedImage(file) : await saveUploadedFile(file);
		return json(result);
	} catch (err) {
		if (err instanceof UploadValidationError) {
			return json({ error: err.message }, { status: err.status });
		}
		const message = err instanceof Error ? err.message : 'อัปโหลดไฟล์ไม่สำเร็จ';
		return json({ error: message }, { status: 500 });
	}
}
