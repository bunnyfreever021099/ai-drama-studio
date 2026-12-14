/**
 * Extract human-readable Thai progress milestones and sub-steps incrementally
 * while OpenAI Responses API streams a structured JSON schema reply.
 * No raw JSON is ever surfaced to the user.
 */

const STUDIO_ACTION_LABELS = /** @type {Record<string, string>} */ ({
	chat_only: 'เตรียมคำตอบ',
	edit_shots: 'วางแผนปรับแก้ช็อต',
	full_episode_production: 'วางแผนผลิตทั้งตอน',
	produce_all_episodes: 'วางแผนผลิตตอนที่เหลือ',
	create_next_episode: 'วางแผนสร้างตอนถัดไป',
	update_assets_and_script: 'วางแผนอัปเดตตัวละครและบท'
});

/**
 * Safely extract a completed JSON string field value for `key`.
 * @param {string} text
 * @param {string} key
 */
function extractJsonStringValue(text, key) {
	const re = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)"`);
	const match = re.exec(text);
	if (!match) return '';
	try {
		return String(JSON.parse(`"${match[1]}"`) ?? '');
	} catch {
		return match[1].replace(/\\n/g, '\n').replace(/\\"/g, '"');
	}
}

/**
 * Read a JSON string field whether still streaming (unclosed quote) or already closed.
 * @param {string} text
 * @param {string} key
 */
function slicePartialJsonString(text, key) {
	const startRe = new RegExp(`"${key}"\\s*:\\s*"`);
	const match = startRe.exec(text);
	if (!match) return '';
	let raw = '';
	let escaped = false;
	for (let i = match.index + match[0].length; i < text.length; i++) {
		const ch = text[i];
		if (escaped) {
			if (ch === 'n') raw += '\n';
			else if (ch === 't') raw += ' ';
			else if (ch === 'r') raw += '';
			else raw += ch;
			escaped = false;
			continue;
		}
		if (ch === '\\') {
			escaped = true;
			continue;
		}
		if (ch === '"') break;
		raw += ch;
	}
	return raw;
}

/**
 * Slice `text` starting from the first occurrence of `"key":`.
 * @param {string} text
 * @param {string} key
 */
function sliceFromKey(text, key) {
	const re = new RegExp(`"${key}"\\s*:`);
	const match = re.exec(text);
	return match ? text.slice(match.index) : '';
}

/**
 * Count occurrences of `"itemKey":` inside a sliced JSON section.
 * @param {string} section
 * @param {string} itemKey
 */
function countKey(section, itemKey) {
	if (!section) return 0;
	const matches = section.match(new RegExp(`"${itemKey}"\\s*:`, 'g'));
	return matches ? matches.length : 0;
}

/**
 * Derive current activity string and sub-step checklist from partial structured JSON.
 *
 * @param {string} streamedText
 * @param {string} [schemaName]
 * @returns {{
 *   activity: string,
 *   substeps: Array<{ id: string, label: string, status: 'running' | 'done' }>,
 *   chars: number
 * }}
 */
