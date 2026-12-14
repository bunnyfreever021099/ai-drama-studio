import showrunnerSkill from '../skills/00-series-showrunner.md?raw';
import {
	getEpisodeById,
	getProjectById,
	listAssetsByProject,
	listEpisodesByProject,
	updateEpisode,
	upsertProjectAssets,
	upsertStageArtifact
} from '#lib/server/db.js';
import { DEFAULT_MODEL, callResponsesStructured, throwIfAborted } from '#lib/server/openai.js';

/**
 * The Series Showrunner skill (src/lib/skills/00-series-showrunner.md) writes the
 * story foundation and every episode's script. The skill describes a Markdown
 * hand-off; the app needs JSON it can save, so each call adds an "app adapter"
 * that maps the skill's six deliverables onto fields. Story writing only: shots
 * and prompts are made later by the production stages.
 */

const ASSET_ITEM = {
	type: 'object',
	properties: {
		asset_type: { type: 'string', enum: ['character', 'outfit', 'prop', 'location'] },
		tag_name: { type: 'string' },
		parent_tag: { type: 'string' },
		visual_desc: { type: 'string' },
		voice_desc: { type: 'string' }
	},
	required: ['asset_type', 'tag_name', 'parent_tag', 'visual_desc', 'voice_desc'],
	additionalProperties: false
};

export const SERIES_FOUNDATION_SCHEMA = {
	type: 'json_schema',
	name: 'series_foundation',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			project_title: { type: 'string' },
			logline: { type: 'string' },
			aspect_ratio: { type: 'string' },
			global_style_prompt: { type: 'string' },
			bible_markdown: { type: 'string' },
			assets: { type: 'array', items: ASSET_ITEM },
			episodes: {
				type: 'array',
				items: {
					type: 'object',
					properties: {
						episode_number: { type: 'integer' },
						title: { type: 'string' },
						outline: { type: 'string' },
						raw_script: { type: 'string' },
						scene_lighting_override: { type: 'string' }
					},
					required: ['episode_number', 'title', 'outline', 'raw_script', 'scene_lighting_override'],
					additionalProperties: false
				}
			},
			continuity_markdown: { type: 'string' }
		},
		required: [
			'project_title',
			'logline',
			'aspect_ratio',
			'global_style_prompt',
			'bible_markdown',
			'assets',
			'episodes',
			'continuity_markdown'
		],
		additionalProperties: false
	}
};

export const EPISODE_SCRIPT_SCHEMA = {
	type: 'json_schema',
	name: 'episode_script',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			raw_script: { type: 'string' },
			continuity_markdown: { type: 'string' },
			new_assets: { type: 'array', items: ASSET_ITEM }
		},
		required: ['raw_script', 'continuity_markdown', 'new_assets'],
		additionalProperties: false
	}
};

const ASSET_MAPPING = `- \`assets\`: แปลง Character Identity Lock และ Location Continuity Lock เป็นรายการอ้างอิงให้ทีมผลิตขั้นถัดไป
  - character: tag_name เป็นชื่อสั้นภาษาอังกฤษขึ้นต้นด้วย @ เช่น @Rin; visual_desc เป็นภาษาอังกฤษ บรรยายลักษณะคงที่ตาม Identity Lock (อายุ ใบหน้า ผม ตา ผิว รูปร่าง เอกลักษณ์); voice_desc ตามลักษณะการพูดและน้ำเสียง
  - outfit: ชุดประจำตัวที่ใช้ในเรื่อง tag เช่น @Rin:Office และ parent_tag เป็น tag ของตัวละคร เช่น @Rin
  - location: tag ขึ้นต้นด้วย @BG_ เช่น @BG_Office; visual_desc ภาษาอังกฤษตาม Location Continuity Lock
  - prop: สิ่งของสำคัญที่ต้องหน้าตาเหมือนเดิมทุกฉาก tag ขึ้นต้นด้วย @Prop_
  - ช่องที่ไม่ใช้ให้ใส่ "" (เช่น parent_tag ของตัวละคร, voice_desc ของสถานที่)
  - visual_desc เป็นคำบรรยายลักษณะ ไม่ใช่ Image Prompt: ห้ามใส่มุมกล้อง เลนส์ หรือคำสั่งสร้างภาพ
- ใน Bible ให้เขียน Character ID / Location ID คู่กับ tag เสมอ เช่น "CHAR-001 (@Rin)" เพื่อให้ทีมผลิตจับคู่ได้`;

