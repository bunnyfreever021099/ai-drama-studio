import { json } from '@sveltejs/kit';
import { writeCharacterSheetPrompt } from '#lib/server/characterSheet.js';
import { getDb } from '#lib/server/db.js';
import { OAuthRequiredError } from '#lib/server/oauth.js';

/** Ask the AI to write this character's reference-sheet prompt. @type {import('./$types').RequestHandler} */
export async function POST({ params }) {
	try {
		const asset = await writeCharacterSheetPrompt({ db: getDb(), assetId: params.assetId });
		return json({ asset });
	} catch (err) {
		if (err instanceof OAuthRequiredError) {
			return json({ error: err.message, code: 'OAUTH_REQUIRED' }, { status: 401 });
		}
		return json({ error: err instanceof Error ? err.message : 'เขียน Prompt ไม่สำเร็จ' }, { status: 400 });
	}
}
