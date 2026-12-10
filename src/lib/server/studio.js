import aiDirectorSkill from '../skills/00-ai-director.md?raw';
import { architectSeriesFromIdea, runEpisodeAutopilot } from '#lib/server/agents.js';
import { DIRECTOR_PLAN_SCHEMA, applyDirectorPlan } from '#lib/server/director.js';
import {
	appendProjectMessage,
	getDb,
	getEpisodeById,
	getProjectById,
	listAssetsByProject,
	listEpisodesByProject,
	listProjectMessages,
	listShotsByEpisode
} from '#lib/server/db.js';
import { OAuthRequiredError } from '#lib/server/oauth.js';
import { DEFAULT_MODEL, callResponsesStructured } from '#lib/server/openai.js';
import { resolveAssetDescriptions } from '#lib/server/prompts.js';

/** @typedef {import('#lib/types.js').StudioDb} StudioDb */

const STUDIO_ADDENDUM = `

## โหมดสตูดิโอแชต (ดูแลทั้งเรื่อง ไม่ใช่แค่ตอนเดียว)
- ผู้ใช้คุยกับคุณในแชตเดียวต่อหนึ่งเรื่อง คุณเห็นทุกตอน ตัวละคร และบทอยู่แล้ว
- ทำงานเชิงรุกเสมอ: ถ้าคำขอชัดพอให้ลงมือทำทันที ไม่ต้องถามยืนยัน ใช้ \`chat_only\` เฉพาะเมื่อผู้ใช้ถามหรือขอให้เสนอทางเลือกเท่านั้น
- \`target_episode_number\`: เลขตอนที่ต้องแก้หรือผลิต ถ้าผู้ใช้ไม่ระบุ ให้ใช้ FOCUS EPISODE
- \`produce_all_episodes\`: ใช้เมื่อผู้ใช้บอก "ทำต่อ", "ทำให้ครบทุกตอน", "ลุยเลย" และยังมีตอนที่ยังไม่มีช็อต — ระบบจะผลิตช็อตให้ทุกตอนที่ยังขาด
- \`suggestions\`: เสนอ 2–3 ขั้นต่อไปที่ผู้กำกับแนะนำ เขียนเป็นประโยคสั้น (ไม่เกิน 40 ตัวอักษร) ในมุมของผู้ใช้ เพื่อให้ผู้ใช้กดส่งได้ทันที เช่น "ทำ EP 3 ต่อเลย", "ให้นางเอกตอบโต้แรงกว่านี้"
- \`assistant_reply\`: สรุปสั้นๆ ว่าทำอะไรไปแล้ว และชี้ว่าขั้นต่อไปควรเป็นอะไร
- \`assistant_reply\` เขียนเป็น Markdown ได้ (ตัวหนา รายการหัวข้อย่อย) ให้อ่านง่าย แต่ไม่ต้องใช้หัวข้อใหญ่ (#)
- ถ้ามี SERIES BIBLE ให้ถือเป็น Canon: ห้ามเปลี่ยนตัวละคร หน้าตา สถานที่ หรือความลับที่ล็อกไว้เงียบๆ ถ้าคำขอขัดกับ Canon ให้ใช้ \`chat_only\` บอกจุดที่ขัดและถามยืนยันก่อน
- ถ้าผู้ใช้แนบรูปมา ให้ดูรูปและใช้เป็นข้อมูลอ้างอิง เช่น หน้าตาตัวละคร ชุด หรือบรรยากาศฉาก`;

export const STUDIO_PLAN_SCHEMA = (() => {
	const base = structuredClone(DIRECTOR_PLAN_SCHEMA);
	base.name = 'ai_studio_plan';
	const props = /** @type {any} */ (base.schema.properties);
	props.action.enum = [...props.action.enum, 'produce_all_episodes'];
	props.target_episode_number = { type: 'integer' };
	props.suggestions = { type: 'array', items: { type: 'string' } };
	base.schema.required = [...base.schema.required, 'target_episode_number', 'suggestions'];
	return base;
})();

/**
 * Pick the episode the conversation is currently "about": the latest one with shots,
 * else the first one without shots, else the last.
 * @param {Array<any>} episodes
 */
