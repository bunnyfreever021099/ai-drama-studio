import { architectSeriesFromIdea, runEpisodeAutopilot } from '#lib/server/agents.js';
import {
	createShot,
	deleteShot,
	getEpisodeById,
	listAssetsByProject,
	listShotsByEpisode,
	parseUsedTags,
	updateEpisode,
	updateShot,
	upsertProjectAssets,
	upsertStageArtifact
} from '#lib/server/db.js';
import { normalizeDurationSeconds } from '#lib/utils/speechTimer.js';
import { throwIfAborted } from '#lib/server/openai.js';

/** @typedef {import('#lib/types.js').Asset} Asset */
/** @typedef {import('#lib/types.js').Shot} Shot */
/** @typedef {import('#lib/types.js').StudioDb} StudioDb */

export const DIRECTOR_PLAN_SCHEMA = {
	type: 'json_schema',
	name: 'ai_director_plan',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			action: {
				type: 'string',
				enum: [
					'chat_only',
					'full_episode_production',
					'update_assets_and_script',
					'edit_shots',
					'create_next_episode'
				]
			},
			assistant_reply: { type: 'string' },
			summary_plan: { type: 'string' },
			asset_updates: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						asset_type: {
							type: 'string',
							enum: ['character', 'outfit', 'prop', 'location']
						},
						tag_name: { type: 'string' },
						parent_tag: { type: 'string' },
						visual_desc: { type: 'string' },
						voice_desc: { type: 'string' }
					},
					required: ['asset_type', 'tag_name', 'parent_tag', 'visual_desc', 'voice_desc'],
					additionalProperties: false
				}
			},
			script_update: {
				type: 'object',
				properties: {
					has_update: { type: 'boolean' },
					title: { type: 'string' },
					raw_script: { type: 'string' },
					scene_lighting_override: { type: 'string' }
				},
				required: ['has_update', 'title', 'raw_script', 'scene_lighting_override'],
				additionalProperties: false
			},
			shot_edits: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						shot_order: { type: 'integer' },
						shot_size: { type: 'string' },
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
						'shot_size',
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
			},
			remove_shot_orders: {
				type: 'array',
				items: { type: 'integer' }
			},
			next_episode_idea: { type: 'string' },
			auto_produce_next_episode: { type: 'boolean' }
		},
		required: [
			'action',
			'assistant_reply',
			'summary_plan',
			'asset_updates',
			'script_update',
			'shot_edits',
			'remove_shot_orders',
			'next_episode_idea',
			'auto_produce_next_episode'
		],
		additionalProperties: false
	}
};

/**
 * Execute a Director plan (assets, script, shot edits, full production, next episode)
 * against one episode. Shared by the per-episode Director and the chat-first Studio.
 *
 * @param {{
 *   db: StudioDb,
 *   project: any,
 *   episode: any,
 *   plan: any,
 *   message: string,
 *   attachments?: Array<string | { src: string, name?: string }>,
 *   images?: string[],
 *   model: string,
 *   signal?: AbortSignal | null,
 *   fetchFn?: typeof fetch,
 *   onProgress?: (event: Record<string, any>) => void
 * }} params
 */
