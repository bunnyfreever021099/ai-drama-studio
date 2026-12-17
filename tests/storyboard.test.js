import { describe, expect, it } from 'vitest';
import {
	buildStoryboardPrompts,
	gridLayoutForCount,
	groupShotsIntoStoryboards
} from '#lib/utils/storyboard.js';

describe('Storyboard Grid & Gemini Omni 1.2 Flash Reference-to-Video helpers', () => {
	it('picks compact grid dimensions matching cut counts', () => {
		expect(gridLayoutForCount(2).label).toBe('2×1');
		expect(gridLayoutForCount(4).label).toBe('2×2');
		expect(gridLayoutForCount(6).label).toBe('3×2');
		expect(gridLayoutForCount(9).label).toBe('3×3');
		expect(gridLayoutForCount(12).label).toBe('3×4');
	});

	it('groups shots naturally by scene (@BG_*) and up to 15s max duration', () => {
		const shots = [
			{ shot_order: 1, estimated_duration: 4, used_tags: ['@Kin', '@BG_Cafe'] },
			{ shot_order: 2, estimated_duration: 5, used_tags: ['@Ploy', '@BG_Cafe'] },
			{ shot_order: 3, estimated_duration: 4, used_tags: ['@Kin', '@BG_Cafe'] }, // total 13s <= 15s
			{ shot_order: 4, estimated_duration: 4, used_tags: ['@Kin', '@BG_Cafe'] }, // would be 17s -> new group
			{ shot_order: 5, estimated_duration: 3, used_tags: ['@Ploy', '@BG_Street'] } // location changed -> new group
		];

		const groups = groupShotsIntoStoryboards(shots);
		expect(groups).toHaveLength(3);
		expect(groups[0].map((s) => s.shot_order)).toEqual([1, 2, 3]);
		expect(groups[1].map((s) => s.shot_order)).toEqual([4]);
		expect(groups[2].map((s) => s.shot_order)).toEqual([5]);
	});

	it('builds concise Storyboard Image Prompt and Gemini Omni 1.2 Flash Reference-to-Video Prompt', () => {
		const project = {
			aspect_ratio: '9:16',
			global_style_prompt: '35mm cinematic drama, warm moody lighting'
		};
		const group = [
			{
				shot_order: 1,
				shot_size: 'Medium Shot',
				estimated_duration: 4,
				used_tags: ['@Kin', '@BG_Cafe'],
				image_prompt: 'Kin enters the quiet cafe looking around.',
				video_prompt: 'Kin pushes the glass door open and scans the room.'
			},
			{
				shot_order: 2,
				shot_size: 'Close-Up',
				estimated_duration: 5,
				used_tags: ['@Ploy', '@BG_Cafe'],
				image_prompt: 'Ploy turns sharply from the counter.',
				video_prompt: 'Ploy freezes and locks eyes with Kin.'
			}
		];

		const out = buildStoryboardPrompts(group, project);
		expect(out.totalSec).toBe(9);
		expect(out.grid.label).toBe('2×1');
		expect(out.tags).toEqual(['@Kin', '@BG_Cafe', '@Ploy']);
		expect(out.imagePrompt).toContain('2x1 storyboard grid (9:16 panels');
		expect(out.imagePrompt).toContain('CUT 01 (00:00): [Medium Shot]');
		expect(out.imagePrompt).toContain('CUT 02 (00:04): [Close-Up]');
		expect(out.videoPrompt).toContain('Model: Gemini Omni 1.2 Flash | Mode: Reference-to-Video (9s).');
		expect(out.videoPrompt).toContain('00:00-00:04 (CUT 01):');
		expect(out.videoPrompt).toContain('00:04-00:09 (CUT 02):');
	});
});