export function pickFocusEpisode(episodes) {
	if (!episodes.length) return null;
	const pending = episodes.find((ep) => !ep.shot_count);
	if (pending) return pending;
	return episodes[episodes.length - 1];
}

/**
 * Build the full-series context for one Studio chat turn.
 * @param {{ project: any, assets: Array<any>, episodes: Array<any>, focus: any, focusShots: Array<any>, history: Array<any>, userMessage: string }} ctx
 */
export function buildStudioContextInput({
	project,
	assets,
	episodes,
	focus,
	focusShots,
	history,
	userMessage
}) {
	const { formattedBible } = resolveAssetDescriptions(assets, assets);
	const latestNotes = [...episodes].reverse().find((ep) => String(ep.continuity_md ?? '').trim());
	const episodeList = episodes
		.map(
			(ep) =>
				`EP ${ep.episode_number} "${ep.title || ''}" — ${ep.shot_count || 0} ช็อต\n${
					ep.outline || String(ep.raw_script ?? '').slice(0, 400)
				}`
		)
		.join('\n\n');
	const shotsText = focusShots.length
		? focusShots
				.map(
					(s) =>
						`#${s.shot_order} [${s.shot_size} | ${s.is_extend ? 'EXTEND, ' : ''}${
							s.is_lipsync ? 'LIP-SYNC, ' : ''
						}${s.estimated_duration}s] Tags: ${(s.used_tags || []).join(', ') || '-'}
- Dialogue: ${s.dialogue || '(Silent)'}
- Image: ${s.image_prompt || '-'}
- Video: ${s.video_prompt}
- Audio: ${s.audio_prompt || '-'}`
				)
				.join('\n\n')
		: '(ยังไม่มีช็อต)';
	const recent = history
		.slice(-14)
		.map(
			(m) =>
				`${m.role === 'user' ? 'USER' : 'AI DIRECTOR'}: ${m.content}${
					m.meta?.images?.length ? ` [แนบรูป ${m.meta.images.length} รูป]` : ''
				}`
		)
		.join('\n');

	return [
		`SERIES:\n- Title: ${project.title} (${project.aspect_ratio || '9:16'})\n- Global Style: ${project.global_style_prompt}`,
		project.bible_md ? `SERIES BIBLE (Canon):\n${String(project.bible_md).slice(0, 12000)}` : '',
		`ASSET BIBLE:\n${formattedBible}`,
		`ALL EPISODES:\n${episodeList || '(ยังไม่มีตอน)'}`,
		latestNotes ? `CONTINUITY NOTES ล่าสุด (EP ${latestNotes.episode_number}):\n${latestNotes.continuity_md}` : '',
		focus
			? `FOCUS EPISODE: EP ${focus.episode_number} "${focus.title}"\nFull Script:\n${
					focus.raw_script || '(ยังไม่มีบท)'
				}\n\nShots:\n${shotsText}`
			: '',
		recent ? `CONVERSATION HISTORY:\n${recent}` : '',
		`USER MESSAGE:\n${userMessage}`
	]
		.filter(Boolean)
		.join('\n\n---\n\n');
}

/**
 * Produce shots for every episode that has none yet. Non-auth failures are
 * reported per episode so one bad episode does not lose the others.
 * @param {{ db: StudioDb, projectId: number, model: string, direction?: string, fetchFn?: typeof fetch, onProgress: (e: any) => void }} p
 */
