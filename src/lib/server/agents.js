import showrunnerSkill from '../skills/01-showrunner.md?raw';
import actingCoachSkill from '../skills/02-acting-coach.md?raw';
import cinematographerSkill from '../skills/03-cinematographer.md?raw';
import promptEngineerSkill from '../skills/04-prompt-engineer.md?raw';
import {
	appendAgentMessage,
	applySeriesBlueprint,
	applyStage4Artifact,
	getDb,
	getEpisodeById,
	getOrCreateAgentThread,
	getProjectById,
	listAgentMessages,
	listAssetsByProject,
	listEpisodesByProject,
	listStageArtifactsByEpisode,
	updateProject,
	upsertStageArtifact
} from '#lib/server/db.js';
import { DEFAULT_MODEL, callResponsesStructured, throwIfAborted } from '#lib/server/openai.js';
import { SERIES_FOUNDATION_SCHEMA, buildFoundationRequest, writeEpisodeScript } from '#lib/server/showrunner.js';
import { resolveAssetDescriptions } from '#lib/server/prompts.js';
import { normalizeDurationSeconds } from '#lib/utils/speechTimer.js';

/** @typedef {import('#lib/types.js').AgentStage} AgentStage */
/** @typedef {import('#lib/types.js').StageMeta} StageMeta */
/** @typedef {import('#lib/types.js').StudioDb} StudioDb */

export const SKILL_PROMPTS = {
	1: showrunnerSkill,
	2: actingCoachSkill,
	3: cinematographerSkill,
	4: promptEngineerSkill
};

/** @type {StageMeta[]} */
export const STAGE_META = [
	{
		stage: 1,
		key: 'showrunner',
		name: 'Stage 1: Showrunner',
		roleTitle: 'Showrunner & Worldbuilder',
		subtitle: 'วาง Lore, Asset Bible และบทละครแนวตั้ง 9:16 (150–250 คำ)',
		skillFile: '01-showrunner.md',
		quickPrompts: [
			'ออกแบบตัวละคร Asset Bible และเขียนบทละครสั้น EP นี้พร้อม Hook 3 วิและ Cliffhanger',
			'ปรับตอนจบให้หักมุมแรงขึ้นและเพิ่มความตึงเครียดก่อนตัดจบ',
			'เพิ่มตัวละครใหม่หรือชุดย่อยพร้อม @Tag และ Voice Profile'
		],
		handoffPrompt: 'สร้างโครงเรื่อง Asset Bible และบทละครสั้นสำหรับตอนนี้ตามข้อมูลโปรเจกต์'
	},
	{
		stage: 2,
		key: 'acting_coach',
		name: 'Stage 2: Acting Coach',
		roleTitle: 'Acting Coach & Script Supervisor',
		subtitle: 'แตก 8–15 Beats, Micro-Acting, Continuity State และ Lip-Sync',
		skillFile: '02-acting-coach.md',
		quickPrompts: [
			'รับบทละครและ Asset จาก Stage 1 มาแตกเป็น 8–15 ช็อตย่อยพร้อม Micro-Acting และ Continuity State',
			'ปรับช็อต 4 ให้ตัวร้ายแสดงอารมณ์กดดันและแววตาตึงเครียดมากขึ้น',
			'ตรวจสอบงบ Lip-Sync ให้เหลือเฉพาะ 3–4 ช็อตสำคัญที่สุด'
		],
		handoffPrompt:
			'รับข้อมูล episode_script และ assets จาก Stage 1 มาซอยเป็นลำดับช็อตย่อย (8–15 Beats) พร้อมคำนวณเวลาพูด Micro-Acting และ Continuity State ให้ครบถ้วน'
	},
	{
		stage: 3,
		key: 'cinematographer',
		name: 'Stage 3: Cinematographer',
		roleTitle: 'Cinematographer / DoP',
		subtitle: 'วางขนาดภาพ มุมกล้อง 9:16, Extend ต่อเฟรม และ Veo Safety',
		skillFile: '03-cinematographer.md',
		quickPrompts: [
			'รับลำดับ Beats จาก Stage 2 มาออกแบบมุมกล้อง ขนาดภาพ แสง และจุด Extend ที่ปลอดภัยต่อ Veo',
			'เพิ่มช็อต Insert/OTS และตั้งค่า is_extend ให้ต่อเนื่องขึ้นเพื่อประหยัดคีย์เฟรม',
			'ปรับมุมกล้องช็อตปะทะให้ปลอดภัยต่อระบบกรองของ Veo โดยยังคงความตึงเครียด'
		],
		handoffPrompt:
			'รับลำดับการแสดง (beats) จาก Stage 2 มาออกแบบ camera_plan แนวตั้ง 9:16 พร้อมมุมกล้อง การเคลื่อนกล้อง แสง จุด is_extend และคัดกรองความปลอดภัยสำหรับ Veo'
	},
	{
		stage: 4,
		key: 'prompt_engineer',
		name: 'Stage 4: Prompt Engineer',
		roleTitle: 'AI Prompt Engineer (Omni 1.2 / Veo / Audio)',
		subtitle: 'ประกอบชุด Prompt 3 ช่องพร้อมใช้ + ซิงค์ลงตารางผลิตและ Exporters',
		skillFile: '04-prompt-engineer.md',
		quickPrompts: [
			'รวม Stage 1–3 มาประกอบเป็นชุด Prompt 3 ช่อง (Omni 1.2, Veo, Audio/SFX) ครบทุกช็อต',
			'ขัดเกลา Video Prompt ทุกช็อตให้สั้นกระชับ เน้นเฉพาะการเคลื่อนไหวและปลอดภัยต่อ Veo',
			'ตรวจสอบให้ทุกช็อตที่มี is_extend = true มี image_prompt เป็นค่าว่างและ Tag ครบถ้วน'
		],
		handoffPrompt:
			'รวมข้อมูลจาก Stage 1 (Asset Bible & Global Style), Stage 2 (Beats & Acting/Continuity) และ Stage 3 (Camera Plan & is_extend) มาประกอบเป็น final_shots พร้อม Prompt 3 ช่องครบทุกช็อต'
	}
];