const FOUNDATION_ADAPTER = `

---

## การส่งมอบในแอป AI Drama Studio (สำคัญ: ใช้แทนรูปแบบในข้อ 9)

ผู้ใช้ให้ไอเดียมาแล้วเสมอ ไม่ต้องถามคำถามเปิดตามข้อ 0.1 ให้ลงมือทำทั้ง 6 ส่วนเลย
ส่งผลลัพธ์เป็น JSON ตาม schema แทน Markdown หนึ่งก้อน โดยจัดลงช่องดังนี้:

- \`bible_markdown\`: ส่วนที่ 1–4 (SERIES BIBLE, CHARACTER BIBLE, LOCATION BIBLE, SERIES STORY ARC รวม Secret & Reveal Map พร้อมระบุว่ามี Spoiler) เป็น Markdown ภาษาไทย ใช้หัวข้อ ## สำหรับแต่ละส่วน
- \`episodes\`: ทุกตอนตาม Story Arc
  - \`outline\`: ข้อมูลตามข้อ 5.1 ของตอนนั้นแบบกระชับ (ภาษาไทย)
  - \`raw_script\`: ส่วนที่ 5 FULL SCRIPT ตามแม่แบบข้อ 7 เฉพาะตอนที่ได้รับมอบหมาย (ค่าเริ่มต้น EP01) ตอนอื่นใส่ "" — ระบบจะเรียกให้คุณเขียนบทตอนถัดไปทีละตอนพร้อม Continuity Notes ล่าสุด
  - \`scene_lighting_override\`: บรรยากาศแสงของตอน ภาษาอังกฤษสั้นๆ
- \`continuity_markdown\`: ส่วนที่ 6 CONTINUITY NOTES ของตอนที่เขียนบทเต็ม ตามแม่แบบ Episode Continuity
- \`project_title\`: ชื่อเรื่องภาษาไทย; \`logline\`: เรื่องย่อหนึ่งประโยคที่เปิดเผยต่อผู้ชมได้ (ห้ามมี Spoiler)
- \`aspect_ratio\`: ตามข้อมูลโครงการ (ค่าเริ่มต้น 9:16 สำหรับละครสั้นแนวตั้ง)
- \`global_style_prompt\`: ประโยคภาษาอังกฤษสั้นๆ บรรยายโทนและบรรยากาศภาพรวมของเรื่องจากโทนเรื่อง เพื่อให้ทีมผลิตใช้ภายหลัง (ไม่ใช่คำสั่งกล้อง)
${ASSET_MAPPING}`;

/**
 * Instructions + input for laying a new story's foundation, or extending an
 * existing one with more episodes (section 0.3: the Bible is Canon).
 * @param {{ idea: string, existing?: { project: any, assets: any[], episodes: any[] } | null, count?: number | null, ratio?: string | null }} p
 */