async function produceMissingEpisodes({ db, projectId, model, direction = '', fetchFn, onProgress }) {
	/** @type {string[]} */
	const steps = [];
	/** @type {number[]} */
	const failed = [];
	const episodes = listEpisodesByProject(db, projectId).filter((/** @type {any} */ ep) => !ep.shot_count);

	onProgress({ type: 'batch_start', total: episodes.length });
	for (const [index, ep] of episodes.entries()) {
		const label = `EP ${ep.episode_number}: ${ep.title || ''}`.trim();
		onProgress({ type: 'episode_start', episodeNumber: ep.episode_number, label, index, total: episodes.length });
		try {
			const res = await runEpisodeAutopilot({
				db,
				episodeId: ep.id,
				startStage: String(ep.raw_script ?? '').trim() ? 2 : 1,
				model,
				customDirection: direction,
				fetchFn,
				onProgress: (evt) => onProgress({ ...evt, episodeNumber: ep.episode_number })
			});
			const count = Array.isArray(res.shots) ? res.shots.length : 0;
			const done = `แตกช็อต EP ${ep.episode_number} ครบ ${count} ช็อต`;
			steps.push(done);
			onProgress({ type: 'step_done', label: done });
		} catch (err) {
			if (err instanceof OAuthRequiredError) throw err;
			failed.push(ep.episode_number);
			const msg = `EP ${ep.episode_number} ยังไม่เสร็จ (${err instanceof Error ? err.message : 'error'})`;
			steps.push(msg);
			onProgress({ type: 'step_failed', label: msg });
		}
	}
	return { steps, failed };
}

/**
 * One turn of the chat-first Studio. A project with no episodes yet (a story just
 * started from an idea) gets the whole series built end-to-end. Otherwise the
 * Director decides what to change across the series and does it.
 *
 * The user's message is saved first, so it shows even if the page is left.
 *
 * @param {{
 *   db?: StudioDb,
 *   projectId: number | string,
 *   message: string,
 *   newSeries?: boolean,
 *   appendUser?: boolean,
 *   images?: string[],
 *   model?: string,
 *   fetchFn?: typeof fetch,
 *   onProgress?: (event: Record<string, any>) => void
 * }} params
 */
export async function runStudioTurn({
	db = getDb(),
	projectId,
	message,
	newSeries = false,
	appendUser = true,
	images = [],
	model = DEFAULT_MODEL,
	fetchFn = fetch,
	onProgress = () => {}
}) {
	const text = String(message ?? '').trim();
	if (!text) throw new Error('พิมพ์ไอเดียหรือสิ่งที่อยากให้ปรับได้เลย');

	const project = getProjectById(db, projectId);
	if (!project) throw new Error('ไม่พบเรื่องนี้');

	const episodes = listEpisodesByProject(db, project.id);
	// History excludes this turn's message so the prompt does not repeat it.
	const history = listProjectMessages(db, project.id);
	if (appendUser) {
		appendProjectMessage(db, {
			project_id: project.id,
			role: 'user',
			content: text,
			...(images.length ? { meta: { images } } : {})
		});
	}

	if (newSeries || episodes.length === 0) {
		return createSeriesFromIdea({ db, projectId: project.id, idea: text, images, model, fetchFn, onProgress });
	}

	const assets = listAssetsByProject(db, project.id);
	const focus = pickFocusEpisode(episodes);
	const focusShots = focus ? listShotsByEpisode(db, focus.id) : [];

	onProgress({ type: 'status', message: 'กำลังคิดว่าจะปรับตรงไหน...' });

	const aiResult = await callResponsesStructured({
		db,
		instructions: aiDirectorSkill + STUDIO_ADDENDUM,
		input: buildStudioContextInput({
			project,
			assets,
			episodes,
			focus,
			focusShots,
			history,
			userMessage: text
		}),
		schema: STUDIO_PLAN_SCHEMA,
		images,
		model,
		fetchFn
	});
	const plan = aiResult.data ?? {};
	const usedModel = aiResult.model || model;
	const action = String(plan.action || 'chat_only');
	const suggestions = cleanSuggestions(plan.suggestions);

	onProgress({ type: 'plan', action, summary: String(plan.summary_plan ?? '').trim() });

	/** @type {string[]} */
	let steps = [];
	let reply = String(plan.assistant_reply ?? '').trim() || 'เรียบร้อยครับ';

	if (action === 'produce_all_episodes') {
		const res = await produceMissingEpisodes({
			db,
			projectId: project.id,
			model: usedModel,
			direction: text,
			fetchFn,
			onProgress
		});
		steps = res.steps;
		if (!steps.length) reply = 'ทุกตอนมีช็อตครบแล้วครับ อยากให้ปรับตรงไหนบอกได้เลย';
	} else if (action !== 'chat_only') {
		const targetNo = Number(plan.target_episode_number);
		const target =
			episodes.find((/** @type {any} */ ep) => ep.episode_number === targetNo) ?? focus ?? null;
		if (target) {
			const res = await applyDirectorPlan({
				db,
				project,
				episode: getEpisodeById(db, target.id),
				plan,
				message: text,
				model: usedModel,
				fetchFn,
				onProgress
			});
			steps = res.steps;
		}
	}

	const saved = appendProjectMessage(db, {
		project_id: project.id,
		role: 'assistant',
		content: reply,
		meta: { action, steps, suggestions },
		model: usedModel
	});

	return { projectId: project.id, message: saved, model: usedModel };
}

