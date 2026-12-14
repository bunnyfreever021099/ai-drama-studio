import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createDatabase, saveOAuthTokens } from '#lib/server/db.js';
import { callResponsesStructured, extractStructuredJson, rewriteSingleShot } from '#lib/server/openai.js';
import { resolveAssetDescriptions } from '#lib/server/prompts.js';

const TEST_SCHEMA = {
	type: 'json_schema',
	name: 'test_shots',
	strict: true,
	schema: {
		type: 'object',
		properties: { shots: { type: 'array', items: { type: 'object' } } },
		required: ['shots'],
		additionalProperties: false
	}
};

describe('OpenAI Responses API & Prompt Builder', () => {
	/** @type {import('better-sqlite3').Database} */
	let db;

	beforeEach(() => {
		db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'oauth_bearer_tok',
			refresh_token: 'ref_tok',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
	});

	afterEach(() => {
		db.close();
	});

	it('merges parent character visual_desc and voice_desc into selected outfit assets', () => {
		const parentChar = {
			id: 1,
			asset_type: 'character',
			parent_asset_id: null,
			tag_name: '@Kin',
			visual_desc: 'Thai male lead, late 20s, subtle eyebrow scar',
			voice_desc: 'Calm deep baritone'
		};
		const outfit = {
			id: 2,
			asset_type: 'outfit',
			parent_asset_id: 1,
			tag_name: '@Kin:Suit',
			visual_desc: 'Charcoal wool three-piece suit',
			voice_desc: null
		};
		const location = {
			id: 3,
			asset_type: 'location',
			parent_asset_id: null,
			tag_name: '@BG_WatchStore',
			visual_desc: 'Moody luxury watch shop at night',
			voice_desc: null
		};

		const { resolved, formattedBible } = resolveAssetDescriptions(
			[outfit, location],
			[parentChar, outfit, location]
		);

		expect(resolved[0].combined_visual_desc).toBe(
			'Thai male lead, late 20s, subtle eyebrow scar; wearing Charcoal wool three-piece suit'
		);
		expect(resolved[0].resolved_voice_desc).toBe('Calm deep baritone');
		expect(formattedBible).toContain('@Kin:Suit [outfit]');
		expect(formattedBible).toContain('Parent Character: @Kin');
	});

	it('extracts structured JSON from output_text or raw output messages and throws on refusal', () => {
		expect(extractStructuredJson({ output_text: '{"ok":true}' })).toEqual({ ok: true });
		expect(
			extractStructuredJson({
				output: [
					{
						type: 'message',
						content: [{ type: 'output_text', text: '{"shots":[]}' }]
					}
				]
			})
		).toEqual({ shots: [] });

		expect(() =>
			extractStructuredJson({
				output: [
					{
						type: 'message',
						content: [{ type: 'refusal', refusal: 'Unsafe content' }]
					}
				]
			})
		).toThrow(/Model refused request/);
	});

	it('calls POST https://api.openai.com/v1/responses with store=false and strict text.format', async () => {
		let capturedRequest = null;
		const mockFetch = async (url, init) => {
			capturedRequest = {
				url: String(url),
				method: init.method,
				headers: Object.fromEntries(new Headers(init.headers).entries()),
				body: JSON.parse(init.body)
			};

			return new Response(
				JSON.stringify({
					id: 'resp_test_1',
					object: 'response',
					model: 'gpt-4.1',
					status: 'completed',
					output: [
						{
							id: 'msg_1',
							type: 'message',
							status: 'completed',
							role: 'assistant',
							content: [
								{
									type: 'output_text',
									text: JSON.stringify({
										shots: [
											{
												shot_order: 1,
												shot_size: 'Close-Up',
												used_tags: ['@Kin:Suit'],
												is_extend: true, // Should be sanitized to false for shot 1
												is_lipsync: true,
												dialogue: 'คิน: หยุดเดี๋ยวนี้!',
												image_prompt: 'Close up of Kin',
												video_prompt: 'Tight push-in',
												audio_prompt: '[Stern]'
											},
											{
												shot_order: 2,
												shot_size: 'Close-Up',
												used_tags: ['@Kin:Suit'],
												is_extend: true,
												is_lipsync: false,
												dialogue: 'คิน: อย่าขยับ',
												image_prompt: 'Should be wiped because is_extend=true',
												video_prompt: 'Continue push-in',
												audio_prompt: '[Whisper]'
											}
										]
									}),
									annotations: []
								}
							]
						}
					]
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		};

		const direct = await callResponsesStructured({
			db,
			instructions: 'Test instructions',
			input: 'Test input',
			schema: TEST_SCHEMA,
			model: 'gpt-4.1',
			fetchFn: mockFetch
		});
		expect(direct.data.shots).toHaveLength(2);
		expect(capturedRequest.url).toBe('https://api.openai.com/v1/responses');
		expect(capturedRequest.method).toBe('POST');
		expect(capturedRequest.headers.authorization).toBe('Bearer oauth_bearer_tok');
		expect(capturedRequest.body.store).toBe(false);
		expect(capturedRequest.body.text.format).toEqual(TEST_SCHEMA);
		// The ChatGPT plan backend only accepts streamed calls with a message-list input.
		expect(capturedRequest.body.stream).toBe(true);
		expect(capturedRequest.body.input).toEqual([{ role: 'user', content: 'Test input' }]);

	});

	it('rewrites a single shot', async () => {
		const rewriteFetch = async () =>
			new Response(
				JSON.stringify({
					id: 'resp_rw',
					object: 'response',
					model: 'gpt-4.1',
					status: 'completed',
					output: [
						{
							id: 'msg_rw',
							type: 'message',
							status: 'completed',
							role: 'assistant',
							content: [
								{
									type: 'output_text',
									text: JSON.stringify({
										shot_size: 'Over-the-Shoulder',
										used_tags: ['@Kin:Suit'],
										is_extend: false,
										is_lipsync: false,
										dialogue: 'คิน: วางลงเดี๋ยวนี้',
										image_prompt: 'Over-the-shoulder silhouette framing',
										video_prompt: 'Slow dramatic focus pull',
										audio_prompt: '[Tense low voice]',
										rewrite_notes: 'Converted direct conflict to OTS shadow framing'
									}),
									annotations: []
								}
							]
						}
					]
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);

		const rw = await rewriteSingleShot({
			db,
			shot: { shot_order: 2, shot_size: 'Medium', used_tags: ['@Kin:Suit'], dialogue: 'คิน: วางลงเดี๋ยวนี้' },
			previousShot: { shot_order: 1, shot_size: 'Wide', used_tags: ['@BG_WatchStore'], video_prompt: 'Wide establish' },
			project: { title: 'T', global_style_prompt: 'Vertical 9:16' },
			episode: { episode_number: 1 },
			allProjectAssets: [],
			mode: 'safe_rewrite',
			fetchFn: rewriteFetch
		});
		expect(rw.shotPatch.shot_size).toBe('Over-the-Shoulder');
		expect(rw.rewrite_notes).toContain('OTS');
	});

	it('parses human-readable JSON stream milestones across series_foundation, stage_4_prompt_engineer, and ai_studio_plan', async () => {
		const { parseJsonStreamMilestones } = await import('#lib/server/streamProgress.js');

		const foundation = parseJsonStreamMilestones(
			'{"project_title":"เสียงหลังเครดิต","logline":"เรื่องย่อ","bible_markdown":"## 1. Series Bible\\n## 2. Character Bible","assets":[{"tag_name":"@Rin"},{"tag_name":"@Kin"}],"episodes":[{"episode_number":1,"raw_script":"ฉากที่ 1 ในสตูดิโอเสียง"},{"episode_number":2,"raw_script":""}],"continuity_markdown":"ok"',
			'series_foundation'
		);
		expect(foundation.substeps.map((s) => s.label)).toEqual([
			'ตั้งชื่อเรื่อง "เสียงหลังเครดิต"',
			'เขียน Story Bible (2. Character Bible)',
			'ออกแบบตัวละคร ฉาก และพร็อพ (2 รายการ)',
			'วางโครงเรื่องทุกตอน (2 ตอน)',
			'เขียนบทเต็ม EP 1',
			'สรุป Continuity Notes'
		]);
		expect(foundation.substeps.slice(0, -1).every((s) => s.status === 'done')).toBe(true);
		expect(foundation.substeps.at(-1)?.status).toBe('running');
		expect(foundation.activity).toBe('สรุป Continuity Notes');

		const stage4 = parseJsonStreamMilestones(
			'{"final_shots":[{"shot_order":1},{"shot_order":2},{"shot_order":3}],"chat_reply":"กำลังสรุป"',
			'stage_4_prompt_engineer'
		);
		expect(stage4.substeps.map((s) => s.label)).toEqual([
			'เขียน Prompt ภาพ/วิดีโอ/เสียง (3 ช็อต)',
			'ตรวจสอบและสรุปชุด Prompt'
		]);

		const studioPlan = parseJsonStreamMilestones(
			'{"action":"edit_shots","summary_plan":"เพิ่มความเข้มข้นให้ช็อต 2","shot_edits":[{"shot_order":2}],"assistant_reply":"จัดให้แล้ว',
			'ai_studio_plan'
		);
		expect(studioPlan.substeps.map((s) => s.label)).toEqual([
			'วางแผนปรับแก้ช็อต',
			'แผนงาน: เพิ่มความเข้มข้นให้ช็อต 2',
			'ปรับรายละเอียดช็อต (1 ช็อต)',
			'เรียบเรียงคำตอบให้ผู้ใช้'
		]);
	});

	it('streams reasoning summary & live substeps incrementally via ReadableStream SSE and falls back if reasoning is rejected', async () => {
		const sseChunks = [
			'event: response.created\ndata: {"type":"response.created"}\n\n',
			'event: response.output_item.added\ndata: {"type":"response.output_item.added","item":{"type":"reasoning"}}\n\n',
			'event: response.reasoning_summary_text.delta\ndata: {"type":"response.reasoning_summary_text.delta","delta":"วิเคราะห์ปมตัวละครหลัก "}\n\n',
			'event: response.reasoning_summary_text.done\ndata: {"type":"response.reasoning_summary_text.done","text":"วิเคราะห์ปมตัวละครหลัก และกำหนด 5 ตอน"}\n\n',
			'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"{\\"shots\\":[{\\"shot_order\\":1}]"}\n\n',
			'event: response.output_text.delta\ndata: {"type":"response.output_text.delta","delta":"}"}\n\n',
			'event: response.completed\ndata: {"type":"response.completed","response":{"model":"gpt-6.2-sol","output_text":"{\\"shots\\":[{\\"shot_order\\":1}]}"}}\n\n'
		];

		/** @type {any[]} */
		const streamEvents = [];
		/** @type {any[]} */
		const seenBodies = [];
		let attempt = 0;

		const mockFetch = async (_url, init) => {
			attempt += 1;
			seenBodies.push(JSON.parse(String(init?.body ?? '{}')));
			if (attempt === 1) {
				// Simulate a backend that rejects reasoning.summary on first attempt
				return new Response(
					JSON.stringify({ error: { message: 'Unsupported parameter: reasoning.summary' } }),
					{ status: 400, headers: { 'content-type': 'application/json' } }
				);
			}
			const enc = new TextEncoder();
			const stream = new ReadableStream({
				start(controller) {
					for (const chunk of sseChunks) {
						controller.enqueue(enc.encode(chunk));
					}
					controller.close();
				}
			});
			return new Response(stream, {
				status: 200,
				headers: { 'content-type': 'text/event-stream' }
			});
		};

		const res = await callResponsesStructured({
			db,
			instructions: 'test',
			input: 'go',
			schema: TEST_SCHEMA,
			model: 'gpt-6.2-sol',
			onStream: (evt) => streamEvents.push(evt),
			fetchFn: /** @type {any} */ (mockFetch)
		});

		expect(res.data).toEqual({ shots: [{ shot_order: 1 }] });
		expect(seenBodies).toHaveLength(2);
		expect(seenBodies[0].reasoning).toEqual({ summary: 'auto' });
		expect(seenBodies[1].reasoning).toBeUndefined();

		const thinkingEvt = streamEvents.find((e) => e.phase === 'thinking' && e.thinking);
		expect(thinkingEvt?.thinking).toContain('วิเคราะห์ปมตัวละครหลัก');
		const writingEvt = streamEvents.findLast((e) => e.phase === 'writing');
		expect(writingEvt?.chars).toBeGreaterThan(0);
		expect(writingEvt?.substeps?.length).toBeGreaterThan(0);
		expect(writingEvt?.activity).toBeTruthy();
	});
});