export function buildFoundationRequest({ idea, existing = null, count = null, ratio = null }) {
	if (!existing) {
		return {
			instructions: showrunnerSkill + FOUNDATION_ADAPTER,
			input: [
				`ไอเดียจากผู้ใช้:\n${idea}`,
				count ? `จำนวนตอนที่ผู้ใช้ขอ: ${count}` : 'จำนวนตอน: ใช้ตามที่ไอเดียระบุ ถ้าไม่ระบุใช้ค่าเริ่มต้นของ skill',
				ratio ? `อัตราส่วนวิดีโอที่ผู้ใช้ขอ: ${ratio}` : ''
			]
				.filter(Boolean)
				.join('\n\n')
		};
	}

	const { project, assets, episodes } = existing;
	const next = episodes.reduce((m, ep) => Math.max(m, Number(ep.episode_number) || 0), 0) + 1;
	const latest = [...episodes].reverse().find((ep) => String(ep.continuity_md ?? '').trim());
	return {
		instructions:
			showrunnerSkill +
			FOUNDATION_ADAPTER +
			`

## โหมดเขียนตอนต่อ (ข้อ 0.3)
- เรื่องนี้มี Bible และตอนเดิมอยู่แล้ว ใช้เป็น Canon ห้ามสร้าง Bible ใหม่ทับ
- \`bible_markdown\`: ใส่เฉพาะส่วนที่เพิ่มใหม่ (เช่น Story Arc ของตอนใหม่, ตัวละครหรือสถานที่ใหม่) ภายใต้หัวข้อ "## ส่วนต่อขยาย EP${String(next).padStart(2, '0')}+" หรือ "" ถ้าไม่มี
- \`episodes\`: เฉพาะตอนใหม่ เริ่มที่ EP ${next}; เขียน \`raw_script\` เต็มให้ตอนแรกของชุดใหม่เท่านั้น
- \`assets\`: เฉพาะตัวละคร/ชุด/สถานที่/สิ่งของที่เพิ่มใหม่ ใช้ tag เดิมเมื่ออ้างถึงของเดิม
- ถ้าคำขอขัดกับ Canon ให้รักษา Canon ไว้และเขียนจุดที่ขัดไว้ใน continuity_markdown`,
		input: [
			`เรื่อง: ${project.title} (${project.aspect_ratio})`,
			`SERIES BIBLE (Canon):\n${project.bible_md || '(เรื่องนี้ยังไม่มี Bible ให้อนุมานจากตอนเดิมและรายการตัวละคร)'}`,
			`ตัวละคร ชุด สถานที่ สิ่งของที่มีอยู่ (tag):\n${assets.map((a) => `${a.tag_name} (${a.asset_type}): ${a.visual_desc}`).join('\n') || '-'}`,
			`ตอนที่มีแล้ว:\n${episodes.map((ep) => `EP ${ep.episode_number} "${ep.title}": ${ep.outline || String(ep.raw_script ?? '').slice(0, 300)}`).join('\n') || '-'}`,
			latest ? `CONTINUITY NOTES ล่าสุด (EP ${latest.episode_number}):\n${latest.continuity_md}` : '',
			`คำขอของผู้ใช้สำหรับตอนต่อไป:\n${idea}`,
			count ? `จำนวนตอนใหม่ที่ผู้ใช้ขอ: ${count}` : 'จำนวนตอนใหม่: ตามคำขอ ถ้าไม่ระบุให้ 1 ตอน'
		]
			.filter(Boolean)
			.join('\n\n---\n\n')
	};
}

/**
 * Write one episode's full script with the Series Showrunner skill, continuing
 * from the latest earlier episode's Continuity Notes, then save the script, its
 * Continuity Notes, and any new cast/sets the episode needs.
 *
 * @param {{ db: any, episodeId: number | string, direction?: string, model?: string, signal?: AbortSignal | null, onProgress?: (evt: any) => void, fetchFn?: typeof fetch }} p
 */
