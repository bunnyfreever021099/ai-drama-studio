/**
 * Shared slash-command registry mapping `/command` prefixes to Studio skills.
 */

export const SKILL_COMMANDS = /** @type {const} */ ([
	{
		command: '/new',
		skillFile: '',
		label: 'เริ่มแชตใหม่',
		description: 'เก็บแชตปัจจุบันไว้แล้วเริ่มคุยรอบใหม่ในเรื่องเดิม (บทและช็อตยังอยู่ครบ)'
	},
	{
		command: '/resume',
		skillFile: '',
		label: 'กลับไปแชตเดิม',
		description: 'เลือก Session แชตก่อนหน้าของเรื่องนี้เพื่อกลับมาคุยต่อ'
	},
	{
		command: '/director',
		skillFile: '00-ai-director.md',
		label: 'AI ผู้กำกับ',
		description: 'สั่งงานผู้กำกับภาพรวม แก้บท แก้ช็อต หรือวางแผนทั้งตอน'
	},
	{
		command: '/series',
		skillFile: '00-series-showrunner.md',
		label: 'Series Showrunner',
		description: 'วาง Story Bible, ตัวละคร, ฉาก, Story Arc และบทเต็มรายตอน'
	},
	{
		command: '/showrunner',
		skillFile: '01-showrunner.md',
		label: 'Showrunner (Stage 1)',
		description: 'ออกแบบตัวละคร ชุด พร็อพ ฉาก และเขียนบทละครของตอน'
	},
	{
		command: '/acting',
		skillFile: '02-acting-coach.md',
		label: 'Acting Coach (Stage 2)',
		description: 'แตกจังหวะการแสดง อารมณ์ บทพูด และเวลาพูดเป็นวินาที'
	},
	{
		command: '/camera',
		skillFile: '03-cinematographer.md',
		label: 'Cinematographer (Stage 3)',
		description: 'ออกแบบขนาดภาพ มุมกล้อง การเคลื่อนกล้อง และ Extend/Lip-Sync'
	},
	{
		command: '/prompt',
		skillFile: '04-prompt-engineer.md',
		label: 'Prompt Engineer (Stage 4)',
		description: 'ประกอบ Prompt ภาพ, วิดีโอ (Veo / Omni 1.2 Flash), และเสียง'
	},
	{
		command: '/sheet',
		skillFile: 'character-sheet.md',
		label: 'Character Sheet',
		description: 'เขียน Prompt ชีตตัวละคร 3 มุม + โคลสอัป เพื่อล็อกหน้าตาและชุด'
	}
]);

/**
 * Parse a leading `/command` from a chat message.
 * @param {string} message
 */
export function parseSlashCommand(message) {
	const trimmed = String(message ?? '').trim();
	if (!trimmed.startsWith('/')) return null;
	const match = /^(\/[a-zA-Z0-9_-]+)(?:\s+([\s\S]*))?$/.exec(trimmed);
	if (!match) return null;
	const cmd = match[1].toLowerCase();
	const entry = SKILL_COMMANDS.find((s) => s.command === cmd);
	if (!entry) return null;
	return {
		...entry,
		rest: String(match[2] ?? '').trim()
	};
}
