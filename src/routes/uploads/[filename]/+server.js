import fs from 'node:fs/promises';
import { error } from '@sveltejs/kit';
import { resolveUploadFile } from '#lib/server/uploads.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ params }) {
	const resolved = resolveUploadFile(params.filename);
	if (!resolved) {
		error(404, 'File not found');
	}

	try {
		const bytes = await fs.readFile(resolved.filePath);
		return new Response(bytes, {
			status: 200,
			headers: {
				'content-type': resolved.mimeType,
				'content-length': String(bytes.byteLength),
				'cache-control': 'public, max-age=31536000, immutable'
			}
		});
	} catch {
		error(404, 'File not found');
	}
}
