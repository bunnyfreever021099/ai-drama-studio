/**
 * Storyboard Grid & Gemini Omni 1.2 Flash (Reference-to-Video) prompt helpers.
 * Groups shots naturally by scene (@BG_*) and emotional/dialogue pacing up to 15s per sheet.
 */

export const MAX_STORYBOARD_SECONDS = 15;
export const MAX_STORYBOARD_CUTS = 12;

/**
 * Choose a compact grid layout (cols x rows) for `n` cuts.
 * @param {number} count
 * @returns {{ cols: number, rows: number, label: string }}
 */
export function gridLayoutForCount(count) {
	const n = Math.max(1, Math.min(MAX_STORYBOARD_CUTS, count));
	if (n <= 2) return { cols: 2, rows: 1, label: '2×1' };
	if (n <= 4) return { cols: 2, rows: 2, label: '2×2' };
	if (n <= 6) return { cols: 3, rows: 2, label: '3×2' };
	if (n <= 9) return { cols: 3, rows: 3, label: '3×3' };
	return { cols: 3, rows: 4, label: '3×4' };
}

/**
 * Extract the primary `@BG_...` location tag from a shot, if any.
 * @param {any} shot
 */
function primaryLocationTag(shot) {
	const tags = Array.isArray(shot?.used_tags) ? shot.used_tags : [];
	return tags.find((/** @type {string} */ t) => /^@?BG_/i.test(String(t))) || '';
}

/**
 * Extract outfit tags (`@Name:Outfit`) from a shot to avoid mixing outfits in one sheet.
 * @param {any} shot
 */
function outfitTagsKey(shot) {
	const tags = Array.isArray(shot?.used_tags) ? shot.used_tags : [];
	return tags
		.filter((/** @type {string} */ t) => /^@?[A-Za-z0-9_]+:[A-Za-z0-9_]+$/.test(String(t)))
		.sort()
		.join('|');
}

/**
 * Group consecutive shots into Storyboard sheets by scene (@BG_*) and outfit continuity first,
 * keeping each sheet <= `maxSeconds` (default 15s) and <= 12 cuts.
 * @param {any[]} shots
 * @param {number} [maxSeconds=15]
 */
export function groupShotsIntoStoryboards(shots, maxSeconds = MAX_STORYBOARD_SECONDS) {
	/** @type {any[][]} */
	const groups = [];
	/** @type {any[]} */
	let current = [];
	let currentSec = 0;
	let currentLoc = '';
	let currentOutfits = '';

	for (const shot of shots ?? []) {
		const dur = Math.max(1, Math.round(Number(shot?.estimated_duration) || 3));
		const loc = primaryLocationTag(shot);
		const outfits = outfitTagsKey(shot);
		const locChanged = Boolean(current.length && loc && currentLoc && loc !== currentLoc);
		const outfitChanged = Boolean(current.length && outfits && currentOutfits && outfits !== currentOutfits);
		const exceedsTime = current.length > 0 && currentSec + dur > maxSeconds;
		const exceedsCuts = current.length >= MAX_STORYBOARD_CUTS;

		if (locChanged || outfitChanged || exceedsTime || exceedsCuts) {
			groups.push(current);
			current = [];
			currentSec = 0;
			currentLoc = '';
			currentOutfits = '';
		}

		current.push(shot);
		currentSec += dur;
		if (loc) currentLoc = loc;
		if (outfits) currentOutfits = outfits;
	}

	if (current.length) groups.push(current);
	return groups;
}

/**
 * Format whole seconds as `MM:SS`.
 * @param {number} sec
 */
function formatTimestamp(sec) {
	const s = Math.max(0, Math.round(sec));
	const m = Math.floor(s / 60);
	const rem = s % 60;
	return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

/**
 * Condense a prompt line cleanly without rambling.
 * @param {string} text
 * @param {number} [maxLen=160]
 */
function concise(text, maxLen = 160) {
	const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
	if (clean.length <= maxLen) return clean;
	return `${clean.slice(0, maxLen - 1).trim()}…`;
}

/**
 * Build concise, production-ready Storyboard Image Prompt + Gemini Omni 1.2 Flash
 * Reference-to-Video Prompt for one grouped shot block.
 *
 * @param {any[]} groupShots
 * @param {any} project
 */
export function buildStoryboardPrompts(groupShots, project) {
	const grid = gridLayoutForCount(groupShots.length);
	const aspect = String(project?.aspect_ratio || '9:16').trim();
	const style = concise(project?.global_style_prompt || '', 140);

	/** @type {string[]} */
	const tags = [];
	const seenTags = new Set();
	let cursorSec = 0;

	/** @type {string[]} */
	const imageCuts = [];
	/** @type {string[]} */
	const videoCuts = [];

	for (let i = 0; i < groupShots.length; i++) {
		const s = groupShots[i];
		const dur = Math.max(1, Math.round(Number(s?.estimated_duration) || 3));
		const cutLabel = `CUT ${String(i + 1).padStart(2, '0')}`;
		const startTs = formatTimestamp(cursorSec);
		const endTs = formatTimestamp(cursorSec + dur);
		cursorSec += dur;

		for (const t of Array.isArray(s?.used_tags) ? s.used_tags : []) {
			if (t && !seenTags.has(t)) {
				seenTags.add(t);
				tags.push(t);
			}
		}

		const visualCue = concise(s?.image_prompt || s?.video_prompt || s?.dialogue || 'Continue scene', 140);
		imageCuts.push(`${cutLabel} (${startTs}): [${s?.shot_size || 'Medium Shot'}] ${visualCue}`);

		const motionCue = concise(s?.video_prompt || s?.dialogue || 'Natural subtle movement', 140);
		videoCuts.push(`${startTs}-${endTs} (${cutLabel}): ${motionCue}`);
	}

	const totalSec = cursorSec;
	const firstOrder = groupShots[0]?.shot_order ?? 1;
	const lastOrder = groupShots[groupShots.length - 1]?.shot_order ?? firstOrder;

	const imagePrompt = [
		`Create a ${grid.cols}x${grid.rows} storyboard grid (${aspect} panels, thin clean borders) keeping exact character faces, outfits, props, and lighting from the attached reference images.${style ? ` Style: ${style}.` : ''}`,
		`Label each panel cleanly in the top-left corner:`,
		...imageCuts
	].join('\n');

	const videoPrompt = [
		`Model: Gemini Omni 1.2 Flash | Mode: Reference-to-Video (${totalSec}s).`,
		`Generate a seamless cinematic video following the attached storyboard grid from CUT 01 to CUT ${String(groupShots.length).padStart(2, '0')} in order. Match framing, expressions, and pacing:`,
		...videoCuts
	].join('\n');

	return {
		grid,
		totalSec,
		firstOrder,
		lastOrder,
		tags,
		imagePrompt,
		videoPrompt
	};
}