export async function applyDirectorPlan({
	db,
	project,
	episode,
	plan,
	message,
	attachments = [],
	images = [],
	model,
	signal = null,
	fetchFn = fetch,
	onProgress = () => {}
}) {
	throwIfAborted(signal);
	const action = String(plan.action || 'chat_only');
	/** @type {string[]} */
	const steps = [];
	/** @type {number[]} */
	const editedShotOrders = [];
	/** @type {{ projectId: number, id: number, episodeNumber: number, title: string } | null} */
	let createdEpisodeInfo = null;

	// 1. Apply Asset updates whenever AI planned any (unless strictly chat_only)
	const assetUpdates = Array.isArray(plan.asset_updates) ? plan.asset_updates : [];
	if (action !== 'chat_only' && assetUpdates.length > 0) {
		upsertProjectAssets(db, project.id, assetUpdates);
		const label = `อัปเดตตัวละคร / พร็อพ / ฉาก (${assetUpdates.length})`;
		steps.push(label);
		onProgress({ type: 'step_done', label });
	}

	// 2. Apply Script / Episode metadata updates whenever provided (unless strictly chat_only)
	const scriptUpdate = plan.script_update;
	if (action !== 'chat_only' && scriptUpdate?.has_update) {
		/** @type {Record<string, any>} */
		const epPatch = {};
		if (String(scriptUpdate.title ?? '').trim()) {
			epPatch.title = String(scriptUpdate.title).trim();
		}
		if (String(scriptUpdate.raw_script ?? '').trim()) {
			epPatch.raw_script = String(scriptUpdate.raw_script).trim();
		}
		if (String(scriptUpdate.scene_lighting_override ?? '').trim()) {
			epPatch.scene_lighting_override = String(scriptUpdate.scene_lighting_override).trim();
		}
		if (Object.keys(epPatch).length > 0) {
			updateEpisode(db, episode.id, epPatch);
			const label = epPatch.raw_script ? 'อัปเดตบทละคร' : 'อัปเดตข้อมูลตอน';
			steps.push(label);
			onProgress({ type: 'step_done', label });
		}
	}

	// 3. Action-specific execution
	if (action === 'edit_shots') {
		const removeOrders = new Set(
			(Array.isArray(plan.remove_shot_orders) ? plan.remove_shot_orders : []).map(
				(/** @type {any} */ n) => Number(n)
			)
		);
		const currentShots = listShotsByEpisode(db, episode.id);
		const byOrder = new Map(currentShots.map((/** @type {Shot} */ s) => [s.shot_order, s]));

		if (removeOrders.size > 0) {
			for (const s of currentShots) {
				if (removeOrders.has(s.shot_order)) {
					deleteShot(db, s.id);
				}
			}
		}

		const edits = Array.isArray(plan.shot_edits) ? plan.shot_edits : [];
		let maxOrder = currentShots.reduce(
			(/** @type {number} */ max, /** @type {Shot} */ s) => Math.max(max, s.shot_order),
			0
		);

		for (const edit of edits) {
			const candidateOrder = Number(edit.shot_order);
			const order =
				Number.isInteger(candidateOrder) && candidateOrder > 0 ? candidateOrder : ++maxOrder;
			maxOrder = Math.max(maxOrder, order);
			const isExtend = order === 1 ? false : Boolean(edit.is_extend);
			const duration = normalizeDurationSeconds(edit.estimated_duration, 3);
			const existing = byOrder.get(order);

			const payload = {
				shot_order: order,
				shot_size: String(edit.shot_size || existing?.shot_size || 'Medium Shot').trim(),
				used_tags: parseUsedTags(edit.used_tags),
				is_extend: isExtend,
				is_lipsync: Boolean(edit.is_lipsync),
				estimated_duration: duration,
				dialogue: String(edit.dialogue ?? ''),
				image_prompt: isExtend ? '' : String(edit.image_prompt ?? ''),
				video_prompt:
					String(edit.video_prompt ?? '').trim() || 'Subtle cinematic camera movement',
				audio_prompt: String(edit.audio_prompt ?? '')
			};

			if (existing && !removeOrders.has(order)) {
				updateShot(db, existing.id, payload);
			} else {
				createShot(db, { episode_id: episode.id, ...payload });
			}
			editedShotOrders.push(order);
		}

		const updatedShots = listShotsByEpisode(db, episode.id);
		if (updatedShots.length > 0) {
			upsertStageArtifact(db, episode.id, 4, {
				final_shots: updatedShots.map((/** @type {Shot} */ s) => ({
					shot_order: s.shot_order,
					used_tags: s.used_tags,
					is_extend: s.is_extend,
					is_lipsync: s.is_lipsync,
					estimated_duration: s.estimated_duration,
					dialogue: s.dialogue,
					image_prompt: s.image_prompt,
					video_prompt: s.video_prompt,
					audio_prompt: s.audio_prompt
				}))
			});
		}

		if (editedShotOrders.length > 0 || removeOrders.size > 0) {
			const orderSummary =
				editedShotOrders.length > 0
					? `ช็อต ${editedShotOrders.map((n) => `#${n}`).join(', ')}`
					: `ลบช็อต ${Array.from(removeOrders).map((n) => `#${n}`).join(', ')}`;
			const label = `ปรับปรุง ${orderSummary}`;
			steps.push(label);
			onProgress({ type: 'step_done', label });
		}
	} else if (action === 'full_episode_production') {
		const freshEpisode = getEpisodeById(db, episode.id);
		const freshAssets = listAssetsByProject(db, project.id);
		const hasScriptNow = Boolean(String(freshEpisode?.raw_script ?? '').trim());

		if (hasScriptNow) {
			upsertStageArtifact(db, episode.id, 1, {
				global_style: project.global_style_prompt,
				assets: freshAssets.map((/** @type {Asset} */ a) => ({
					tag_name: a.tag_name,
					asset_type: a.asset_type,
					visual_desc: a.visual_desc,
					voice_desc: a.voice_desc ?? ''
				})),
				episode_script: freshEpisode.raw_script
			});
		}

		const autopilotRes = await runEpisodeAutopilot({
			db,
			episodeId: episode.id,
			startStage: hasScriptNow ? 2 : 1,
			model,
			customDirection: message,
			signal,
			fetchFn,
			onProgress
		});

		const shotCount = Array.isArray(autopilotRes.shots) ? autopilotRes.shots.length : 0;
		steps.push(`สร้างครบ ${shotCount} ช็อต & Prompt 3 ช่อง`);
	} else if (action === 'create_next_episode') {
		throwIfAborted(signal);
		const nextIdea = String(plan.next_episode_idea || message).trim();
		const created = await architectSeriesFromIdea({
			db,
			projectId: project.id,
			idea: nextIdea,
			episodeCount: null,
			attachments,
			images,
			model,
			signal,
			onProgress,
			fetchFn
		});
		const nextEp = created.episodes[0] ?? null;

		if (nextEp) {
			createdEpisodeInfo = {
				projectId: project.id,
				id: nextEp.id,
				episodeNumber: nextEp.episode_number,
				title: nextEp.title || `ตอนที่ ${nextEp.episode_number}`
			};
			steps.push(`สร้าง EP ${nextEp.episode_number}: ${createdEpisodeInfo.title}`);

			if (plan.auto_produce_next_episode !== false) {
				const epAuto = await runEpisodeAutopilot({
					db,
					episodeId: nextEp.id,
					startStage: String(nextEp.raw_script ?? '').trim() ? 2 : 1,
					model,
					customDirection: nextIdea,
					signal,
					fetchFn,
					onProgress
				});
				const count = Array.isArray(epAuto.shots) ? epAuto.shots.length : 0;
				steps.push(`สร้างช็อต EP ${nextEp.episode_number} ครบ ${count} ช็อต`);
			}

			onProgress({
				type: 'episode_created',
				projectId: project.id,
				episode: createdEpisodeInfo
			});
		}
	}

	return { action, steps, editedShotOrders, createdEpisodeInfo };
}
