/**
 * Words and colours shown to the user for things the app tracks. Kept in one
 * place so the chat, the job tracker and the shot list always agree.
 */

/** The four steps the AI goes through for each episode. */
export const AI_STAGES = /** @type {const} */ ([
	{ stage: 1, label: 'เขียนบท' },
	{ stage: 2, label: 'กำกับการแสดง' },
	{ stage: 3, label: 'วางมุมกล้อง' },
	{ stage: 4, label: 'เขียน Prompt' }
]);

/** @param {number} stage */
export function stageLabel(stage) {
	return AI_STAGES.find((s) => s.stage === stage)?.label ?? '';
}

/**
 * Where the user is with one shot. `dot` colours the status dot / select text,
 * `chip` colours the numbered circle in the shot jump bar.
 */
export const SHOT_STATUSES = /** @type {const} */ ([
	{ value: 'pending', label: 'ยังไม่ทำ', text: 'text-gh-fg-subtle', chip: 'bg-gh-elevated text-gh-fg-muted' },
	{ value: 'keyframe_done', label: 'ได้ภาพแล้ว', text: 'text-gh-attention', chip: 'bg-gh-attention/25 text-gh-attention-soft' },
	{ value: 'video_done', label: 'ได้วิดีโอแล้ว', text: 'text-gh-accent', chip: 'bg-gh-accent-emphasis/30 text-gh-accent-soft' },
	{ value: 'completed', label: 'เสร็จแล้ว', text: 'text-gh-success', chip: 'bg-gh-success-btn text-white' }
]);

/** @param {string} value */
export function shotStatus(value) {
	return SHOT_STATUSES.find((s) => s.value === value) ?? SHOT_STATUSES[0];
}
