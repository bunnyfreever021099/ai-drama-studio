import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	appendDirectorMessage,
	applySeriesBlueprint,
	createAsset,
	createDatabase,
	createEpisode,
	createProject,
	createShot,
	getEpisodeById,
	listAssetsByProject,
	listDirectorMessages,
	listEpisodesByProject,
	listProjectMessages,
	listShotsByEpisode,
	saveOAuthTokens,
	seedDemoProject
} from '#lib/server/db.js';
import { runStudioTurn } from '#lib/server/studio.js';

/**
 * Send one chat message for an episode's story through the real chat entry point
 * and return what changed, in the shape these tests check.
 * @param {any} db @param {any} ep @param {string} message @param {any} fetchFn @param {any} [onProgress]
 */
async function chat(db, ep, message, fetchFn, onProgress) {
	const before = new Set(listEpisodesByProject(db, ep.project_id).map((e) => e.id));
	const res = await runStudioTurn({ db, projectId: ep.project_id, message, fetchFn, onProgress });
	const created = listEpisodesByProject(db, ep.project_id).find((e) => !before.has(e.id));
	return {
		action: res.message.meta.action,
		shots: listShotsByEpisode(db, ep.id),
		assets: listAssetsByProject(db, ep.project_id),
		messages: listProjectMessages(db, ep.project_id),
		createdEpisode: created
			? { id: created.id, episodeNumber: created.episode_number, title: created.title }
			: null
	};
}

function makeResponse(jsonPayload, model = 'gpt-6.2-sol') {
	return new Response(
		JSON.stringify({
			id: 'resp_director_test',
			object: 'response',
			model,
			status: 'completed',
			output: [
				{
					id: 'msg_director_test',
					type: 'message',
					status: 'completed',
					role: 'assistant',
					content: [
						{
							type: 'output_text',
							text: JSON.stringify(jsonPayload),
							annotations: []
						}
					]
				}
			]
		}),
		{ status: 200, headers: { 'content-type': 'application/json' } }
	);
}

