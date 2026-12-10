import { describe, expect, it } from 'vitest';
import {
	cleanSpokenText,
	countThaiSyllables,
	estimateSpeechDuration,
	normalizeDurationSeconds
} from '#lib/utils/speechTimer.js';

describe('Thai Speech Timer', () => {
	it('cleans speaker labels and bracketed stage directions', () => {
		expect(cleanSpokenText('คิน: [กระซิบ] นี่มันอะไรกัน (หันมามอง)')).toBe('นี่มันอะไรกัน');
		expect(cleanSpokenText('')).toBe('');
	});

	it('counts Thai syllables accurately while ignoring tone marks and thanthakhat', () => {
		expect(countThaiSyllables('เดี๋ยวก่อน')).toBe(2);
		expect(countThaiSyllables('สวัสดีครับ')).toBe(4);
		expect(countThaiSyllables('โทรศัพท์')).toBe(3);
		expect(countThaiSyllables('คิน: เธอไม่รู้หรอก')).toBe(4);
	});

	it('returns whole-integer default silent duration for empty or stage-only dialogue', () => {
		expect(estimateSpeechDuration('')).toBe(3);
		expect(estimateSpeechDuration('[เสียงฝนตก]')).toBe(3);
		expect(Number.isInteger(estimateSpeechDuration(''))).toBe(true);
	});

	it('estimates whole-second Thai dialogue durations and clamps within bounds', () => {
		const shortLine = estimateSpeechDuration('ไป!');
		expect(Number.isInteger(shortLine)).toBe(true);
		expect(shortLine).toBeGreaterThanOrEqual(2);
		expect(shortLine).toBeLessThanOrEqual(3);

		const midLine = estimateSpeechDuration('คิน: นาฬิกาเรือนนี้... เธอขโมยมันไปจากห้องทำงานฉันใช่ไหม');
		expect(Number.isInteger(midLine)).toBe(true);
		expect(midLine).toBeGreaterThanOrEqual(3);
		expect(midLine).toBeLessThanOrEqual(8);

		const hugeLine = estimateSpeechDuration('พูด'.repeat(120));
		expect(hugeLine).toBe(15);
	});

	it('normalizes arbitrary numeric values to positive whole-integer seconds', () => {
		expect(normalizeDurationSeconds(2.4)).toBe(2);
		expect(normalizeDurationSeconds(2.5)).toBe(3);
		expect(normalizeDurationSeconds(0.3)).toBe(1);
		expect(normalizeDurationSeconds(0)).toBe(3);
		expect(normalizeDurationSeconds(-5, 5)).toBe(5);
		expect(normalizeDurationSeconds(Number.NaN, 4)).toBe(4);
	});
});
