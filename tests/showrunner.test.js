import { describe, expect, it } from 'vitest';
import {
	createDatabase,
	createEpisode,
	createProject,
	getEpisodeById,
	getStageArtifact,
	listAssetsByProject,
	saveOAuthTokens,
	saveProjectBible,
	updateEpisode
} from '#lib/server/db.js';
import { buildFoundationRequest, writeEpisodeScript } from '#lib/server/showrunner.js';

/** @param {any} payload @param {any[]} sent */
function fakeAi(payload, sent) {
	/** @type {typeof fetch} */
	return async (_url, init) => {
		sent.push(JSON.parse(String(init?.body)));
		return new Response(JSON.stringify({ output_text: JSON.stringify(payload) }), {
			headers: { 'content-type': 'application/json' }
		});
	};
}

describe('Series Showrunner skill in the app', () => {
	it('uses the skill for a new story and tells it not to ask the opening question', () => {
		const req = buildFoundationRequest({ idea: 'นางร้ายกลับใจ' });
		expect(req.instructions).toContain('# Series Showrunner');
		expect(req.instructions).toContain('ไม่ต้องถามคำถามเปิดตามข้อ 0.1');
		expect(req.instructions).toContain('bible_markdown');
		expect(req.input).toContain('นางร้ายกลับใจ');
	});

	it('continues an existing story with its Bible as Canon and the latest Continuity Notes', () => {
		const req = buildFoundationRequest({
			idea: 'ทำ EP 3 ต่อ',
			existing: {
				project: { title: 'เรื่องเดิม', aspect_ratio: '9:16', bible_md: '## SERIES BIBLE\nCHAR-001 (@Rin)' },
				assets: [{ tag_name: '@Rin', asset_type: 'character', visual_desc: 'Thai woman' }],
				episodes: [
					{ episode_number: 1, title: 'หนึ่ง', outline: 'เปิด', continuity_md: 'EP1 notes' },
					{ episode_number: 2, title: 'สอง', outline: 'กลาง', continuity_md: 'EP2 handoff' }
				]
			}
		});
		expect(req.instructions).toContain('โหมดเขียนตอนต่อ (ข้อ 0.3)');
		expect(req.instructions).toContain('เริ่มที่ EP 3');
		expect(req.input).toContain('CHAR-001 (@Rin)');
		expect(req.input).toContain('EP2 handoff');
		expect(req.input).not.toContain('EP1 notes');
	});

	it('writes one episode from the previous handoff and saves script, notes and new cast', async () => {
		const db = createDatabase(':memory:');
		saveOAuthTokens(db, { access_token: 't', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, has_plan_scope: 1 });
		const project = createProject(db, { title: 'สัญญาลับ' });
		saveProjectBible(db, project.id, '## SERIES BIBLE\nCHAR-001 (@Rin) ห้ามเปลี่ยนทรงผม');
		const ep1 = createEpisode(db, { project_id: project.id, episode_number: 1, title: 'เปิด', raw_script: 'บท EP1' });
		updateEpisode(db, ep1.id, { outline: 'รินเจอสัญญา', continuity_md: '**Next Episode Handoff**\n- รินอยู่ในลิฟต์' });
		const ep2 = createEpisode(db, { project_id: project.id, episode_number: 2, title: 'ลิฟต์' });
		updateEpisode(db, ep2.id, { outline: 'รินถูกขังในลิฟต์' });

		/** @type {any[]} */
		const sent = [];
		await writeEpisodeScript({
			db,
			episodeId: ep2.id,
			fetchFn: fakeAi(
				{
					raw_script: '### EP02-S01 — ลิฟต์ค้าง',
					continuity_markdown: '### Episode Continuity — EP02',
					new_assets: [{ asset_type: 'location', tag_name: '@BG_Lift', parent_tag: '', visual_desc: 'Steel lift', voice_desc: '' }]
				},
				sent
			)
		});

		const prompt = sent[0];
		expect(prompt.text.format.name).toBe('episode_script');
		expect(prompt.instructions).toContain('# Series Showrunner');
		expect(prompt.instructions).toContain('เขียน FULL SCRIPT ของ EP02 เพียงตอนเดียว');
		expect(prompt.instructions).toContain('ตอนนี้เป็นตอนสุดท้าย'); // EP2 is the last episode here
		const input = prompt.input[0].content;
		expect(input).toContain('ห้ามเปลี่ยนทรงผม');
		expect(input).toContain('รินอยู่ในลิฟต์');
		expect(input).toContain('รินถูกขังในลิฟต์');

		const saved = getEpisodeById(db, ep2.id);
		expect(saved.raw_script).toBe('### EP02-S01 — ลิฟต์ค้าง');
		expect(saved.continuity_md).toBe('### Episode Continuity — EP02');
		expect(listAssetsByProject(db, project.id).map((a) => a.tag_name)).toContain('@BG_Lift');
		expect(getStageArtifact(db, ep2.id, 1)?.artifact?.episode_script).toBe('### EP02-S01 — ลิฟต์ค้าง');
	});
});
