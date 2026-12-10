import {
	cleanSpokenText,
	estimateSpeechDuration,
	normalizeDurationSeconds
} from './speechTimer.js';

/**
 * Format seconds into SRT timestamp `HH:MM:SS,mmm`.
 * @param {number} totalSeconds
 * @returns {string}
 */
export function formatSrtTimestamp(totalSeconds) {
	const safeSeconds = Math.max(0, Number(totalSeconds) || 0);
	const totalMs = Math.round(safeSeconds * 1000);
	const hours = Math.floor(totalMs / 3600000);
	const minutes = Math.floor((totalMs % 3600000) / 60000);
	const seconds = Math.floor((totalMs % 60000) / 1000);
	const millis = totalMs % 1000;

	return [
		String(hours).padStart(2, '0'),
		String(minutes).padStart(2, '0'),
		String(seconds).padStart(2, '0')
	].join(':') + `,${String(millis).padStart(3, '0')}`;
}

/**
 * Format seconds into compact `MM:SS` display for voiceover scripts.
 * @param {number} totalSeconds
 * @returns {string}
 */
function formatCueClock(totalSeconds) {
	const safe = Math.max(0, Math.round(Number(totalSeconds) || 0));
	const mins = Math.floor(safe / 60);
	const secs = String(safe % 60).padStart(2, '0');
	return `${String(mins).padStart(2, '0')}:${secs}`;
}

/**
 * Get whole-second numeric duration for a shot, falling back to Thai speech estimation.
 * @param {any} shot
 * @returns {number}
 */
function resolveShotDuration(shot) {
	const explicit = Number(shot?.estimated_duration);
	if (Number.isFinite(explicit) && explicit > 0) {
		return normalizeDurationSeconds(explicit);
	}
	return estimateSpeechDuration(shot?.dialogue);
}

/**
 * Generate an `.srt` subtitle file aligned to shot timings.
 * Silent shots advance the timeline cursor without emitting empty subtitle cues.
 * @param {Array<any>} shots
 * @param {{ stripSpeakerPrefix?: boolean }} [options]
 * @returns {string}
 */
export function generateSrt(shots, options = {}) {
	const { stripSpeakerPrefix = true } = options;
	const sorted = [...(shots ?? [])].sort((a, b) => (a.shot_order ?? 0) - (b.shot_order ?? 0));

	const blocks = [];
	let cursor = 0;
	let cueIndex = 1;

	for (const shot of sorted) {
		const duration = resolveShotDuration(shot);
		const start = cursor;
		const end = cursor + duration;
		cursor = end;

		const rawDialogue = String(shot?.dialogue ?? '').trim();
		const text = stripSpeakerPrefix
			? cleanSpokenText(rawDialogue) || rawDialogue
			: rawDialogue;

		if (!text) continue;

		blocks.push(
			`${cueIndex}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${text}`
		);
		cueIndex += 1;
	}

	return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}

/**
 * Resolve speaker character label and voice direction for a shot.
 * Checks dialogue prefix (`Name: ...`), then shot `used_tags` matched against Asset Bible.
 * @param {any} shot
 * @param {Array<any>} assets
 */
function resolveSpeakerInfo(shot, assets) {
	const assetList = assets ?? [];
	const byTag = new Map(assetList.map((a) => [String(a.tag_name), a]));
	const byId = new Map(assetList.map((a) => [a.id, a]));

	const rawDialogue = String(shot?.dialogue ?? '').trim();
	const prefixMatch = rawDialogue.match(/^\s*([^\n:：]{1,28})[:：]\s*(.+)$/u);
	const explicitSpeaker = prefixMatch ? prefixMatch[1].trim() : null;
	const lineText = prefixMatch ? prefixMatch[2].trim() : rawDialogue;

	const tags = Array.isArray(shot?.used_tags) ? shot.used_tags : [];
	let matchedCharacter = null;

	// 1. Try matching explicit speaker name against character tag names (e.g. "คิน" / "Kin" -> "@Kin")
	if (explicitSpeaker) {
		const lower = explicitSpeaker.toLowerCase();
		for (const asset of assetList) {
			if (asset.asset_type !== 'character') continue;
			const cleanTag = asset.tag_name.replace(/^@/, '').toLowerCase();
			if (cleanTag === lower || cleanTag.includes(lower) || lower.includes(cleanTag)) {
				matchedCharacter = asset;
				break;
			}
		}
	}

	// 2. Fallback to character/outfit in used_tags
	if (!matchedCharacter) {
		for (const tag of tags) {
			const asset = byTag.get(tag);
			if (!asset) continue;
			if (asset.asset_type === 'character') {
				matchedCharacter = asset;
				break;
			}
			if (asset.asset_type === 'outfit' && asset.parent_asset_id) {
				const parent = byId.get(asset.parent_asset_id);
				if (parent) {
					matchedCharacter = parent;
					break;
				}
			}
		}
	}

	const speakerLabel = explicitSpeaker
		? matchedCharacter
			? `${explicitSpeaker} (${matchedCharacter.tag_name})`
			: explicitSpeaker
		: matchedCharacter
			? matchedCharacter.tag_name
			: 'Narrator / Unassigned';

	return {
		speakerKey: matchedCharacter?.tag_name ?? speakerLabel,
		speakerLabel,
		voiceDesc: matchedCharacter?.voice_desc ?? null,
		lineText
	};
}

