import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
	SKILL_PROMPTS,
	STAGE_META,
	architectSeriesFromIdea,
	buildStageContextInput,
	runEpisodeAutopilot,
	runStageAgent
} from '#lib/server/agents.js';
import { SERIES_FOUNDATION_SCHEMA } from '#lib/server/showrunner.js';
import {
	applyStage1Artifact,
	createAsset,
	createDatabase,
	createEpisode,
	createProject,
	deleteProject,
	getEpisodeAgentState,
	getEpisodeById,
	getProjectById,
	listAssetsByProject,
	listShotsByEpisode,
	saveOAuthTokens,
	seedDemoProject,
	upsertStageArtifact
} from '#lib/server/db.js';

function makeResponse(jsonPayload, model = 'gpt-4.1') {
	return new Response(
		JSON.stringify({
			id: 'resp_agent_test',
			object: 'response',
			model,
			status: 'completed',
			output: [
				{
					id: 'msg_agent_test',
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

describe('4-Stage Agent Skills & Interactive Pipeline', () => {
	/** @type {import('#lib/types.js').StudioDb} */
	let db;

	beforeEach(() => {
		db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'oauth_agent_token',
			refresh_token: 'ref_agent_token',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
	});

	afterEach(() => {
		db.close();
	});

	it('loads all 4 verbatim markdown skill prompts from src/lib/skills/', () => {
		expect(STAGE_META).toHaveLength(4);
		expect(SKILL_PROMPTS[1]).toContain('Showrunner & Worldbuilder (Agent 1)');
		expect(SKILL_PROMPTS[2]).toContain('Acting Coach & Script Supervisor (Agent 2)');
		expect(SKILL_PROMPTS[3]).toContain('Cinematographer / Director of Photography (Agent 3)');
		expect(SKILL_PROMPTS[4]).toContain('AI Prompt Engineer (Agent 4)');
	});

	it('creates agent_threads/stage_artifacts, increments versions and cascades on delete', () => {
		const project = createProject(db, { title: 'Agent DB Test' });
		const ep = createEpisode(db, { project_id: project.id, title: 'EP 1' });

		const initial = getEpisodeAgentState(db, ep.id);
		expect(initial).toHaveLength(4);
		expect(initial[0].version).toBe(0);
		expect(initial[0].artifact).toBeNull();

		const v1 = upsertStageArtifact(db, ep.id, 1, { global_style: 'S1' });
		expect(v1.version).toBe(1);
		const v2 = upsertStageArtifact(db, ep.id, 1, { global_style: 'S2' });
		expect(v2.version).toBe(2);

		deleteProject(db, project.id);
		const threads = db.prepare('SELECT COUNT(*) AS c FROM agent_threads').get();
		const artifacts = db.prepare('SELECT COUNT(*) AS c FROM stage_artifacts').get();
		expect(threads.c).toBe(0);
		expect(artifacts.c).toBe(0);
	});

	it('applies Stage 1 artifact to Project & Asset Bible while preserving existing image_path', () => {
		const project = createProject(db, { title: 'Sync Test' });
		const ep = createEpisode(db, { project_id: project.id });
		createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Kin',
			visual_desc: 'Old desc',
			voice_desc: 'Old voice',
			image_path: '/uploads/kin_sheet.png'
		});

		const synced = applyStage1Artifact(db, ep.id, {
			global_style: 'Vertical 9:16 noir amber lighting',
			assets: [
				{
					tag_name: '@Kin',
					asset_type: 'character',
					visual_desc: '28yo Thai lead, sharp eyes',
					voice_desc: 'Deep baritone'
				},
				{
					tag_name: '@Kin:Suit',
					asset_type: 'outfit',
					visual_desc: 'Tailored charcoal wool suit',
					voice_desc: ''
				}
			],
			episode_script: 'คิน: นาฬิกาอยู่ที่ไหน?'
		});

		expect(getProjectById(db, project.id)?.global_style_prompt).toBe(
			'Vertical 9:16 noir amber lighting'
		);
		expect(getEpisodeById(db, ep.id)?.raw_script).toBe('คิน: นาฬิกาอยู่ที่ไหน?');

		const assets = listAssetsByProject(db, project.id);
		const kin = assets.find((/** @type {any} */ a) => a.tag_name === '@Kin');
		const kinSuit = assets.find((/** @type {any} */ a) => a.tag_name === '@Kin:Suit');
		expect(kin.image_path).toBe('/uploads/kin_sheet.png');
		expect(kin.visual_desc).toBe('28yo Thai lead, sharp eyes');
		expect(kinSuit.parent_asset_id).toBe(kin.id);
	});

	it('runs all 4 Stage Agents in sequence, passes upstream artifacts, and syncs Stage 4 to shots', async () => {
		const project = createProject(db, { title: 'Pipeline Flow' });
		const ep = createEpisode(db, { project_id: project.id, title: 'EP 1' });

		/** @type {Array<{ instructions: string, input: string, schemaName: string }>} */
		const capturedCalls = [];

		const mockFetch = async (_url, init) => {
			const body = JSON.parse(init.body);
			const schemaName = body.text.format.name;
			capturedCalls.push({
				instructions: body.instructions,
				input: body.input,
				schemaName
			});

			if (schemaName === 'stage_1_showrunner') {
				return makeResponse({
					chat_reply: 'สร้างโครงเรื่องและตัวละครเรียบร้อยครับ',
					artifact: {
						global_style: 'Vertical 9:16, 35mm moody drama',
						assets: [
							{
								tag_name: '@Mint',
								asset_type: 'character',
								visual_desc: 'Young heiress in black blazer',
								voice_desc: 'Sharp arrogant alto'
							}
						],
						episode_script: 'มิ้นท์: ออกไป!'
					}
				});
			}

			if (schemaName === 'stage_2_acting_coach') {
				return makeResponse({
					chat_reply: 'วางบล็อกกิ้ง 2 ช็อตเรียบร้อยครับ',
					artifact: {
						beats: [
							{
								shot_order: 1,
								used_tags: ['@Mint'],
								dialogue: 'มิ้นท์: ออกไป!',
								estimated_duration: 2.5,
								is_lipsync: true,
								acting_direction: {
									facial_expression: 'Cold sneer',
									body_action: 'Points toward exit'
								},
								continuity_state: 'Mint on right'
							},
							{
								shot_order: 2,
								used_tags: ['@Mint'],
								dialogue: 'มิ้นท์: อย่าให้ฉันเห็นหน้าอีก',
								estimated_duration: 2.8,
								is_lipsync: false,
								acting_direction: {
									facial_expression: 'Turns away sharply',
									body_action: 'Crosses arms'
								},
								continuity_state: 'Mint still on right'
							}
						]
					}
				});
			}

			if (schemaName === 'stage_3_cinematographer') {
				return makeResponse({
					chat_reply: 'ออกแบบมุมกล้องและ Extend ช็อต 2 แล้วครับ',
					artifact: {
						camera_plan: [
							{
								shot_order: 1,
								shot_size: 'Medium Two-Shot',
								camera_angle: 'Eye-level',
								camera_movement: 'Subtle push-in',
								lighting_note: 'Warm rim light',
								is_extend: false
							},
							{
								shot_order: 2,
								shot_size: 'Over-the-Shoulder',
								camera_angle: 'OTS past Mint',
								camera_movement: 'Continuous pull-back',
								lighting_note: 'Warm rim light',
								is_extend: true
							}
						]
					}
				});
			}

			return makeResponse({
				chat_reply: 'ประกอบ Prompt 3 ช่องเสร็จสิ้นครับ',
				artifact: {
					final_shots: [
						{
							shot_order: 1,
							used_tags: ['@Mint'],
							is_extend: false,
							is_lipsync: true,
							estimated_duration: 2.5,
							dialogue: 'มิ้นท์: ออกไป!',
							image_prompt: 'Vertical 9:16 [Mint] pointing toward exit',
							video_prompt: 'Mint points firmly toward exit',
							audio_prompt: '[Angry] ออกไป!'
						},
						{
							shot_order: 2,
							used_tags: ['@Mint'],
							is_extend: true,
							is_lipsync: false,
							estimated_duration: 2.8,
							dialogue: 'มิ้นท์: อย่าให้ฉันเห็นหน้าอีก',
							image_prompt: 'Should be cleared by extend invariant',
							video_prompt: 'She turns away coldly',
							audio_prompt: '[Cold] อย่าให้ฉันเห็นหน้าอีก'
						}
					]
				}
			});
		};

		const r1 = await runStageAgent({
			db,
			episodeId: ep.id,
			stage: 1,
			message: 'เขียนบท EP 1',
			fetchFn: mockFetch
		});
		expect(r1.version).toBe(1);
		expect(r1.artifact.assets[0].tag_name).toBe('@Mint');
		expect(capturedCalls[0].instructions).toBe(SKILL_PROMPTS[1]);

		const r2 = await runStageAgent({
			db,
			episodeId: ep.id,
			stage: 2,
			message: 'แตก Beats',
			fetchFn: mockFetch
		});
		expect(r2.artifact.beats).toHaveLength(2);
		expect(capturedCalls[1].input[0].content).toContain('UPSTREAM STAGE 1 ARTIFACT');

		const r3 = await runStageAgent({
			db,
			episodeId: ep.id,
			stage: 3,
			message: 'วางมุมกล้อง',
			fetchFn: mockFetch
		});
		expect(r3.artifact.camera_plan[1].is_extend).toBe(true);
		expect(capturedCalls[2].input[0].content).toContain('UPSTREAM STAGE 2 ARTIFACT');

		const r4 = await runStageAgent({
			db,
			episodeId: ep.id,
			stage: 4,
			message: 'สร้าง Prompt 3 ช่อง',
			fetchFn: mockFetch
		});
		expect(r4.syncedShots).toHaveLength(2);
		const dbShots = listShotsByEpisode(db, ep.id);
		expect(dbShots[0].shot_size).toBe('Medium Two-Shot'); // Enriched from Stage 3 camera_plan
		expect(dbShots[1].shot_size).toBe('Over-the-Shoulder');
		expect(dbShots[1].is_extend).toBe(true);
		expect(dbShots[1].image_prompt).toBe(''); // Enforced empty when is_extend=true

		// Verify buildStageContextInput includes current artifact during iterative edit
		const iterativeInput = buildStageContextInput({
			stage: 2,
			project,
			episode: ep,
			allProjectAssets: [],
			artifactsByStage: new Map([
				[1, r1.artifact],
				[2, r2.artifact]
			]),
			historyMessages: r2.messages,
			userMessage: 'ปรับช็อต 1 ให้ดุดันขึ้น'
		});
		expect(iterativeInput).toContain('CURRENT STAGE 2 ARTIFACT TO PRESERVE OR UPDATE');
		expect(iterativeInput).toContain('ปรับช็อต 1 ให้ดุดันขึ้น');
	});

	it('populates starter 4-Stage artifacts and messages in seedDemoProject', () => {
		const { episode } = seedDemoProject(db);
		const stages = getEpisodeAgentState(db, episode.id);
		expect(stages.every((s) => s.version >= 1 && s.artifact !== null)).toBe(true);
		expect(stages.every((s) => s.messages.length >= 1)).toBe(true);
	});

	it('architectSeriesFromIdea autonomously creates a full series with props and continues existing series', async () => {
		let callCount = 0;
		const mockFetch = async () => {
			callCount++;
			if (callCount === 1) {
				return makeResponse({
					project_title: 'พันธะกุญแจทอง',
					logline: 'การทวงคืนโรงแรมเก่าแก่ด้วยกุญแจดอกเดียว',
					aspect_ratio: '9:16',
					global_style_prompt: 'Vertical 9:16, moody tungsten noir',
					assets: [
						{
							asset_type: 'character',
							tag_name: '@Meen',
							parent_tag: '',
							visual_desc: 'Thai female heir, late 20s',
							voice_desc: 'Sharp poised alto'
						},
						{
							asset_type: 'prop',
							tag_name: '@Prop_BrassKey',
							parent_tag: '',
							visual_desc: 'Engraved room 404 brass hotel key',
							voice_desc: ''
						}
					],
					episodes: [
						{
							episode_number: 1,
							title: 'ห้อง 404',
							plot_summary: 'เปิดประตูห้องลับ',
							raw_script: 'มีน: นี่คือกุญแจห้องนั้น',
							scene_lighting_override: 'Corridor neon'
						}
					]
				});
			}

			return makeResponse({
				project_title: 'พันธะกุญแจทอง',
				logline: 'ตอนต่อ',
				aspect_ratio: '9:16',
				global_style_prompt: 'Vertical 9:16, moody tungsten noir',
				assets: [
					{
						asset_type: 'location',
						tag_name: '@BG_Suite404',
						parent_tag: '',
						visual_desc: 'Velvet vintage penthouse suite',
						voice_desc: ''
					}
				],
				episodes: [
					{
						episode_number: 2,
						title: 'พินัยกรรมซ่อนรูป',
						plot_summary: 'พบหลักฐานหลังกรอบรูป',
						raw_script: 'มีน: ใครเป็นคนเปลี่ยนรูปนี้!',
						scene_lighting_override: ''
					}
				]
			});
		};

		const created = await architectSeriesFromIdea({
			db,
			idea: 'ซีรีส์ทายาทโรงแรมเก่าสืบคดีห้อง 404',
			episodeCount: 1,
			fetchFn: mockFetch
		});

		expect(created.project.title).toBe('พันธะกุญแจทอง');
		expect(created.assets.some((a) => a.tag_name === '@Prop_BrassKey' && a.asset_type === 'prop')).toBe(
			true
		);
		expect(created.episodes).toHaveLength(1);

		const continued = await architectSeriesFromIdea({
			db,
			projectId: created.project.id,
			idea: 'เจอร่องรอยในห้อง 404',
			episodeCount: 1,
			fetchFn: mockFetch
		});

		expect(continued.episodes[0].episode_number).toBe(2);
		expect(continued.assets.some((a) => a.tag_name === '@BG_Suite404')).toBe(true);
	});

	it('runEpisodeAutopilot executes Stages 1..4 in sequence, syncs props, and rounds durations to integers', async () => {
		const project = createProject(db, { title: 'Autopilot Show' });
		const ep = createEpisode(db, { project_id: project.id, title: 'Auto EP 1' });

		const mockFetch = async (_url, init) => {
			const parsed = JSON.parse(String(init?.body ?? '{}'));
			const schemaName = parsed?.text?.format?.name;

			if (schemaName === 'episode_script') {
				return makeResponse({
					raw_script: 'ข้าว: ใครทำล็อกเก็ตนี้หล่น?',
					continuity_markdown: '### Episode Continuity — EP01\nข้าวถือล็อกเก็ต',
					new_assets: [
						{ asset_type: 'character', tag_name: '@Khao', parent_tag: '', visual_desc: 'Young Thai chef', voice_desc: 'Warm tenor' },
						{ asset_type: 'prop', tag_name: '@Prop_SilverLocket', parent_tag: '', visual_desc: 'Damaged silver locket', voice_desc: '' }
					]
				});
			}

			if (schemaName === 'stage_2_acting_coach') {
				return makeResponse({
					chat_reply: 'Stage 2 ready',
					artifact: {
						beats: [
							{
								shot_order: 1,
								used_tags: ['@Khao', '@Prop_SilverLocket'],
								dialogue: 'ข้าว: ใครทำล็อกเก็ตนี้หล่น?',
								estimated_duration: 3.6,
								is_lipsync: true,
								acting_direction: {
									facial_expression: 'Tight brow',
									body_action: 'Holds silver locket up to the light'
								},
								continuity_state: 'Khao holds @Prop_SilverLocket in right hand.'
							}
						]
					}
				});
			}

			if (schemaName === 'stage_3_cinematographer') {
				return makeResponse({
					chat_reply: 'Stage 3 ready',
					artifact: {
						camera_plan: [
							{
								shot_order: 1,
								shot_size: 'Close-Up',
								camera_angle: 'Eye-level',
								camera_movement: 'Micro dolly in',
								lighting_note: 'Warm key light',
								is_extend: false
							}
						]
					}
				});
			}

			return makeResponse({
				chat_reply: 'Stage 4 ready',
				artifact: {
					final_shots: [
						{
							shot_order: 1,
							used_tags: ['@Khao', '@Prop_SilverLocket'],
							is_extend: false,
							is_lipsync: true,
							estimated_duration: 3.6,
							dialogue: 'ข้าว: ใครทำล็อกเก็ตนี้หล่น?',
							image_prompt: 'Close-Up of @Khao holding @Prop_SilverLocket',
							video_prompt: 'Slow micro dolly in on eyes and locket',
							audio_prompt: '[Tense tenor] SFX soft metallic chime'
						}
					]
				}
			});
		};

		/** @type {any[]} */
		const events = [];
		const result = await runEpisodeAutopilot({
			db,
			episodeId: ep.id,
			startStage: 1,
			fetchFn: mockFetch,
			onProgress: (evt) => events.push(evt)
		});

		expect(result.stagesCompleted.map((s) => s.stage)).toEqual([1, 2, 3, 4]);
		expect(events.filter((e) => e.type === 'stage_start')).toHaveLength(4);
		expect(events.filter((e) => e.type === 'stage_done')).toHaveLength(4);

		const syncedAssets = listAssetsByProject(db, project.id);
		expect(syncedAssets.some((a) => a.tag_name === '@Prop_SilverLocket' && a.asset_type === 'prop')).toBe(
			true
		);

		// Step 1 is the Series Showrunner: script + Continuity Notes saved on the episode.
		const scripted = getEpisodeById(db, ep.id);
		expect(scripted.raw_script).toBe('ข้าว: ใครทำล็อกเก็ตนี้หล่น?');
		expect(scripted.continuity_md).toContain('ข้าวถือล็อกเก็ต');

		const syncedShots = listShotsByEpisode(db, ep.id);
		expect(syncedShots).toHaveLength(1);
		expect(syncedShots[0].estimated_duration).toBe(4);
		expect(Number.isInteger(syncedShots[0].estimated_duration)).toBe(true);
	});

	it('architectSeriesFromIdea unlocks aspect_ratio & episodeCount for auto-inference and custom values', async () => {
		expect(SERIES_FOUNDATION_SCHEMA.schema.properties.aspect_ratio.enum).toBeUndefined();

		/** @type {string[]} */
		const capturedBodies = [];
		let callIdx = 0;

		const mockFetch = async (_url, init) => {
			capturedBodies.push(String(init?.body ?? ''));
			callIdx += 1;
			const payload =
				callIdx === 1
					? {
							project_title: 'คลื่นลับแนวนอน',
							logline: 'คลิป YouTube สืบสวนตอนเดียวจบ',
							aspect_ratio: '16:9',
							global_style_prompt: '16:9 widescreen anamorphic cinema, cool blue dusk',
							bible_markdown: '## SERIES BIBLE\nคดีปริศนา',
							continuity_markdown: '### Episode Continuity — EP01',
							assets: [],
							episodes: [
								{
									episode_number: 1,
									title: 'จุดเริ่มต้น',
									plot_summary: 'เปิดคดีปริศนา',
									raw_script: 'คิน: หลักฐานอยู่ที่นี่',
									scene_lighting_override: 'Cool blue dusk'
								}
							]
						}
					: {
							project_title: 'มหากาพย์จอภาพยนตร์ 15 ตอน',
							logline: 'ดราม่ายาว 15 ตอนสัดส่วน CinemaScope',
							aspect_ratio: '21:9',
							global_style_prompt: '21:9 ultrawide anamorphic 35mm film, warm amber chiaroscuro',
							bible_markdown: '',
							continuity_markdown: '',
							assets: [],
							episodes: [
								{
									episode_number: 1,
									title: 'ปฐมบท',
									plot_summary: 'เปิดเรื่อง',
									raw_script: 'พลอย: ฉันไม่ยอมแพ้',
									scene_lighting_override: 'Warm amber spotlight'
								}
							]
						};

			return new Response(
				JSON.stringify({
					model: 'gpt-6.2-sol',
					output: [
						{
							type: 'message',
							content: [{ type: 'output_text', text: JSON.stringify(payload) }]
						}
					]
				}),
				{ status: 200, headers: { 'Content-Type': 'application/json' } }
			);
		};

		const autoCreated = await architectSeriesFromIdea({
			db,
			idea: 'ทำคลิปสั้นลง YouTube สืบสวนตอนเดียวจบ',
			fetchFn: mockFetch
		});

		expect(capturedBodies[0]).toContain('จำนวนตอน: ใช้ตามที่ไอเดียระบุ');
		expect(JSON.parse(capturedBodies[0]).text.format.name).toBe('series_foundation');
		expect(autoCreated.project.aspect_ratio).toBe('16:9');
		// The Showrunner's foundation is kept: Bible on the story, outline + notes on EP01.
		expect(autoCreated.project.bible_md).toContain('SERIES BIBLE');
		expect(autoCreated.episodes[0].outline).toBe('เปิดคดีปริศนา');
		expect(autoCreated.episodes[0].continuity_md).toContain('Episode Continuity');

		const customCreated = await architectSeriesFromIdea({
			db,
			idea: 'ซีรีส์ดราม่ายาวพิเศษ',
			episodeCount: 15,
			aspectRatio: '21:9',
			fetchFn: mockFetch
		});

		expect(capturedBodies[1]).toContain('อัตราส่วนวิดีโอที่ผู้ใช้ขอ: 21:9');
		expect(capturedBodies[1]).toContain('จำนวนตอนที่ผู้ใช้ขอ: 15');
		expect(customCreated.project.aspect_ratio).toBe('21:9');
	});
});
