import { json } from '@sveltejs/kit';
import { writeCharacterSheetPrompt } from '#lib/server/characterSheet.js';
import { getDb } from '#lib/server/db.js';
import { OAuthRequiredError } from '#lib/server/oauth.js';
import { isAbortError } from '#lib/server/openai.js';

/** Ask the AI to write this character's reference-sheet prompt. @type {import('./$types').RequestHandler} */
export async function POST({ params, request }) {
	try {
		const asset = await writeCharacterSheetPrompt({
			db: getDb(),
			assetId: params.assetId,
			signal: request.signal
		});
		return json({ asset });
	} catch (err) {
		if (isAbortError(err, request.signal)) {
			return json({ error: 'หยุดการเขียน Prompt แล้ว', code: 'CANCELLED' }, { status: 499 });
		}
		if (err instanceof OAuthRequiredError) {
			return json({ error: err.message, code: 'OAUTH_REQUIRED' }, { status: 401 });
		}
		return json({ error: err instanceof Error ? err.message : 'เขียน Prompt ไม่สำเร็จ' }, { status: 400 });
	}
}
