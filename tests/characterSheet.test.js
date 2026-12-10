import { describe, expect, it } from 'vitest';
import { createAsset, createDatabase, createProject, saveOAuthTokens, saveProjectBible } from '#lib/server/db.js';
import { buildSheetPromptRequest, writeCharacterSheetPrompt } from '#lib/server/characterSheet.js';

function setup() {
	const db = createDatabase(':memory:');
	saveOAuthTokens(db, { access_token: 't', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, has_plan_scope: 1 });
	const project = createProject(db, {
		title: 'ชีต',
		global_style_prompt: 'Photorealistic, moonlit blue grade, deep blacks, film grain'
	});
	saveProjectBible(db, project.id, '## CHARACTER BIBLE\nCHAR-001 (@Rin) ผมบ็อบสั้นสีดำ ไฝใต้ตาซ้าย');
	const rin = createAsset(db, { project_id: project.id, asset_type: 'character', tag_name: '@Rin', visual_desc: 'Thai woman, 27, short black bob' });
	const office = createAsset(db, {
		project_id: project.id,
		asset_type: 'outfit',
		tag_name: '@Rin:Office',
		parent_asset_id: rin.id,
		visual_desc: 'Grey blazer, white blouse, black flats'
	});
	return { db, project, rin, office };
}

/** @param {string} prompt @param {any[]} sent */
const fakeAi = (prompt, sent) => /** @type {typeof fetch} */ (async (_u, init) => {
	sent.push(JSON.parse(String(init?.body)));
	return new Response(JSON.stringify({ output_text: JSON.stringify({ prompt }) }), { headers: { 'content-type': 'application/json' } });
});

describe('character reference-sheet prompts', () => {
	it('gives the AI the sheet rules, the character, its main outfit, the Bible notes and the style medium', () => {
		const { project, rin, office } = setup();
		const req = buildSheetPromptRequest({ asset: rin, project: { ...project, bible_md: '## CHARACTER BIBLE\nCHAR-001 (@Rin) ไฝใต้ตาซ้าย' }, outfits: [office] });
		expect(req.instructions).toContain('ONE person per image');
		expect(req.instructions).toContain('take only the MEDIUM');
		expect(req.input).toContain('Character name: Rin');
		expect(req.input).toContain('Grey blazer');
		expect(req.input).toContain('ไฝใต้ตาซ้าย');
		expect(req.input).toContain('moonlit blue');
		expect(req.input).not.toContain('SAME person');
	});

	it('uses the parent character for an outfit sheet', () => {
		const { project, rin, office } = setup();
		const req = buildSheetPromptRequest({ asset: office, parent: rin, project });
		expect(req.input).toContain('Character name: Rin');
		expect(req.input).toContain('short black bob');
		expect(req.input).toContain('Outfit for this sheet: Grey blazer');
	});

	it('saves the prompt, and starts with the SAME-person line when a photo was uploaded', async () => {
		const { db, project } = setup();
		const withPhoto = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Kong',
			visual_desc: 'Thai man, 31',
			image_path: '/uploads/kong.png'
		});
		/** @type {any[]} */
		const sent = [];
		const saved = await writeCharacterSheetPrompt({ db, assetId: withPhoto.id, fetchFn: fakeAi('Character reference sheet of ONE man...', sent) });
		expect(sent[0].text.format.name).toBe('character_sheet_prompt');
		expect(saved.sheet_prompt).toMatch(/^Create a character reference sheet of the SAME person/);
		expect(saved.sheet_prompt).toContain('Character reference sheet of ONE man');
	});

	it('refuses sets and props', async () => {
		const { db, project } = setup();
		const set = createAsset(db, { project_id: project.id, asset_type: 'location', tag_name: '@BG_Office', visual_desc: 'Office' });
		await expect(writeCharacterSheetPrompt({ db, assetId: set.id, fetchFn: fakeAi('x', []) })).rejects.toThrow(/เฉพาะตัวละคร/);
	});
});