export async function writeEpisodeScript({ db, episodeId, direction = '', model = DEFAULT_MODEL, signal = null, onProgress = () => {}, fetchFn = fetch }) {
	throwIfAborted(signal);
	const episode = getEpisodeById(db, episodeId);
	if (!episode) throw new Error('ไม่พบตอนที่จะเขียนบท');
	const project = getProjectById(db, episode.project_id);
	const assets = /** @type {any[]} */ (listAssetsByProject(db, project.id));
	const episodes = /** @type {any[]} */ (listEpisodesByProject(db, project.id));
	const before = episodes.filter((ep) => ep.episode_number < episode.episode_number);
	const handoff = [...before].reverse().find((ep) => String(ep.continuity_md ?? '').trim());
	const lastScript = [...before].reverse().find((ep) => String(ep.raw_script ?? '').trim());
	const isLast = episode.episode_number === Math.max(...episodes.map((ep) => ep.episode_number));

	const instructions =
		showrunnerSkill +
		`

---

## งานนี้ในแอป AI Drama Studio
เขียน FULL SCRIPT ของ EP${String(episode.episode_number).padStart(2, '0')} เพียงตอนเดียว ตามข้อ 0.3 (Bible และ Lock คือ Canon), โครงสร้าง A–E ในข้อ 6 (ใช้กับทุกตอน${isLast ? ' — ตอนนี้เป็นตอนสุดท้าย ให้คลี่คลายปมหลักตามแผนแทน Cliffhanger' : ''}) และแม่แบบฉากในข้อ 7
รับต่อจาก Next Episode Handoff ใน Continuity Notes ล่าสุดให้ตรงทั้งเวลา สถานที่ ชุด อารมณ์ และสิ่งที่ตัวละครรู้
ส่งเป็น JSON ตาม schema:
- \`raw_script\`: บทเต็มของตอนนี้ (Markdown ตามแม่แบบข้อ 7)
- \`continuity_markdown\`: ส่วนที่ 6 CONTINUITY NOTES ของตอนนี้
- \`new_assets\`: เฉพาะตัวละคร ชุด สถานที่ หรือสิ่งของที่ตอนนี้ต้องใช้แต่ยังไม่มี tag (ส่วนใหญ่ควรเป็น [])
${ASSET_MAPPING.replace('`assets`', '`new_assets`')}`;

	const input = [
		`เรื่อง: ${project.title} (${project.aspect_ratio})`,
		`SERIES BIBLE (Canon):\n${project.bible_md || '(ไม่มี Bible ให้ยึดตอนก่อนหน้าและรายการตัวละครเป็น Canon)'}`,
		`ตัวละคร ชุด สถานที่ สิ่งของ (tag):\n${assets.map((a) => `${a.tag_name} (${a.asset_type}): ${a.visual_desc}`).join('\n') || '-'}`,
		`โครงทุกตอน:\n${episodes.map((ep) => `EP ${ep.episode_number} "${ep.title}": ${ep.outline || '-'}`).join('\n')}`,
		handoff ? `CONTINUITY NOTES ล่าสุด (EP ${handoff.episode_number}):\n${handoff.continuity_md}` : '',
		!handoff && lastScript ? `บทตอนก่อนหน้า (EP ${lastScript.episode_number}) ช่วงท้าย:\n${String(lastScript.raw_script).slice(-2500)}` : '',
		`ตอนที่ต้องเขียน: EP ${episode.episode_number} "${episode.title}"\nโครงตอน: ${episode.outline || '(ไม่มีโครง ให้วางจาก Story Arc)'}`,
		direction ? `คำขอเพิ่มเติมจากผู้ใช้: ${direction}` : ''
	]
		.filter(Boolean)
		.join('\n\n---\n\n');

	const ai = await callResponsesStructured({
		db,
		instructions,
		input,
		schema: EPISODE_SCRIPT_SCHEMA,
		model,
		signal,
		onStream: (s) => onProgress({ type: 'stream', ...s }),
		fetchFn
	});
	throwIfAborted(signal);
	const out = ai.data ?? {};
	const script = String(out.raw_script ?? '').trim();
	if (!script) throw new Error(`AI ไม่ได้ส่งบท EP ${episode.episode_number} กลับมา`);

	if (Array.isArray(out.new_assets) && out.new_assets.length) {
		upsertProjectAssets(db, project.id, out.new_assets);
	}
	const saved = updateEpisode(db, episode.id, {
		raw_script: script,
		continuity_md: String(out.continuity_markdown ?? '').trim()
	});
	// The production stages read the script from the Stage 1 artifact.
	upsertStageArtifact(db, episode.id, 1, {
		global_style: project.global_style_prompt,
		assets: listAssetsByProject(db, project.id).map((/** @type {any} */ a) => ({
			tag_name: a.tag_name,
			asset_type: a.asset_type,
			visual_desc: a.visual_desc,
			voice_desc: a.voice_desc ?? ''
		})),
		episode_script: script
	});
	return { episode: saved, model: ai.model };
}