export function parseJsonStreamMilestones(streamedText, schemaName = '') {
	const text = String(streamedText ?? '');
	const chars = text.length;
	/** @type {Array<{ id: string, label: string }>} */
	const rawSteps = [];

	if (schemaName === 'series_foundation') {
		const title = extractJsonStringValue(text, 'project_title').trim();
		if (title) {
			rawSteps.push({ id: 'title', label: `ตั้งชื่อเรื่อง "${title}"` });
		} else if (/"project_title"\s*:|"logline"\s*:/.test(text)) {
			rawSteps.push({ id: 'title', label: 'กำลังตั้งชื่อเรื่องและเรื่องย่อ' });
		}

		if (/"bible_markdown"\s*:/.test(text)) {
			const bible = slicePartialJsonString(text, 'bible_markdown');
			const headings = [...bible.matchAll(/(?:^|\n)##\s+([^\n]+)/g)];
			const latest = headings.at(-1)?.[1]?.trim() ?? '';
			const shortHeading = latest.length > 48 ? `${latest.slice(0, 48)}…` : latest;
			rawSteps.push({
				id: 'bible',
				label: shortHeading ? `เขียน Story Bible (${shortHeading})` : 'เขียน Story Bible'
			});
		}

		const assetsSlice = sliceFromKey(text, 'assets');
		if (assetsSlice) {
			const assetCount = countKey(sliceFromKey(text.split('"episodes"')[0] || assetsSlice, 'assets'), 'tag_name');
			rawSteps.push({
				id: 'assets',
				label:
					assetCount > 0
						? `ออกแบบตัวละคร ฉาก และพร็อพ (${assetCount} รายการ)`
						: 'ออกแบบตัวละคร ฉาก และพร็อพ'
			});
		}

		const episodesSlice = sliceFromKey(text, 'episodes');
		if (episodesSlice) {
			const epCount = countKey(episodesSlice, 'episode_number');
			rawSteps.push({
				id: 'episodes',
				label: epCount > 0 ? `วางโครงเรื่องทุกตอน (${epCount} ตอน)` : 'วางโครงเรื่องรายตอน'
			});
			const ep1Script = slicePartialJsonString(episodesSlice, 'raw_script').trim();
			if (ep1Script.length > 20) {
				rawSteps.push({ id: 'ep1_script', label: 'เขียนบทเต็ม EP 1' });
			}
		}

		if (/"continuity_markdown"\s*:/.test(text)) {
			rawSteps.push({ id: 'continuity', label: 'สรุป Continuity Notes' });
		}
	} else if (schemaName === 'episode_script') {
		if (/"raw_script"\s*:/.test(text)) {
			const script = slicePartialJsonString(text, 'raw_script');
			const scenes = script.match(/(?:ฉากที่\s*\d+|SCENE\s*\d+|(?:^|\n)###\s+)/gi);
			const sceneCount = scenes ? scenes.length : 0;
			rawSteps.push({
				id: 'script',
				label: `เขียนบทละคร (${sceneCount ? `${sceneCount} ฉาก · ` : ''}${chars.toLocaleString('en-US')} ตัวอักษร)`
			});
		}
		if (/"continuity_markdown"\s*:/.test(text)) {
			rawSteps.push({ id: 'continuity', label: 'สรุป Continuity Notes' });
		}
		if (/"new_assets"\s*:/.test(text)) {
			rawSteps.push({ id: 'new_assets', label: 'ตรวจสอบตัวละคร/ฉากเพิ่มเติม' });
		}
	} else if (schemaName === 'stage_2_acting_coach') {
		const beatsSlice = sliceFromKey(text, 'beats');
		if (beatsSlice) {
			const n = countKey(beatsSlice, 'shot_order');
			rawSteps.push({
				id: 'beats',
				label: n > 0 ? `วางจังหวะการแสดงและบทพูด (${n} ช็อต)` : 'วางจังหวะการแสดงและบทพูด'
			});
		}
		if (/"chat_reply"\s*:/.test(text)) {
			rawSteps.push({ id: 'reply', label: 'สรุปแนวทางกำกับการแสดง' });
		}
	} else if (schemaName === 'stage_3_cinematographer') {
		const shotsSlice = sliceFromKey(text, 'shots');
		if (shotsSlice) {
			const n = countKey(shotsSlice, 'shot_order');
			rawSteps.push({
				id: 'shots',
				label: n > 0 ? `ออกแบบมุมกล้องและขนาดภาพ (${n} ช็อต)` : 'ออกแบบมุมกล้องและขนาดภาพ'
			});
		}
		if (/"chat_reply"\s*:/.test(text)) {
			rawSteps.push({ id: 'reply', label: 'สรุปแผนมุมกล้อง' });
		}
	} else if (schemaName === 'stage_4_prompt_engineer') {
		const finalSlice = sliceFromKey(text, 'final_shots');
		if (finalSlice) {
			const n = countKey(finalSlice, 'shot_order');
			rawSteps.push({
				id: 'prompts',
				label: n > 0 ? `เขียน Prompt ภาพ/วิดีโอ/เสียง (${n} ช็อต)` : 'เขียน Prompt ภาพ/วิดีโอ/เสียง'
			});
		}
		if (/"chat_reply"\s*:/.test(text)) {
			rawSteps.push({ id: 'reply', label: 'ตรวจสอบและสรุปชุด Prompt' });
		}
	} else if (schemaName === 'ai_studio_plan') {
		const action = extractJsonStringValue(text, 'action').trim();
		if (action) {
			rawSteps.push({
				id: 'action',
				label: STUDIO_ACTION_LABELS[action] || 'วิเคราะห์คำสั่ง'
			});
		}
		const summaryPlan = extractJsonStringValue(text, 'summary_plan').trim();
		if (summaryPlan) {
			const shortPlan = summaryPlan.length > 60 ? `${summaryPlan.slice(0, 60)}…` : summaryPlan;
			rawSteps.push({ id: 'summary_plan', label: `แผนงาน: ${shortPlan}` });
		}
		if (/"asset_updates"\s*:\s*\[[^\]]*"tag_name"/.test(text)) {
			const n = countKey(sliceFromKey(text, 'asset_updates').split('"script_update"')[0], 'tag_name');
			rawSteps.push({
				id: 'assets',
				label: `เตรียมอัปเดตตัวละคร/ฉาก (${Math.max(1, n)} รายการ)`
			});
		}
		if (/"has_update"\s*:\s*true/.test(text)) {
			rawSteps.push({ id: 'script', label: 'ปรับปรุงบทละคร' });
		}
		if (/"shot_edits"\s*:\s*\[[^\]]*"shot_order"/.test(text)) {
			const n = countKey(sliceFromKey(text, 'shot_edits').split('"next_episode_idea"')[0], 'shot_order');
			rawSteps.push({ id: 'shot_edits', label: `ปรับรายละเอียดช็อต (${Math.max(1, n)} ช็อต)` });
		}
		if (/"assistant_reply"\s*:/.test(text)) {
			rawSteps.push({ id: 'reply', label: 'เรียบเรียงคำตอบให้ผู้ใช้' });
		}
	}

	if (!rawSteps.length) {
		rawSteps.push({
			id: 'writing',
			label: `กำลังเขียนข้อมูล (${chars.toLocaleString('en-US')} ตัวอักษร)`
		});
	}

	const substeps = rawSteps.map((step, index) => ({
		id: step.id,
		label: step.label,
		status: /** @type {'running' | 'done'} */ (index === rawSteps.length - 1 ? 'running' : 'done')
	}));

	return {
		activity: substeps.at(-1)?.label || '',
		substeps,
		chars
	};
}