describe('AI Director plans applied through the chat', () => {
	/** @type {import('better-sqlite3').Database} */
	let db;

	beforeEach(() => {
		db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'oauth_tok_director',
			refresh_token: 'ref_tok',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
	});

	afterEach(() => {
		db.close();
	});

	it('persists and lists director_messages and seeds welcome messages', () => {
		const { episode } = seedDemoProject(db);
		const seededMsgs = listDirectorMessages(db, episode.id);
		expect(seededMsgs.length).toBeGreaterThanOrEqual(1);
		expect(seededMsgs[0].role).toBe('assistant');

		appendDirectorMessage(db, {
			episode_id: episode.id,
			role: 'user',
			content: 'ขอเพิ่มดราม่า'
		});
		expect(listDirectorMessages(db, episode.id)).toHaveLength(seededMsgs.length + 1);


		const bp = applySeriesBlueprint(db, {
			project_title: 'BP Test',
			logline: 'Logline',
			aspect_ratio: '9:16',
			global_style_prompt: 'Vertical 9:16',
			assets: [
				{
					asset_type: 'character',
					tag_name: '@Kai',
					parent_tag: '',
					visual_desc: 'Male lead',
					voice_desc: 'Tenor'
				}
			],
			episodes: [
				{
					episode_number: 1,
					title: 'EP 1',
					plot_summary: 'Start',
					raw_script: 'ไค: สวัสดี',
					scene_lighting_override: ''
				}
			]
		});
		const bpMsgs = listDirectorMessages(db, bp.episodes[0].id);
		expect(bpMsgs).toHaveLength(1);
		expect(bpMsgs[0].meta?.steps?.length).toBeGreaterThan(0);
	});

	it('handles chat_only without mutating shots or assets', async () => {
		const project = createProject(db, { title: 'Brainstorm Test' });
		const ep = createEpisode(db, { project_id: project.id, title: 'EP 1' });
		createShot(db, {
			episode_id: ep.id,
			shot_order: 1,
			shot_size: 'Wide',
			video_prompt: 'Initial motion'
		});

		const mockFetch = async () =>
			makeResponse({
				action: 'chat_only',
				assistant_reply: 'เสนอ 2 แนวทาง: 1) แฉปลอม 2) สลับหลักฐานกลางห้อง',
				summary_plan: 'เสนอแนวคิด',
				asset_updates: [],
				script_update: {
					has_update: false,
					title: '',
					raw_script: '',
					scene_lighting_override: ''
				},
				shot_edits: [],
				remove_shot_orders: [],
				next_episode_idea: '',
				auto_produce_next_episode: false
			});

		const res = await chat(db, ep, 'ช่วยเสนอไอเดีย 2 แบบหน่อย', mockFetch);

		expect(res.action).toBe('chat_only');
		expect(res.shots).toHaveLength(1);
		expect(res.assets).toHaveLength(0);
		expect(res.messages.map((m) => m.role)).toEqual(['user', 'assistant']);
	});

	it('handles edit_shots surgically with integer duration and preserves asset image_path', async () => {
		const project = createProject(db, { title: 'Edit Shots Test' });
		const ep = createEpisode(db, { project_id: project.id, title: 'EP 1' });
		const lead = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Mint',
			visual_desc: 'Female lead',
			image_path: '/uploads/mint_locked.png'
		});
		createShot(db, {
			episode_id: ep.id,
			shot_order: 1,
			shot_size: 'Wide',
			dialogue: 'ช็อต 1 เดิม',
			estimated_duration: 3,
			image_prompt: 'Wide shot 1',
			video_prompt: 'Slow pan'
		});
		createShot(db, {
			episode_id: ep.id,
			shot_order: 2,
			shot_size: 'Medium',
			dialogue: 'ช็อต 2 เดิม',
			estimated_duration: 3,
			image_prompt: 'Old shot 2',
			video_prompt: 'Old motion 2'
		});

		const mockFetch = async () =>
			makeResponse({
				action: 'edit_shots',
				assistant_reply: 'แก้ช็อต #2 ให้ดุดันและเพิ่มพร็อพซองพินัยกรรมเรียบร้อยแล้วครับ',
				summary_plan: 'ปรับช็อต #2',
				asset_updates: [
					{
						asset_type: 'character',
						tag_name: '@Mint',
						parent_tag: '',
						visual_desc: 'Female lead, fierce expression',
						voice_desc: ''
					},
					{
						asset_type: 'prop',
						tag_name: '@Prop_WillEnvelope',
						parent_tag: '',
						visual_desc: 'Sealed white legal envelope',
						voice_desc: ''
					}
				],
				script_update: {
					has_update: false,
					title: '',
					raw_script: '',
					scene_lighting_override: ''
				},
				shot_edits: [
					{
						shot_order: 2,
						shot_size: 'Close-Up',
						used_tags: ['@Mint', '@Prop_WillEnvelope'],
						is_extend: false,
						is_lipsync: true,
						estimated_duration: 5.4,
						dialogue: 'มิ้นท์: นี่คือหลักฐานทั้งหมด!',
						image_prompt: 'Close-Up of @Mint holding @Prop_WillEnvelope',
						video_prompt: 'Micro push-in onto eyes and trembling hands holding envelope',
						audio_prompt: '[Sharp alto] SFX crisp paper rustle'
					}
				],
				remove_shot_orders: [],
				next_episode_idea: '',
				auto_produce_next_episode: false
			});

		const res = await chat(db, ep, 'แก้ช็อต 2 ให้มิ้นท์ถือซองพินัยกรรมและยาว 5 วิ', mockFetch);

		expect(res.action).toBe('edit_shots');
		expect(res.shots).toHaveLength(2);
		expect(res.shots[0].dialogue).toBe('ช็อต 1 เดิม'); // Untouched
		expect(res.shots[1].shot_size).toBe('Close-Up');
		expect(res.shots[1].estimated_duration).toBe(5);
		expect(res.shots[1].used_tags).toContain('@Prop_WillEnvelope');

		const reloadedMint = listAssetsByProject(db, project.id).find((a) => a.id === lead.id);
		expect(reloadedMint?.image_path).toBe('/uploads/mint_locked.png');
		expect(
			listAssetsByProject(db, project.id).some((a) => a.tag_name === '@Prop_WillEnvelope')
		).toBe(true);
	});

	it('handles update_assets_and_script cleanly without running full shot autopilot', async () => {
		const project = createProject(db, { title: 'Script Only Update' });
		const ep = createEpisode(db, { project_id: project.id, title: 'Original' });

		const mockFetch = async () =>
			makeResponse({
				action: 'update_assets_and_script',
				assistant_reply: 'อัปเดตบทและเพิ่มพร็อพแล้วครับ',
				summary_plan: 'แก้บท',
				asset_updates: [
					{
						asset_type: 'prop',
						tag_name: '@Prop_Keycard',
						parent_tag: '',
						visual_desc: 'Gold VIP keycard',
						voice_desc: ''
					}
				],
				script_update: {
					has_update: true,
					title: 'คีย์การ์ดสีทอง',
					raw_script: 'นางเอกหยิบคีย์การ์ดสีทองขึ้นมา',
					scene_lighting_override: 'Gold neon rim'
				},
				shot_edits: [],
				remove_shot_orders: [],
				next_episode_idea: '',
				auto_produce_next_episode: false
			});

		const res = await chat(db, ep, 'แก้ชื่อตอนกับเพิ่มพร็อพคีย์การ์ดในบทก่อน', mockFetch);

		expect(res.action).toBe('update_assets_and_script');
		const freshEp = getEpisodeById(db, ep.id);
		expect(freshEp.title).toBe('คีย์การ์ดสีทอง');
		expect(freshEp.raw_script).toContain('คีย์การ์ดสีทอง');
		expect(res.shots).toHaveLength(0);
	});

	it('handles full_episode_production end-to-end (Director -> Autopilot Stages 2..4 -> Shots)', async () => {
		const project = createProject(db, { title: 'Full Prod' });
		const ep = createEpisode(db, { project_id: project.id, title: 'Blank EP 1' });

		const mockFetch = async (_url, init) => {
			const parsed = JSON.parse(String(init?.body ?? '{}'));
			const schemaName = parsed?.text?.format?.name;

			if (schemaName === 'ai_studio_plan') {
				return makeResponse({
					action: 'full_episode_production',
					assistant_reply: 'จัดเต็มตั้งแต่บท ตัวละคร พร็อพ จนถึงช็อต 3 ช่องเรียบร้อยแล้วครับ',
					summary_plan: 'สร้าง EP 1 ครบชุด',
					asset_updates: [
						{
							asset_type: 'character',
							tag_name: '@Tawan',
							parent_tag: '',
							visual_desc: 'Thai detective',
							voice_desc: 'Deep baritone'
						},
						{
							asset_type: 'prop',
							tag_name: '@Prop_USBDrive',
							parent_tag: '',
							visual_desc: 'Encrypted black metal USB drive',
							voice_desc: ''
						}
					],
					script_update: {
						has_update: true,
						title: 'แฟลชไดรฟ์ปริศนา',
						raw_script: 'ตะวัน: ไฟล์ในแฟลชไดรฟ์นี้จะเปิดโปงทุกคน!',
						scene_lighting_override: 'Moody cyan office lighting'
					},
					shot_edits: [],
					remove_shot_orders: [],
					next_episode_idea: '',
					auto_produce_next_episode: false
				});
			}

			if (schemaName === 'stage_2_acting_coach') {
				return makeResponse({
					chat_reply: 'Beats ready',
					artifact: {
						beats: [
							{
								shot_order: 1,
								used_tags: ['@Tawan', '@Prop_USBDrive'],
								dialogue: 'ตะวัน: ไฟล์ในแฟลชไดรฟ์นี้จะเปิดโปงทุกคน!',
								estimated_duration: 4,
								is_lipsync: true,
								acting_direction: {
									facial_expression: 'Resolute glare',
									body_action: 'Holds up USB drive'
								},
								continuity_state: 'Center frame with USB drive in right hand.'
							}
						]
					}
				});
			}

			if (schemaName === 'stage_3_cinematographer') {
				return makeResponse({
					chat_reply: 'Camera ready',
					artifact: {
						camera_plan: [
							{
								shot_order: 1,
								shot_size: 'Medium Close-Up',
								camera_angle: 'Slight low angle',
								camera_movement: 'Slow dolly push-in',
								lighting_note: 'Cyan monitor glow',
								is_extend: false
							}
						]
					}
				});
			}

			return makeResponse({
				chat_reply: 'Prompts ready',
				artifact: {
					final_shots: [
						{
							shot_order: 1,
							used_tags: ['@Tawan', '@Prop_USBDrive'],
							is_extend: false,
							is_lipsync: true,
							estimated_duration: 4,
							dialogue: 'ตะวัน: ไฟล์ในแฟลชไดรฟ์นี้จะเปิดโปงทุกคน!',
							image_prompt: 'Vertical 9:16 MCU of @Tawan holding @Prop_USBDrive',
							video_prompt: 'Slow dolly in toward @Tawan raising USB drive',
							audio_prompt: '[Deep resolute baritone] SFX dramatic bass drop'
						}
					]
				}
			});
		};

		/** @type {any[]} */
		const events = [];
		const res = await chat(db, ep, 'เอาเรื่องนักสืบตะวันเจอแฟลชไดรฟ์ลับ จัดให้ครบจบเลย', mockFetch, (evt) => events.push(evt));

		expect(res.action).toBe('full_episode_production');
		expect(res.shots).toHaveLength(1);
		expect(res.shots[0].shot_size).toBe('Medium Close-Up');
		expect(res.shots[0].estimated_duration).toBe(4);
		expect(res.assets.some((a) => a.tag_name === '@Prop_USBDrive')).toBe(true);
		expect(events.some((e) => e.type === 'stage_done' && e.stage === 4)).toBe(true);
	});

	it('handles create_next_episode and automatically produces EP 2 shots', async () => {
		const project = createProject(db, { title: 'Sequel Test' });
		const ep1 = createEpisode(db, {
			project_id: project.id,
			episode_number: 1,
			title: 'EP 1',
			raw_script: 'จบค้างคา'
		});

		const mockFetch = async (_url, init) => {
			const parsed = JSON.parse(String(init?.body ?? '{}'));
			const schemaName = parsed?.text?.format?.name;

			if (schemaName === 'ai_studio_plan') {
				return makeResponse({
					action: 'create_next_episode',
					assistant_reply: 'สร้าง EP 2 พร้อมช็อตครบชุดให้แล้ว กดเปิดได้เลยครับ',
					summary_plan: 'สร้าง EP 2',
					asset_updates: [],
					script_update: {
						has_update: false,
						title: '',
						raw_script: '',
						scene_lighting_override: ''
					},
					shot_edits: [],
					remove_shot_orders: [],
					next_episode_idea: 'ต่อจาก EP 1: คนร้ายปรากฏตัวพร้อมพินัยกรรมจริง',
					auto_produce_next_episode: true
				});
			}

			if (schemaName === 'series_foundation') {
				return makeResponse({
					project_title: 'Sequel Test',
					logline: 'EP 2 escalation',
					aspect_ratio: '9:16',
					global_style_prompt: 'Vertical 9:16',
					bible_markdown: '',
					continuity_markdown: '',
					assets: [
						{
							asset_type: 'character',
							tag_name: '@Bim',
							parent_tag: '',
							visual_desc: 'Lawyer character',
							voice_desc: 'Calm alto'
						}
					],
					episodes: [
						{
							episode_number: 2,
							title: 'พินัยกรรมฉบับจริง',
							plot_summary: 'ทนายบีมเปิดพินัยกรรม',
							raw_script: 'บีม: นี่คือฉบับจริง!',
							scene_lighting_override: ''
						}
					]
				});
			}

			if (schemaName === 'stage_2_acting_coach') {
				return makeResponse({
					chat_reply: 'ok',
					artifact: {
						beats: [
							{
								shot_order: 1,
								used_tags: ['@Bim'],
								dialogue: 'บีม: นี่คือฉบับจริง!',
								estimated_duration: 3,
								is_lipsync: true,
								acting_direction: {
									facial_expression: 'Focused',
									body_action: 'Holds paper'
								},
								continuity_state: 'Center'
							}
						]
					}
				});
			}

			if (schemaName === 'stage_3_cinematographer') {
				return makeResponse({
					chat_reply: 'ok',
					artifact: {
						camera_plan: [
							{
								shot_order: 1,
								shot_size: 'Close-Up',
								camera_angle: 'Eye-level',
								camera_movement: 'Static hold',
								lighting_note: 'Soft tungsten',
								is_extend: false
							}
						]
					}
				});
			}

			return makeResponse({
				chat_reply: 'ok',
				artifact: {
					final_shots: [
						{
							shot_order: 1,
							used_tags: ['@Bim'],
							is_extend: false,
							is_lipsync: true,
							estimated_duration: 3,
							dialogue: 'บีม: นี่คือฉบับจริง!',
							image_prompt: 'Close-Up of @Bim',
							video_prompt: 'Gentle push-in',
							audio_prompt: '[Calm alto]'
						}
					]
				}
			});
		};

		const res = await chat(db, ep1, 'สร้าง EP 2 ต่อให้หน่อยเอาทนายบีมโผล่มาพร้อมพินัยกรรมจริง', mockFetch);

		expect(res.action).toBe('create_next_episode');
		expect(res.createdEpisode).not.toBeNull();
		expect(res.createdEpisode?.episodeNumber).toBe(2);
		expect(res.createdEpisode?.title).toBe('พินัยกรรมฉบับจริง');

		const allEps = listEpisodesByProject(db, project.id);
		expect(allEps).toHaveLength(2);
		expect(listShotsByEpisode(db, res.createdEpisode.id)).toHaveLength(1);
	});
});
