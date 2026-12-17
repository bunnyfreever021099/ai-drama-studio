import sheetRules from '../skills/character-sheet.md?raw';
import { getAssetById, getProjectById, listAssetsByProject, saveAssetSheetPrompt } from '#lib/server/db.js';
import { DEFAULT_MODEL, callResponsesStructured, throwIfAborted } from '#lib/server/openai.js';

/**
 * Character reference-sheet prompts, written by the AI from the rules in
 * src/lib/skills/character-sheet.md (one person, three full-body views + a
 * close-up, neutral studio light, series style MEDIUM only).
 */

export const SHEET_PROMPT_SCHEMA = {
	type: 'json_schema',
	name: 'character_sheet_prompt',
	strict: true,
	schema: {
		type: 'object',
		properties: { prompt: { type: 'string' } },
		required: ['prompt'],
		additionalProperties: false
	}
};

const SAME_PERSON_LINE =
	'Create a character reference sheet of the SAME person shown in the attached image. Keep the face, hairstyle, makeup, outfit, shoes and accessories exactly the same. Do not redesign anything.';

const TASK = `

---

## Your task in AI Drama Studio
Write ONE image prompt in English for a character reference sheet, following the rules and the "Prompt shape to write" above exactly.
- Fill every slot (face shape, eyes, brows, nose, lips, skin, hair, body/height, outfit, accessories, distinctive marks) with concrete visible features: shape, colour, length. Infer sensible concrete details that fit the description and story when a slot is not given; never leave a slot empty and never use summary labels.
- Name: use the character's short English name without the @ sign; the name must not appear in the image.
- Style line: take only the MEDIUM from the series visual style (e.g. "photorealistic with natural skin texture", "clean anime cel style"). Drop its colour grade, lighting mood, lens and film-grain words.
- If the input says reference photos were uploaded, the prompt must start with the "SAME person" line from the rules.
- Return only the prompt text in \`prompt\` (no notes, no Markdown).`;

/**
 * Find what the Bible says about a character (its Character Profile / Identity
 * Lock), by locating the lines around the character's tag.
 * @param {string} bible @param {string} tag
 */
function bibleExcerpt(bible, tag) {
	const text = String(bible ?? '');
	const at = text.indexOf(tag);
	if (at < 0) return '';
	return text.slice(Math.max(0, at - 300), at + 2500);
}

/**
 * Build the request for one character or outfit.
 * @param {{ asset: any, parent?: any | null, project: any, outfits?: any[] }} p
 */
export function buildSheetPromptRequest({ asset, parent = null, project, outfits = [] }) {
	const who = asset.asset_type === 'outfit' ? parent ?? asset : asset;
	const name = String(who.tag_name).replace(/^@/, '').split(':')[0];
	const outfit =
		asset.asset_type === 'outfit'
			? asset.visual_desc
			: outfits.length
				? `${outfits[0].visual_desc} (main outfit ${outfits[0].tag_name})`
				: '(take the clothes from the character description, or design a plain everyday outfit that fits)';
	const input = [
		`Character name: ${name}`,
		`Character description: ${who.visual_desc}`,
		`Outfit for this sheet: ${outfit}`,
		`Series visual style (take the MEDIUM only): ${project.global_style_prompt || 'photorealistic'}`,
		bibleExcerpt(project.bible_md, who.tag_name) ? `From the Story Bible (Thai):\n${bibleExcerpt(project.bible_md, who.tag_name)}` : '',
		asset.image_path ? 'Reference photos were uploaded for this character: start with the SAME person line.' : ''
	]
		.filter(Boolean)
		.join('\n\n');
	return { instructions: sheetRules + TASK, input };
}

/**
 * Write and save the reference-sheet prompt for a character or outfit.
 * @param {{ db: any, assetId: number | string, model?: string, signal?: AbortSignal | null, fetchFn?: typeof fetch }} p
 */
export async function writeCharacterSheetPrompt({ db, assetId, model = DEFAULT_MODEL, signal = null, fetchFn = fetch }) {
	throwIfAborted(signal);
	const asset = getAssetById(db, assetId);
	if (!asset) throw new Error('ไม่พบตัวละครนี้');
	if (asset.asset_type !== 'character' && asset.asset_type !== 'outfit') {
		throw new Error('ชีตตัวละครทำได้เฉพาะตัวละครหรือชุดของตัวละคร');
	}
	const project = getProjectById(db, asset.project_id);
	const all = /** @type {any[]} */ (listAssetsByProject(db, asset.project_id));
	const parent = asset.parent_asset_id ? all.find((a) => a.id === asset.parent_asset_id) : null;
	const outfits = all.filter((a) => a.asset_type === 'outfit' && a.parent_asset_id === asset.id);

	const { instructions, input } = buildSheetPromptRequest({ asset, parent, project, outfits });
	const refImages = [asset.image_path, parent?.image_path].filter(
		(p, idx, arr) => typeof p === 'string' && p.startsWith('/uploads/') && arr.indexOf(p) === idx
	);
	const ai = await callResponsesStructured({
		db,
		instructions,
		input,
		schema: SHEET_PROMPT_SCHEMA,
		images: refImages,
		model,
		signal,
		fetchFn
	});
	throwIfAborted(signal);
	let prompt = String(ai.data?.prompt ?? '').trim();
	if (!prompt) throw new Error('AI ไม่ได้ส่ง Prompt กลับมา');
	// Uploaded photos: the rules require this exact opening line.
	if (asset.image_path && !prompt.startsWith(SAME_PERSON_LINE)) prompt = `${SAME_PERSON_LINE}\n${prompt}`;
	return saveAssetSheetPrompt(db, asset.id, prompt);
}
