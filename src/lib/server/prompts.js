export const SHOT_REWRITE_SCHEMA = {
	type: 'json_schema',
	name: 'shot_rewrite_result',
	strict: true,
	schema: {
		type: 'object',
		properties: {
			shot_size: { type: 'string' },
			used_tags: {
				type: 'array',
				items: { type: 'string' }
			},
			is_extend: { type: 'boolean' },
			is_lipsync: { type: 'boolean' },
			dialogue: { type: 'string' },
			image_prompt: { type: 'string' },
			video_prompt: { type: 'string' },
			audio_prompt: { type: 'string' },
			rewrite_notes: { type: 'string' }
		},
		required: [
			'shot_size',
			'used_tags',
			'is_extend',
			'is_lipsync',
			'dialogue',
			'image_prompt',
			'video_prompt',
			'audio_prompt',
			'rewrite_notes'
		],
		additionalProperties: false
	}
};

/**
 * Resolve selected assets and automatically merge parent character identity + voice
 * into any child outfit asset so downstream prompts never lose facial consistency.
 * @param {Array<any>} selectedAssets
 * @param {Array<any>} allProjectAssets
 */
export function resolveAssetDescriptions(selectedAssets, allProjectAssets = []) {
	const sourceList = selectedAssets?.length ? selectedAssets : allProjectAssets;
	const byId = new Map(allProjectAssets.map((a) => [a.id, a]));

	const resolved = sourceList.map((asset) => {
		if (asset.asset_type === 'outfit' && asset.parent_asset_id) {
			const parent = byId.get(asset.parent_asset_id);
			if (parent) {
				return {
					...asset,
					parent_tag_name: parent.tag_name,
					combined_visual_desc: `${parent.visual_desc}; wearing ${asset.visual_desc}`,
					resolved_voice_desc: parent.voice_desc ?? asset.voice_desc ?? null
				};
			}
		}
		return {
			...asset,
			combined_visual_desc: asset.visual_desc,
			resolved_voice_desc: asset.voice_desc ?? null
		};
	});

	const formattedBible =
		resolved.length === 0
			? '(No locked assets provided — invent consistent concise character/location descriptors)'
			: resolved
					.map((item) => {
						const parts = [
							`- ${item.tag_name} [${item.asset_type}]`,
							`Visual: ${item.combined_visual_desc}`
						];
						if (item.parent_tag_name) {
							parts.push(`Parent Character: ${item.parent_tag_name}`);
						}
						if (item.resolved_voice_desc) {
							parts.push(`Voice Profile: ${item.resolved_voice_desc}`);
						}
						return parts.join(' | ');
					})
					.join('\n');

	return { resolved, formattedBible };
}

/**
 * Build system instructions + user input for rewriting a single shot (Veo Safe-Rewrite or Custom Edit).
 * @param {{
 *   shot: any,
 *   previousShot: any | null,
 *   project: any,
 *   episode: any,
 *   allProjectAssets: Array<any>,
 *   mode: 'safe_rewrite' | 'custom_edit',
 *   userInstruction?: string
 * }} ctx
 */
export function buildShotRewritePrompts({
	shot,
	previousShot,
	project,
	episode,
	allProjectAssets,
	mode,
	userInstruction
}) {
	const { formattedBible } = resolveAssetDescriptions(allProjectAssets, allProjectAssets);
	const effectiveLighting = episode.scene_lighting_override
		? `${project.global_style_prompt}, lighting override: ${episode.scene_lighting_override}`
		: project.global_style_prompt;

	const modeDirective =
		mode === 'safe_rewrite'
			? `MODE: VEO SAFE-REWRITE
The current shot triggered or risks triggering a video generation safety/moderation block (e.g. violence, physical impact, threat, weapon proximity, or sensitive body framing).
Rewrite image_prompt and video_prompt using indirect cinematic language while keeping the EXACT story beat, emotional tension, Thai dialogue, and character continuity intact:
- Replace physical confrontation/impact with Over-the-Shoulder framing, silhouette/shadow on wall, reflection in glass/mirror, tight hand clench, dropped object cutaway, or intense reaction close-up.
- Remove any graphic, violent, threatening, or policy-sensitive vocabulary while keeping dramatic power.`
			: `MODE: CUSTOM SHOT EDIT
Apply the director's explicit edit instruction below while preserving visual continuity with the previous shot, locked Asset Bible tags, and 9:16 vertical drama style.
DIRECTOR INSTRUCTION: ${userInstruction || 'Refine framing and prompt clarity.'}`;

	const instructions = `You are a senior AI Vertical Drama Prompt Doctor fixing a single storyboard shot for Google Flow (Omni 1.2 & Veo).
${modeDirective}
Rules:
- Maintain is_extend continuity: if is_extend is true, keep image_prompt as "".
- Keep used_tags accurate to the Asset Bible @Tags shown in the shot.
- Provide a concise explanation in Thai or English in rewrite_notes summarizing what changed.`;

	const previousSummary = previousShot
		? `PREVIOUS SHOT (#${previousShot.shot_order}):
- Shot Size: ${previousShot.shot_size}
- Tags: ${(previousShot.used_tags || []).join(', ')}
- Dialogue: ${previousShot.dialogue || '(Silent)'}
- Video Prompt: ${previousShot.video_prompt}`
		: 'PREVIOUS SHOT: None (this is the opening shot).';

	const input = `PROJECT STYLE & LIGHTING: ${effectiveLighting}
ASSET BIBLE:
${formattedBible}

${previousSummary}

TARGET SHOT TO REWRITE (#${shot.shot_order}):
- Shot Size: ${shot.shot_size}
- Tags: ${(shot.used_tags || []).join(', ')}
- is_extend: ${Boolean(shot.is_extend)}
- is_lipsync: ${Boolean(shot.is_lipsync)}
- Dialogue: ${shot.dialogue || ''}
- Image Prompt: ${shot.image_prompt || ''}
- Video Prompt: ${shot.video_prompt || ''}
- Audio Prompt: ${shot.audio_prompt || ''}`;

	return { instructions, input };
}