/**
 * Build a whole series from an idea into an (empty) project that already exists.
 * @param {{ db: StudioDb, projectId: number, idea: string, images?: string[], model: string, fetchFn?: typeof fetch, onProgress: (e: any) => void }} p
 */
async function createSeriesFromIdea({ db, projectId, idea, images = [], model, fetchFn, onProgress }) {
	onProgress({ type: 'status', message: 'กำลังคิดเรื่อง ตัวละคร ฉาก และเขียนบททุกตอน...' });

	const created = await architectSeriesFromIdea({ db, idea, images, intoProjectId: projectId, model, fetchFn });

	const chars = created.assets.filter((/** @type {any} */ a) => a.asset_type === 'character');
	const outline = `วางโครงเรื่อง "${created.project.title}" ${created.episodes.length} ตอน, ตัวละคร ${chars.length} คน, ฉาก/พร็อพ ${created.assets.length - chars.length} รายการ`;
	onProgress({ type: 'project_created', projectId, title: created.project.title });
	onProgress({ type: 'step_done', label: outline });

	const usedModel = created.model || model;
	const { steps, failed } = await produceMissingEpisodes({
		db,
		projectId,
		model: usedModel,
		fetchFn,
		onProgress
	});

	const lastEp = created.episodes.reduce(
		(/** @type {number} */ m, /** @type {any} */ ep) => Math.max(m, ep.episode_number),
		0
	);
	const lead = chars[0]?.tag_name?.replace(/^@/, '') ?? 'ตัวเอก';
	const reply = [
		created.logline ? `**เรื่องย่อ:** ${created.logline}` : '',
		`ผมวาง Story Bible ตัวละคร สถานที่ และโครงทุกตอน แล้วเขียนบทและแตกช็อตพร้อม Prompt ให้ครบ ${created.episodes.length - failed.length} จาก ${created.episodes.length} ตอนแล้ว\n\n- **Story Bible และ Continuity Notes** อยู่ที่แท็บ \"เรื่อง\"\n- **บทและช็อตแต่ละตอน** อยู่ที่แท็บ \"ตอนและช็อต\"`,
		failed.length
			? `ตอน ${failed.join(', ')} ยังไม่เสร็จ พิมพ์ "ทำต่อ" ได้เลย ผมจะลองใหม่ให้`
			: 'ถ้าอยากปรับตรงไหน บอกมาเป็นคำพูดธรรมดาได้เลย'
	]
		.filter(Boolean)
		.join('\n\n');
	const suggestions = failed.length
		? ['ทำต่อให้ครบทุกตอน', `ปรับนิสัย ${lead} ให้เด่นขึ้น`]
		: [`สร้าง EP ${lastEp + 1} ต่อเลย`, `ปรับนิสัย ${lead} ให้เด่นขึ้น`, 'ขอฉากเปิด EP 1 ที่ช็อกกว่านี้'];

	const saved = appendProjectMessage(db, {
		project_id: projectId,
		role: 'assistant',
		content: reply,
		meta: { action: 'create_series', steps: [outline, ...steps], suggestions },
		model: usedModel
	});

	return { projectId, message: saved, model: usedModel };
}

/** @param {unknown} raw */
function cleanSuggestions(raw) {
	return (Array.isArray(raw) ? raw : [])
		.map((s) => String(s ?? '').trim())
		.filter(Boolean)
		.slice(0, 3);
}