export const STAGE_1_SCHEMA = {
	type: 'json_schema',
	name: 'stage_1_showrunner',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			chat_reply: { type: 'string' },
			artifact: {
				type: 'object',
				properties: {
					global_style: { type: 'string' },
					assets: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								tag_name: { type: 'string' },
								asset_type: {
									type: 'string',
									enum: ['character', 'outfit', 'location', 'prop']
								},
								visual_desc: { type: 'string' },
								voice_desc: { type: 'string' }
							},
							required: ['tag_name', 'asset_type', 'visual_desc', 'voice_desc'],
							additionalProperties: false
						}
					},
					episode_script: { type: 'string' }
				},
				required: ['global_style', 'assets', 'episode_script'],
				additionalProperties: false
			}
		},
		required: ['chat_reply', 'artifact'],
		additionalProperties: false
	}
};

export const STAGE_2_SCHEMA = {
	type: 'json_schema',
	name: 'stage_2_acting_coach',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			chat_reply: { type: 'string' },
			artifact: {
				type: 'object',
				properties: {
					beats: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								shot_order: { type: 'integer' },
								used_tags: {
									type: 'array',
									items: { type: 'string' }
								},
								dialogue: { type: 'string' },
								estimated_duration: { type: 'integer' },
								is_lipsync: { type: 'boolean' },
								acting_direction: {
									type: 'object',
									properties: {
										facial_expression: { type: 'string' },
										body_action: { type: 'string' }
									},
									required: ['facial_expression', 'body_action'],
									additionalProperties: false
								},
								continuity_state: { type: 'string' }
							},
							required: [
								'shot_order',
								'used_tags',
								'dialogue',
								'estimated_duration',
								'is_lipsync',
								'acting_direction',
								'continuity_state'
							],
							additionalProperties: false
						}
					}
				},
				required: ['beats'],
				additionalProperties: false
			}
		},
		required: ['chat_reply', 'artifact'],
		additionalProperties: false
	}
};