/**
 * Generate a formatted Voiceover Script (Timeline + Grouped by Character) for ElevenLabs / AI Dubbing.
 * @param {Array<any>} shots
 * @param {Array<any>} [assets]
 * @param {{ episodeTitle?: string, episodeNumber?: number | string }} [meta]
 * @returns {string}
 */
export function generateVoiceScript(shots, assets = [], meta = {}) {
	const sorted = [...(shots ?? [])].sort((a, b) => (a.shot_order ?? 0) - (b.shot_order ?? 0));
	const characters = (assets ?? []).filter((a) => a.asset_type === 'character');

	let cursor = 0;
	const timelineEntries = [];
	/** @type {Map<string, { label: string, voiceDesc: string | null, items: Array<any> }>} */
	const grouped = new Map();

	for (const shot of sorted) {
		const duration = resolveShotDuration(shot);
		const start = cursor;
		const end = cursor + duration;
		cursor = end;

		const rawDialogue = String(shot?.dialogue ?? '').trim();
		const audioPrompt = String(shot?.audio_prompt ?? '').trim();
		if (!rawDialogue && !audioPrompt) continue;

		const speaker = resolveSpeakerInfo(shot, assets);
		const entry = {
			shotOrder: shot.shot_order,
			start,
			end,
			duration,
			isLipsync: Boolean(shot.is_lipsync),
			audioPrompt,
			...speaker
		};

		if (rawDialogue) {
			timelineEntries.push(entry);
			let group = grouped.get(speaker.speakerKey);
			if (!group) {
				group = {
					label: speaker.speakerLabel,
					voiceDesc: speaker.voiceDesc,
					items: []
				};
				grouped.set(speaker.speakerKey, group);
			}
			group.items.push(entry);
		} else {
			timelineEntries.push({
				...entry,
				speakerLabel: 'SFX / Ambience',
				lineText: '(No dialogue)'
			});
		}
	}

	const headerLines = [
		`=== VOICEOVER & AUDIO SCRIPT${meta.episodeNumber ? ` — EP ${meta.episodeNumber}` : ''}${meta.episodeTitle ? `: ${meta.episodeTitle}` : ''} ===`,
		`Total Estimated Runtime: ${Math.round(cursor)}s | Spoken Cues: ${timelineEntries.filter((e) => e.lineText !== '(No dialogue)').length}`,
		''
	];

	if (characters.length > 0) {
		headerLines.push('--- CHARACTER VOICE PROFILES ---');
		for (const char of characters) {
			headerLines.push(`${char.tag_name}: ${char.voice_desc || 'No voice direction specified'}`);
		}
		headerLines.push('');
	}

	headerLines.push('--- 1. TIMELINE ORDER (เรียงตามช็อต) ---');
	if (timelineEntries.length === 0) {
		headerLines.push('(No dialogue or audio cues in this episode)');
	} else {
		for (const item of timelineEntries) {
			const badges = [
				`#${String(item.shotOrder).padStart(2, '0')}`,
				`[${formatCueClock(item.start)} - ${formatCueClock(item.end)}]`,
				item.isLipsync ? '[LIP-SYNC]' : null
			]
				.filter(Boolean)
				.join(' ');
			const cue = item.audioPrompt ? ` (${item.audioPrompt})` : '';
			headerLines.push(`${badges} ${item.speakerLabel}${cue}`);
			headerLines.push(`  "${item.lineText}"`);
		}
	}

	if (grouped.size > 0) {
		headerLines.push('');
		headerLines.push('--- 2. GROUPED BY CHARACTER (แยกตามตัวละครสำหรับพากย์) ---');
		for (const group of grouped.values()) {
			headerLines.push('');
			headerLines.push(`[${group.label}]${group.voiceDesc ? ` — Voice: ${group.voiceDesc}` : ''}`);
			for (const item of group.items) {
				const syncTag = item.isLipsync ? ' [LIP-SYNC]' : '';
				const toneTag = item.audioPrompt ? ` ${item.audioPrompt}` : '';
				headerLines.push(
					`  #${String(item.shotOrder).padStart(2, '0')} (${Math.round(item.duration)}s)${syncTag}${toneTag}: ${item.lineText}`
				);
			}
		}
	}

	return `${headerLines.join('\n')}\n`;
}

/**
 * Trigger a browser file download for text exports (.srt, .txt).
 * @param {string} filename
 * @param {string} content
 * @param {string} [mimeType]
 */
export function downloadTextFile(filename, content, mimeType = 'text/plain;charset=utf-8') {
	if (typeof window === 'undefined' || typeof document === 'undefined') return;
	const blob = new Blob([content], { type: mimeType });
	const url = URL.createObjectURL(blob);
	const anchor = document.createElement('a');
	anchor.href = url;
	anchor.download = filename;
	document.body.appendChild(anchor);
	anchor.click();
	anchor.remove();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
