import { describe, expect, it } from 'vitest';
import { formatSrtTimestamp, generateSrt, generateVoiceScript } from '#lib/utils/exporters.js';

describe('SRT & Voice Script Exporters', () => {
	const assets = [
		{
			id: 1,
			asset_type: 'character',
			parent_asset_id: null,
			tag_name: '@Kin',
			visual_desc: 'Male lead',
			voice_desc: 'Deep cold baritone'
		},
		{
			id: 2,
			asset_type: 'outfit',
			parent_asset_id: 1,
			tag_name: '@Kin:Suit',
			visual_desc: 'Black suit',
			voice_desc: null
		},
		{
			id: 3,
			asset_type: 'character',
			parent_asset_id: null,
			tag_name: '@Ploy',
			visual_desc: 'Female lead',
			voice_desc: 'Emotional clear alto'
		}
	];

	const shots = [
		{
			shot_order: 2,
			used_tags: ['@Kin:Suit'],
			dialogue: 'คิน: หยุดเดี๋ยวนี้นะ',
			estimated_duration: 2.5,
			audio_prompt: '[Stern, commanding]',
			is_lipsync: true
		},
		{
			shot_order: 1,
			used_tags: ['@Kin:Suit'],
			dialogue: '',
			estimated_duration: 2.0,
			audio_prompt: '[SFX] Door slam',
			is_lipsync: false
		},
		{
			shot_order: 3,
			used_tags: ['@Ploy'],
			dialogue: 'พลอย: ฉันไม่ได้ทำ!',
			estimated_duration: 3.0,
			audio_prompt: '[Trembling]',
			is_lipsync: true
		}
	];

	it('formats SRT timestamps properly', () => {
		expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
		expect(formatSrtTimestamp(2.5)).toBe('00:00:02,500');
		expect(formatSrtTimestamp(3661.25)).toBe('01:01:01,250');
	});

	it('generates SRT cues in whole seconds aligned to shot_order while advancing across silent shots', () => {
		const srt = generateSrt(shots);
		expect(srt).toContain('1\n00:00:02,000 --> 00:00:05,000\nหยุดเดี๋ยวนี้นะ');
		expect(srt).toContain('2\n00:00:05,000 --> 00:00:08,000\nฉันไม่ได้ทำ!');
	});

	it('generates Voiceover Script in whole-second runtime with MM:SS timestamps and voice fallback', () => {
		const script = generateVoiceScript(shots, assets, { episodeNumber: 1, episodeTitle: 'Opening' });
		expect(script).toContain('EP 1: Opening');
		expect(script).toContain('Total Estimated Runtime: 8s');
		expect(script).toContain('[00:00 - 00:02]');
		expect(script).toContain('(3s)');
		expect(script).toContain('[LIP-SYNC]');
		expect(script).toContain('Voice: Deep cold baritone');
		expect(script).toContain('Voice: Emotional clear alto');
		expect(script).toContain('หยุดเดี๋ยวนี้นะ');
		expect(script).toContain('ฉันไม่ได้ทำ!');
	});
});