export const STAGE_3_SCHEMA = {
	type: 'json_schema',
	name: 'stage_3_cinematographer',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			chat_reply: { type: 'string' },
			artifact: {
				type: 'object',
				properties: {
					camera_plan: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								shot_order: { type: 'integer' },
								shot_size: { type: 'string' },
								camera_angle: { type: 'string' },
								camera_movement: { type: 'string' },
								lighting_note: { type: 'string' },
								is_extend: { type: 'boolean' }
							},
							required: [
								'shot_order',
								'shot_size',
								'camera_angle',
								'camera_movement',
								'lighting_note',
								'is_extend'
							],
							additionalProperties: false
						}
					}
				},
				required: ['camera_plan'],
				additionalProperties: false
			}
		},
		required: ['chat_reply', 'artifact'],
		additionalProperties: false
	}
};

export const STAGE_4_SCHEMA = {
	type: 'json_schema',
	name: 'stage_4_prompt_engineer',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			chat_reply: { type: 'string' },
			artifact: {
				type: 'object',
				properties: {
					final_shots: {
						type: 'array',
						items: {
							type: 'object',
							properties: {
								shot_order: { type: 'integer' },
								used_tags: {
									type: 'array',
									items: { type: 'string' }
								},
								is_extend: { type: 'boolean' },
								is_lipsync: { type: 'boolean' },
								estimated_duration: { type: 'integer' },
								dialogue: { type: 'string' },
								image_prompt: { type: 'string' },
								video_prompt: { type: 'string' },
								audio_prompt: { type: 'string' }
							},
							required: [
								'shot_order',
								'used_tags',
								'is_extend',
								'is_lipsync',
								'estimated_duration',
								'dialogue',
								'image_prompt',
								'video_prompt',
								'audio_prompt'
							],
							additionalProperties: false
						}
					}
				},
				required: ['final_shots'],
				additionalProperties: false
			}
		},
		required: ['chat_reply', 'artifact'],
		additionalProperties: false
	}
};

export const STAGE_SCHEMAS = {
	1: STAGE_1_SCHEMA,
	2: STAGE_2_SCHEMA,
	3: STAGE_3_SCHEMA,
	4: STAGE_4_SCHEMA
};

/**
 * Build rich contextual input containing Project/Episode state, Asset Bible,
 * upstream Stage Artifacts, current Stage Artifact (for iterative edits), and chat history.
 * @param {{
 *   stage: AgentStage,
 *   project: any,
 *   episode: any,
 *   allProjectAssets: Array<any>,
 *   artifactsByStage: Map<number, any>,
 *   historyMessages: Array<any>,
 *   userMessage: string
 * }} ctx
 * @returns {string}
 */
export function buildStageContextInput({
	stage,
	project,
	episode,
	allProjectAssets,
	artifactsByStage,
	historyMessages,
	userMessage
}) {
	const { formattedBible } = resolveAssetDescriptions(allProjectAssets, allProjectAssets);
	const effectiveLighting = episode.scene_lighting_override
		? `${project.global_style_prompt} | Lighting Override: ${episode.scene_lighting_override}`
		: project.global_style_prompt;

	const sections = [
		`PROJECT & EPISODE CONTEXT:
- Project: ${project.title} (${project.aspect_ratio || '9:16'})
- Global Style & Lighting: ${effectiveLighting}
- Episode: EP ${episode.episode_number}${episode.title ? ` — ${episode.title}` : ''}
- Current Raw Script in DB:
${episode.raw_script || '(Empty)'}`,
		`PROJECT ASSET BIBLE (existing locked assets):
${formattedBible}`
	];

	// Upstream artifacts (1 .. stage - 1)
	for (let s = 1; s < stage; s++) {
		const upstream = artifactsByStage.get(s);
		if (upstream) {
			sections.push(
				`UPSTREAM STAGE ${s} ARTIFACT (JSON):\n${JSON.stringify(upstream, null, 2)}`
			);
		}
	}

	// Current stage's existing artifact (for iterative editing in chat)
	const currentArtifact = artifactsByStage.get(stage);
	if (currentArtifact) {
		sections.push(
			`CURRENT STAGE ${stage} ARTIFACT TO PRESERVE OR UPDATE:\n${JSON.stringify(currentArtifact, null, 2)}`
		);
	}

	// Recent conversation history
	const recentHistory = (historyMessages ?? []).slice(-12);
	if (recentHistory.length > 0) {
		const formattedChat = recentHistory
			.map((m) => `${m.role === 'user' ? 'USER' : 'ASSISTANT'}: ${m.content}`)
			.join('\n');
		sections.push(`CONVERSATION HISTORY:\n${formattedChat}`);
	}

	sections.push(`CURRENT USER MESSAGE:\n${userMessage}`);
	return sections.join('\n\n---\n\n');
}

