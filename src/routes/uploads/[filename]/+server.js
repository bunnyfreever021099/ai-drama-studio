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
		/** @type {Record<string, string>} */
		const headers = {
			'content-type':
				resolved.category === 'text' ? 'text/plain; charset=utf-8' : resolved.mimeType,
			'content-length': String(bytes.byteLength),
			'x-content-type-options': 'nosniff',
			'cache-control': 'public, max-age=31536000, immutable'
		};
		if (resolved.category !== 'image') {
			headers['content-security-policy'] = "default-src 'none'; sandbox";
		}
		if (resolved.category === 'document' && resolved.ext !== '.pdf') {
			headers['content-disposition'] = 'attachment';
		}
		return new Response(bytes, { status: 200, headers });
	} catch {
		error(404, 'File not found');
	}
}