/**
 * Execute one conversational turn for Stage 1..4 Agent, persist thread messages and artifact,
 * and auto-sync Stage 4 `final_shots` into `shots`.
 * @param {{
 *   db?: StudioDb,
 *   episodeId: number | string,
 *   stage: AgentStage | number,
 *   message: string,
 *   model?: string,
 *   signal?: AbortSignal | null,
 *   onProgress?: (event: any) => void,
 *   fetchFn?: typeof fetch
 * }} params
 */
export async function runStageAgent({
	db = getDb(),
	episodeId,
	stage,
	message,
	model = DEFAULT_MODEL,
	signal = null,
	onProgress = () => {},
	fetchFn = fetch
}) {
	throwIfAborted(signal);
	const st = /** @type {AgentStage} */ (Number(stage));
	if (st !== 1 && st !== 2 && st !== 3 && st !== 4) {
		throw new Error(`Invalid stage: ${stage}`);
	}
	const trimmedMessage = String(message ?? '').trim();
	if (!trimmedMessage) {
		throw new Error('กรุณาพิมพ์คำสั่งหรือข้อความสำหรับ Agent');
	}

	const episode = getEpisodeById(db, episodeId);
	if (!episode) {
		throw new Error('ไม่พบตอน (Episode) ที่ระบุ');
	}
	const project = getProjectById(db, episode.project_id);
	if (!project) {
		throw new Error('ไม่พบโปรเจกต์ของตอนนี้');
	}

	const allProjectAssets = listAssetsByProject(db, project.id);
	const artifacts = listStageArtifactsByEpisode(db, episode.id);
	const artifactsByStage = new Map(artifacts.map((a) => [a.stage, a.artifact]));

	const thread = getOrCreateAgentThread(db, episode.id, st);
	const historyMessages = listAgentMessages(db, thread.id);

	const input = buildStageContextInput({
		stage: st,
		project,
		episode,
		allProjectAssets,
		artifactsByStage,
		historyMessages,
		userMessage: trimmedMessage
	});

	const aiResult = await callResponsesStructured({
		db,
		instructions: SKILL_PROMPTS[st],
		input,
		schema: STAGE_SCHEMAS[st],
		model,
		signal,
		onStream: (s) => onProgress({ type: 'stream', ...s }),
		fetchFn
	});
	throwIfAborted(signal);

	const chatReply = String(aiResult.data?.chat_reply ?? '').trim() || 'ดำเนินการอัปเดตข้อมูลแล้วครับ';
	let artifact = aiResult.data?.artifact ?? {};

	// Enforce whole-second duration invariant in Stage 2 beats
	if (st === 2 && Array.isArray(artifact.beats)) {
		artifact = {
			...artifact,
			beats: artifact.beats.map((/** @type {any} */ b, /** @type {number} */ idx) => ({
				...b,
				shot_order: Number.isInteger(b.shot_order) ? b.shot_order : idx + 1,
				estimated_duration: normalizeDurationSeconds(b.estimated_duration, 3)
			}))
		};
	}

	// Enforce Stage 4 invariants: shot 1 never extend, extend has empty image_prompt, integer duration
	if (st === 4 && Array.isArray(artifact.final_shots)) {
		artifact = {
			...artifact,
			final_shots: artifact.final_shots.map((/** @type {any} */ s, /** @type {number} */ idx) => {
				const isExtend = idx === 0 ? false : Boolean(s.is_extend);
				return {
					...s,
					shot_order: Number.isInteger(s.shot_order) ? s.shot_order : idx + 1,
					estimated_duration: normalizeDurationSeconds(s.estimated_duration, 3),
					is_extend: isExtend,
					image_prompt: isExtend ? '' : String(s.image_prompt ?? '')
				};
			})
		};
	}

	appendAgentMessage(db, {
		thread_id: thread.id,
		role: 'user',
		content: trimmedMessage
	});

	appendAgentMessage(db, {
		thread_id: thread.id,
		role: 'assistant',
		content: chatReply,
		artifact_snapshot: artifact,
		model: aiResult.model
	});

	const savedArtifact = upsertStageArtifact(db, episode.id, st, artifact);

	let syncedShots = null;
	if (st === 4) {
		syncedShots = applyStage4Artifact(
			db,
			episode.id,
			savedArtifact.artifact,
			artifactsByStage.get(3) ?? null
		);
	}

	const updatedThread = getOrCreateAgentThread(db, episode.id, st);
	const updatedMessages = listAgentMessages(db, updatedThread.id);

	return {
		stage: st,
		chat_reply: chatReply,
		artifact: savedArtifact.artifact,
		version: savedArtifact.version,
		updated_at: savedArtifact.updated_at,
		thread: updatedThread,
		messages: updatedMessages,
		syncedShots,
		model: aiResult.model
	};
}

/**
 * Autonomously architect a complete series (or continuation episodes for an existing project)
 * from a short creator idea: designs Style, Asset Bible (characters, outfits, props, locations),
 * episode titles/plots, and ready-to-shoot Thai scripts, then persists them into SQLite.
 *
 * @param {{
 *   db?: StudioDb,
 *   idea: string,
 *   episodeCount?: number | string | null,
 *   aspectRatio?: string | null,
 *   projectId?: number | string | null,
 *   intoProjectId?: number | string | null,
 *   attachments?: Array<string | { src: string, name?: string }>,
 *   images?: string[],
 *   model?: string,
 *   signal?: AbortSignal | null,
 *   onProgress?: (event: any) => void,
 *   fetchFn?: typeof fetch
 * }} params
 * `projectId` continues an existing series; `intoProjectId` designs a brand-new
 * series but saves it into an already-created empty project (the chat Studio
 * creates the project first so the story shows while the AI works).
 */
export async function architectSeriesFromIdea({
	db = getDb(),
	idea,
	episodeCount = null,
	aspectRatio = null,
	projectId = null,
	intoProjectId = null,
	attachments = [],
	images = [],
	model = DEFAULT_MODEL,
	signal = null,
	onProgress = () => {},
	fetchFn = fetch
}) {
	throwIfAborted(signal);
	const trimmedIdea = String(idea ?? '').trim();
	if (!trimmedIdea) {
		throw new Error('กรุณาระบุไอเดียเรื่องหรือแนวทางตอนใหม่');
	}

	const parsedCount =
		episodeCount === null ||
		episodeCount === undefined ||
		episodeCount === '' ||
		String(episodeCount).trim().toLowerCase() === 'auto'
			? null
			: Math.round(Number(episodeCount));
	const count =
		parsedCount !== null && Number.isFinite(parsedCount) && parsedCount > 0
			? Math.min(50, parsedCount)
			: null;

	const rawRatio = String(aspectRatio ?? '').trim();
	const ratio =
		!rawRatio || rawRatio.toLowerCase() === 'auto' ? null : rawRatio;

	let existing = null;
	if (projectId !== null && projectId !== undefined && projectId !== '') {
		const existingProject = getProjectById(db, projectId);
		if (!existingProject) {
			throw new Error('ไม่พบโปรเจกต์ที่ต้องการต่อยอด');
		}
		existing = {
			project: existingProject,
			assets: listAssetsByProject(db, existingProject.id),
			episodes: listEpisodesByProject(db, existingProject.id)
		};
	}

	// The Series Showrunner skill writes the story foundation (or the next episodes).
	const request = buildFoundationRequest({ idea: trimmedIdea, existing, count, ratio });
	const aiResult = await callResponsesStructured({
		db,
		instructions: request.instructions,
		input: request.input,
		schema: SERIES_FOUNDATION_SCHEMA,
		attachments,
		images,
		model,
		signal,
		onStream: (s) => onProgress({ type: 'stream', ...s }),
		fetchFn
	});
	throwIfAborted(signal);

	const blueprint = aiResult.data ?? {};
	let targetId = projectId;
	if (intoProjectId && !projectId) {
		updateProject(db, intoProjectId, {
			title: String(blueprint.project_title ?? '').trim() || undefined,
			aspect_ratio: String(blueprint.aspect_ratio ?? '').trim() || undefined,
			global_style_prompt: String(blueprint.global_style_prompt ?? '').trim() || undefined
		});
		targetId = intoProjectId;
	}
	const persisted = applySeriesBlueprint(db, blueprint, targetId);

	return {
		project: persisted.project,
		assets: persisted.assets,
		episodes: persisted.episodes,
		logline: String(blueprint.logline ?? '').trim(),
		model: aiResult.model
	};
}

/**
 * Autonomously execute Stages `startStage..4` for an episode in sequence,
 * syncing Stage 1 back to DB (when run) and syncing Stage 4 directly into `shots`.
 *
 * @param {{
 *   db?: StudioDb,
 *   episodeId: number | string,
 *   startStage?: number,
 *   model?: string,
 *   customDirection?: string,
 *   signal?: AbortSignal | null,
 *   fetchFn?: typeof fetch,
 *   onProgress?: (event: any) => void
 * }} params
 */
export async function runEpisodeAutopilot({
	db = getDb(),
	episodeId,
	startStage = 1,
	model = DEFAULT_MODEL,
	customDirection = '',
	signal = null,
	fetchFn = fetch,
	onProgress = () => {}
}) {
	throwIfAborted(signal);
	const ep = getEpisodeById(db, episodeId);
	if (!ep) {
		throw new Error('ไม่พบตอน (Episode) ที่ระบุ');
	}

	const rawStart = Math.round(Number(startStage) || 1);
	const normalizedStart = Math.min(4, Math.max(1, rawStart));
	const direction = String(customDirection ?? '').trim();

	/** @type {Array<{ stage: number, version: number, shotCount: number | null }>} */
	const stagesCompleted = [];
	/** @type {any} */
	let latestShots = null;
	let usedModel = model;

	for (let st = normalizedStart; st <= 4; st++) {
		throwIfAborted(signal);
		const meta = STAGE_META.find((m) => m.stage === st) ?? STAGE_META[0];
		onProgress({
			type: 'stage_start',
			stage: st,
			name: meta.name,
			roleTitle: meta.roleTitle
		});

		// Step 1 (the script) is written by the Series Showrunner skill, which keeps
		// the Bible as Canon and continues from the previous episode's notes.
		if (st === 1) {
			const written = await writeEpisodeScript({ db, episodeId: ep.id, direction, model, signal, onProgress, fetchFn });
			usedModel = written.model || usedModel;
			stagesCompleted.push({ stage: 1, version: 1, shotCount: null });
			onProgress({
				type: 'stage_done',
				stage: 1,
				name: meta.name,
				version: 1,
				summary: `เขียนบท EP ${ep.episode_number} และ Continuity Notes แล้ว`,
				shotCount: null
			});
			continue;
		}

		const basePrompt = meta.handoffPrompt;
		const durationHint =
			st === 2 || st === 4
				? '\n- Mandatory timing rule: output whole-integer seconds only (no decimals) for every estimated_duration.'
				: '';
		const dirNote = direction ? `\n- Additional Director Direction: ${direction}` : '';

		const result = await runStageAgent({
			db,
			episodeId: ep.id,
			stage: st,
			message: `${basePrompt}${durationHint}${dirNote}`,
			model,
			signal,
			onProgress,
			fetchFn
		});

		usedModel = result.model || usedModel;

		if (st === 4 && Array.isArray(result.syncedShots)) {
			latestShots = result.syncedShots;
		}

		const shotCount = Array.isArray(result.syncedShots) ? result.syncedShots.length : null;
		stagesCompleted.push({ stage: st, version: result.version, shotCount });

		onProgress({
			type: 'stage_done',
			stage: st,
			name: meta.name,
			version: result.version,
			summary: result.chat_reply,
			shotCount
		});
	}

	return {
		episodeId: ep.id,
		stagesCompleted,
		shots: latestShots,
		model: usedModel
	};
}
