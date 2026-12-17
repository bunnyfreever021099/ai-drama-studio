import { beforeEach, describe, expect, it } from 'vitest';
import {
	createDatabase,
	createEpisode,
	createProject,
	createShot,
	listProjectMessages,
	listShotsByEpisode,
	saveOAuthTokens
} from '#lib/server/db.js';
import { pickFocusEpisode, runStudioTurn } from '#lib/server/studio.js';

/** @param {any} payload */
function fakeFetch(payload) {
	return async () =>
		new Response(
			JSON.stringify({
				model: 'gpt-6.2-sol',
				status: 'completed',
				output: [
					{
						type: 'message',
						role: 'assistant',
						content: [{ type: 'output_text', text: JSON.stringify(payload) }]
					}
				]
			}),
			{ status: 200, headers: { 'content-type': 'application/json' } }
		);
}

const basePlan = {
	action: 'chat_only',
	assistant_reply: '',
	summary_plan: '',
	asset_updates: [],
	script_update: { has_update: false, title: '', raw_script: '', scene_lighting_override: '' },
	shot_edits: [],
	remove_shot_orders: [],
	next_episode_idea: '',
	auto_produce_next_episode: false,
	target_episode_number: 0,
	suggestions: []
};

describe('chat-first Studio', () => {
	/** @type {any} */
	let db;
	beforeEach(() => {
		db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'tok',
			refresh_token: 'r',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
	});

	it('focuses the first episode still waiting for shots', () => {
		expect(
			pickFocusEpisode([
				{ episode_number: 1, shot_count: 5 },
				{ episode_number: 2, shot_count: 0 }
			]).episode_number
		).toBe(2);
		expect(pickFocusEpisode([{ episode_number: 1, shot_count: 3 }]).episode_number).toBe(1);
		expect(pickFocusEpisode([])).toBeNull();
	});

	it('edits a shot in the episode the user names and stores the chat with suggestions', async () => {
		const project = createProject(db, { title: 'เรื่องทดสอบ' });
		createEpisode(db, { project_id: project.id, episode_number: 1 });
		const ep2 = createEpisode(db, { project_id: project.id, episode_number: 2 });
		createShot(db, { episode_id: ep2.id, shot_order: 1, shot_size: 'Close-up', video_prompt: 'old' });

		const res = await runStudioTurn({
			db,
			projectId: project.id,
			message: 'EP 2 ช็อตแรกให้โกรธกว่านี้',
			fetchFn: fakeFetch({
				...basePlan,
				action: 'edit_shots',
				assistant_reply: 'ปรับให้แล้วครับ',
				target_episode_number: 2,
				suggestions: ['ทำ EP 3 ต่อเลย'],
				shot_edits: [
					{
						shot_order: 1,
						shot_size: 'Extreme Close-up',
						used_tags: [],
						is_extend: false,
						is_lipsync: false,
						estimated_duration: 3,
						dialogue: '',
						image_prompt: 'angry face',
						video_prompt: 'jaw clenches',
						audio_prompt: ''
					}
				]
			})
		});

		expect(listShotsByEpisode(db, ep2.id)[0].video_prompt).toBe('jaw clenches');
		const msgs = listProjectMessages(db, project.id);
		expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
		expect(res.message.meta.suggestions).toEqual(['ทำ EP 3 ต่อเลย']);
	});

	it('chat-only turns change nothing', async () => {
		const project = createProject(db, { title: 'x' });
		const ep = createEpisode(db, { project_id: project.id });
		await runStudioTurn({
			db,
			projectId: project.id,
			message: 'ควรใช้โทนแสงไหนดี',
			fetchFn: fakeFetch({ ...basePlan, assistant_reply: 'แนะนำโทนอุ่น' })
		});
		expect(listShotsByEpisode(db, ep.id)).toHaveLength(0);
		expect(listProjectMessages(db, project.id)[1].content).toBe('แนะนำโทนอุ่น');
	});
});

describe('background Studio jobs', () => {
	it('keeps running without any request attached and records progress', async () => {
		const { startStudioJob, getJob, isRunning } = await import('#lib/server/jobs.js');
		let release = () => {};
		const gate = new Promise((r) => (release = () => r(undefined)));
		const { done } = startStudioJob({
			db: null,
			projectId: 9001,
			message: 'idea',
			newSeries: true,
			run: /** @type {any} */ (
				async ({ onProgress }) => {
					onProgress({ type: 'stage_start', stage: 2, episodeNumber: 1 });
					onProgress({ type: 'step_done', label: 'EP 1 done' });
					await gate;
				}
			)
		});
		expect(isRunning(9001)).toBe(true);
		expect(getJob(9001).statusText).toContain('EP 1');
		expect(() => startStudioJob({ db: null, projectId: 9001, message: 'again' })).toThrow();
		release();
		await done;
		expect(getJob(9001).status).toBe('done');
		expect(getJob(9001).steps).toEqual(['EP 1 done']);
	});

	it('marks a failed job with its error', async () => {
		const { startStudioJob, getJob } = await import('#lib/server/jobs.js');
		const { done } = startStudioJob({
			db: null,
			projectId: 9002,
			message: 'x',
			run: /** @type {any} */ (async () => {
				throw new Error('boom');
			})
		});
		await done;
		expect(getJob(9002)).toMatchObject({ status: 'error', error: 'boom' });
	});
});

describe('chat images and AI step timeline', () => {
	it('sends attached pictures to the model as images next to the text', async () => {
		const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
		const { callResponsesStructured } = await import('#lib/server/openai.js');
		const { DEFAULT_UPLOADS_DIR } = await import('#lib/server/uploads.js');
		const db = createDatabase(':memory:');
		saveOAuthTokens(db, { access_token: 't', refresh_token: 'r', expires_at: Math.floor(Date.now() / 1000) + 3600, has_plan_scope: 1 });
		mkdirSync(DEFAULT_UPLOADS_DIR, { recursive: true });
		const name = `test-chat-image-${Date.now()}.png`;
		writeFileSync(`${DEFAULT_UPLOADS_DIR}/${name}`, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
		/** @type {any} */
		let sent = null;
		try {
			await callResponsesStructured({
				db,
				instructions: 'x',
				input: 'ดูรูปนี้',
				schema: { type: 'json_schema', name: 't', strict: true, schema: { type: 'object', properties: {}, additionalProperties: false } },
				images: [`/uploads/${name}`, '/uploads/../../etc/passwd'],
				fetchFn: async (_url, init) => {
					sent = JSON.parse(/** @type {string} */ (init?.body));
					return new Response(JSON.stringify({ output_text: '{}' }), { headers: { 'content-type': 'application/json' } });
				}
			});
		} finally {
			rmSync(`${DEFAULT_UPLOADS_DIR}/${name}`, { force: true });
		}
		const parts = sent.input[0].content;
		expect(parts[0]).toEqual({ type: 'input_text', text: 'ดูรูปนี้' });
		expect(parts).toHaveLength(2); // the path-traversal entry is dropped
		expect(parts[1].type).toBe('input_image');
		expect(parts[1].image_url).toMatch(/^data:image\/png;base64,/);
	});

	it('passes only app-uploaded pictures into the chat turn, and re-sends them on retry', async () => {
		const { startChatTurn } = await import('#lib/server/jobs.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'รูป' });
		createEpisode(db, { project_id: project.id });
		/** @type {any[]} */
		const runs = [];
		const run = /** @type {any} */ (async (/** @type {any} */ args) => {
			runs.push(args);
			const { appendProjectMessage } = await import('#lib/server/db.js');
			appendProjectMessage(db, { project_id: args.projectId, role: 'user', content: args.message, meta: { images: args.images } });
		});
		const first = startChatTurn({
			db,
			projectId: project.id,
			message: '',
			images: ['/uploads/a.png', 'https://evil/x.png', '/uploads/b.jpg'],
			run
		});
		await first.done;
		expect(runs[0].images).toEqual(['/uploads/a.png', '/uploads/b.jpg']);
		expect(runs[0].message).toBeTruthy(); // a picture alone still makes a message

		const again = startChatTurn({ db, projectId: project.id, retry: true, run });
		await again.done;
		expect(runs[1].images).toEqual(['/uploads/a.png', '/uploads/b.jpg']);
		expect(runs[1].appendUser).toBe(false);
	});

	it('records thinking and tool steps, and keeps them with the reply', async () => {
		const { startStudioJob, getJob } = await import('#lib/server/jobs.js');
		const { appendProjectMessage } = await import('#lib/server/db.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'ไทม์ไลน์' });
		const { done } = startStudioJob({
			db,
			projectId: project.id,
			message: 'ทำต่อ',
			run: /** @type {any} */ (
				async ({ onProgress }) => {
					onProgress({ type: 'plan', summary: 'จะแตกช็อต EP 2' });
					onProgress({ type: 'stage_start', stage: 2, episodeNumber: 2 });
					onProgress({ type: 'stage_done', stage: 2, summary: 'วาง 10 จังหวะการแสดง' });
					onProgress({ type: 'stage_start', stage: 3, episodeNumber: 2 });
					onProgress({ type: 'stage_done', stage: 3, summary: '' });
					onProgress({ type: 'step_done', label: 'แตกช็อต EP 2 ครบ 12 ช็อต' });
					const message = appendProjectMessage(db, { project_id: project.id, role: 'assistant', content: 'เสร็จแล้ว', meta: { steps: [] } });
					return { message };
				}
			)
		});
		await done;
		const timeline = getJob(project.id).timeline;
		expect(timeline.map((/** @type {any} */ e) => [e.kind, e.label, e.status])).toEqual([
			['think', 'คิดและวางแผน', 'done'],
			['tool', 'EP 2 · กำกับการแสดง', 'done'],
			['tool', 'EP 2 · วางมุมกล้อง', 'done'],
			['tool', 'แตกช็อต EP 2 ครบ 12 ช็อต', 'done']
		]);
		expect(timeline[0].detail).toBe('จะแตกช็อต EP 2');
		expect(timeline[1].detail).toBe('วาง 10 จังหวะการแสดง');
		const saved = listProjectMessages(db, project.id).at(-1);
		expect(saved.meta.timeline).toHaveLength(4);
		expect(saved.meta.steps).toEqual([]);
		expect(saved.meta.duration_ms).toBeGreaterThanOrEqual(0);
	});

	it('sends PDF as input_file, text/markdown as inline text, and images as input_image to Responses API', async () => {
		const { mkdirSync, writeFileSync, rmSync } = await import('node:fs');
		const { callResponsesStructured } = await import('#lib/server/openai.js');
		const { DEFAULT_UPLOADS_DIR } = await import('#lib/server/uploads.js');
		const db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 't',
			refresh_token: 'r',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
		mkdirSync(DEFAULT_UPLOADS_DIR, { recursive: true });
		const stamp = Date.now();
		const pdfName = `test-brief-${stamp}.pdf`;
		const mdName = `test-script-${stamp}.md`;
		const pngName = `test-ref-${stamp}.png`;
		writeFileSync(`${DEFAULT_UPLOADS_DIR}/${pdfName}`, Buffer.from('%PDF-1.4\n'));
		writeFileSync(`${DEFAULT_UPLOADS_DIR}/${mdName}`, '\uFEFF# EP01\nพลอย: สวัสดี', 'utf8');
		writeFileSync(`${DEFAULT_UPLOADS_DIR}/${pngName}`, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

		/** @type {any} */
		let sent = null;
		try {
			await callResponsesStructured({
				db,
				instructions: 'x',
				input: 'ช่วยวางเรื่องจากไฟล์แนบนี้',
				schema: {
					type: 'json_schema',
					name: 't',
					strict: true,
					schema: { type: 'object', properties: {}, additionalProperties: false }
				},
				attachments: [
					{ src: `/uploads/${pdfName}`, name: 'Story Bible.pdf' },
					{ src: `/uploads/${mdName}`, name: 'script-ep1.md' },
					{ src: `/uploads/${pngName}`, name: 'lead.png' },
					{ src: '/uploads/../../etc/passwd', name: 'passwd' }
				],
				fetchFn: async (_url, init) => {
					sent = JSON.parse(/** @type {string} */ (init?.body));
					return new Response(JSON.stringify({ output_text: '{}' }), {
						headers: { 'content-type': 'application/json' }
					});
				}
			});
		} finally {
			rmSync(`${DEFAULT_UPLOADS_DIR}/${pdfName}`, { force: true });
			rmSync(`${DEFAULT_UPLOADS_DIR}/${mdName}`, { force: true });
			rmSync(`${DEFAULT_UPLOADS_DIR}/${pngName}`, { force: true });
		}

		const parts = sent.input[0].content;
		expect(parts).toHaveLength(4);
		expect(parts[0]).toEqual({ type: 'input_text', text: 'ช่วยวางเรื่องจากไฟล์แนบนี้' });
		expect(parts[1]).toMatchObject({
			type: 'input_file',
			filename: 'Story Bible.pdf'
		});
		expect(parts[1].file_data).toMatch(/^data:application\/pdf;base64,/);
		expect(parts[2]).toEqual({
			type: 'input_text',
			text: '[ไฟล์แนบ: script-ep1.md]\n# EP01\nพลอย: สวัสดี'
		});
		expect(parts[3].type).toBe('input_image');
		expect(parts[3].image_url).toMatch(/^data:image\/png;base64,/);
	});

	it('passes mixed uploaded attachments into the chat turn, creates a document prompt when empty, and re-sends them on retry', async () => {
		const { startChatTurn } = await import('#lib/server/jobs.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'ไฟล์แนบ' });
		createEpisode(db, { project_id: project.id });
		/** @type {any[]} */
		const runs = [];
		const run = /** @type {any} */ (
			async (/** @type {any} */ args) => {
				runs.push(args);
				const { appendProjectMessage } = await import('#lib/server/db.js');
				appendProjectMessage(db, {
					project_id: args.projectId,
					role: 'user',
					content: args.message,
					meta: { attachments: args.attachments, images: args.images }
				});
			}
		);

		const first = startChatTurn({
			db,
			projectId: project.id,
			message: '',
			attachments: [
				{ src: '/uploads/1-story.pdf', name: 'Story.pdf' },
				{ src: '/uploads/2-notes.txt', name: 'Notes.txt' },
				{ src: '/uploads/3-cast.png', name: 'Cast.png' },
				{ src: 'https://evil.example/a.pdf', name: 'evil.pdf' },
				{ src: '/uploads/4-evil.html', name: 'evil.html' }
			],
			run
		});
		await first.done;

		expect(runs[0].message).toContain('อ่านไฟล์ที่แนบมา');
		expect(runs[0].images).toEqual(['/uploads/3-cast.png']);
		expect(runs[0].attachments).toEqual([
			{
				src: '/uploads/1-story.pdf',
				name: 'Story.pdf',
				mimeType: 'application/pdf',
				kind: 'file'
			},
			{
				src: '/uploads/2-notes.txt',
				name: 'Notes.txt',
				mimeType: 'text/plain',
				kind: 'file'
			},
			{
				src: '/uploads/3-cast.png',
				name: 'Cast.png',
				mimeType: 'image/png',
				kind: 'image'
			}
		]);

		const again = startChatTurn({ db, projectId: project.id, retry: true, run });
		await again.done;
		expect(runs[1].attachments).toEqual(runs[0].attachments);
		expect(runs[1].images).toEqual(['/uploads/3-cast.png']);
		expect(runs[1].appendUser).toBe(false);
	});
});

describe('Stop / Cancel AI jobs and AbortSignal propagation', () => {
	it('cancelJob aborts in-flight run, marks timeline & status cancelled cleanly, and is race-safe against follow-up jobs', async () => {
		const { cancelJob, getJob, isRunning, startStudioJob } = await import('#lib/server/jobs.js');
		const { JobCancelledError } = await import('#lib/server/openai.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'ยกเลิกงาน' });

		/** @type {AbortSignal | undefined} */
		let capturedSignal;
		/** @type {(err: any) => void} */
		let rejectFirst = () => {};
		const first = startStudioJob({
			db,
			projectId: project.id,
			message: 'เขียนเรื่อง',
			run: /** @type {any} */ (
				({ signal }) => {
					capturedSignal = signal;
					return new Promise((_resolve, reject) => {
						rejectFirst = reject;
					});
				}
			)
		});

		expect(isRunning(project.id)).toBe(true);
		expect(capturedSignal?.aborted).toBe(false);

		const res = cancelJob(project.id);
		expect(res.cancelled).toBe(true);
		expect(capturedSignal?.aborted).toBe(true);
		expect(isRunning(project.id)).toBe(false);

		const afterCancel = getJob(project.id);
		expect(afterCancel).toMatchObject({
			status: 'cancelled',
			code: 'CANCELLED',
			error: null
		});
		expect(afterCancel?.timeline.at(-1)?.status).toBe('cancelled');

		// Start a second job before the first promise settles; settling the first must not overwrite the second.
		/** @type {() => void} */
		let resolveSecond = () => {};
		const second = startStudioJob({
			db,
			projectId: project.id,
			message: 'ทำต่อใหม่',
			run: /** @type {any} */ (
				() =>
					new Promise((resolve) => {
						resolveSecond = () => resolve({ message: null });
					})
			)
		});

		rejectFirst(new JobCancelledError());
		await first.done;
		expect(getJob(project.id)?.status).toBe('running');

		resolveSecond();
		await second.done;
		expect(getJob(project.id)?.status).toBe('done');
	});

	it('cancelJob prevents a cancelled single job from ever becoming error status on rejection', async () => {
		const { cancelJob, getJob, startStudioJob } = await import('#lib/server/jobs.js');
		const { JobCancelledError } = await import('#lib/server/openai.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'หยุดเดี่ยว' });

		const { done } = startStudioJob({
			db,
			projectId: project.id,
			message: 'ลองหยุด',
			run: /** @type {any} */ (
				({ signal }) =>
					new Promise((_resolve, reject) => {
						signal.addEventListener('abort', () => reject(new JobCancelledError()));
					})
			)
		});

		cancelJob(project.id);
		await done;
		expect(getJob(project.id)).toMatchObject({
			status: 'cancelled',
			code: 'CANCELLED',
			error: null
		});
	});

	it('callResponsesStructured throws JobCancelledError on AbortSignal and stops multi-episode production immediately', async () => {
		const { callResponsesStructured, JobCancelledError } = await import('#lib/server/openai.js');
		const { runStudioTurn } = await import('#lib/server/studio.js');
		const db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'tok',
			refresh_token: 'ref',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});

		// Pre-aborted signal makes zero network calls
		const preController = new AbortController();
		preController.abort();
		let fetchCalls = 0;
		await expect(
			callResponsesStructured({
				db,
				instructions: 'sys',
				input: 'user',
				schema: { type: 'json_schema', name: 't', strict: true, schema: { type: 'object', properties: {}, additionalProperties: false } },
				signal: preController.signal,
				fetchFn: async () => {
					fetchCalls += 1;
					return new Response('{}');
				}
			})
		).rejects.toThrow(JobCancelledError);
		expect(fetchCalls).toBe(0);

		// Abort mid-turn while producing missing episodes: stops after EP 1 without calling Stage calls for EP 2
		const project = createProject(db, { title: 'สองตอน' });
		createEpisode(db, { project_id: project.id, episode_number: 1, title: 'ตอน 1', raw_script: 'คิน: หนึ่ง' });
		createEpisode(db, { project_id: project.id, episode_number: 2, title: 'ตอน 2', raw_script: 'คิน: สอง' });

		const midController = new AbortController();
		/** @type {string[]} */
		const events = [];
		let networkCount = 0;

		const studioFetch = async () => {
			networkCount += 1;
			if (networkCount === 1) {
				// Planner chooses produce_all_episodes
				return new Response(
					JSON.stringify({
						model: 'gpt-6.2-sol',
						output_text: JSON.stringify({
							action: 'produce_all_episodes',
							summary_plan: 'ผลิตทุกตอน',
							assistant_reply: 'เริ่มผลิต',
							target_episode_number: 1,
							suggestions: [],
							asset_updates: [],
							script_update: { has_update: false, title: '', scene_lighting_override: '', raw_script: '' },
							remove_shot_orders: [],
							shot_edits: [],
							next_episode_idea: '',
							auto_produce_next_episode: false
						})
					}),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
			// Simulate user pressing Stop during EP 1 Stage 2
			midController.abort();
			const abortErr = new Error('The operation was aborted');
			abortErr.name = 'AbortError';
			throw abortErr;
		};

		await expect(
			runStudioTurn({
				db,
				projectId: project.id,
				message: 'ทำต่อให้ครบทุกตอน',
				signal: midController.signal,
				fetchFn: /** @type {any} */ (studioFetch),
				onProgress: (evt) => {
					if (evt.type === 'episode_start') events.push(`ep:${evt.episodeNumber}`);
				}
			})
		).rejects.toThrow(JobCancelledError);

		expect(events).toEqual(['ep:1']);
		expect(networkCount).toBe(2);
	});

	it('startStudioJob tracks live stream thinking, substeps, activity, chars, and marks substeps done on completion', async () => {
		const { getJob, startStudioJob } = await import('#lib/server/jobs.js');
		const { appendProjectMessage } = await import('#lib/server/db.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'สตรีมสด' });

		const { done } = startStudioJob({
			db,
			projectId: project.id,
			message: 'สร้างเรื่อง',
			newSeries: true,
			run: /** @type {any} */ (
				async ({ onProgress }) => {
					onProgress({ type: 'stream', phase: 'thinking', thinking: 'กำลังวางโครงปมหลัก', at: 1000 });
					const midThinking = getJob(project.id);
					expect(midThinking?.phase).toBe('thinking');
					expect(midThinking?.thinking).toBe('กำลังวางโครงปมหลัก');
					expect(midThinking?.timeline.at(-1)?.thinking).toBe('กำลังวางโครงปมหลัก');

					onProgress({
						type: 'stream',
						phase: 'writing',
						activity: 'ออกแบบตัวละคร ฉาก และพร็อพ (3 รายการ)',
						substeps: [
							{ id: 'title', label: 'ตั้งชื่อเรื่อง "สตรีมสด"', status: 'done' },
							{ id: 'assets', label: 'ออกแบบตัวละคร ฉาก และพร็อพ (3 รายการ)', status: 'running' }
						],
						chars: 1240,
						at: 2000
					});
					const midWriting = getJob(project.id);
					expect(midWriting?.phase).toBe('writing');
					expect(midWriting?.activity).toBe('ออกแบบตัวละคร ฉาก และพร็อพ (3 รายการ)');
					expect(midWriting?.statusText).toBe('ออกแบบตัวละคร ฉาก และพร็อพ (3 รายการ)');
					expect(midWriting?.chars).toBe(1240);
					expect(midWriting?.lastChunkAt).toBe(2000);
					expect(midWriting?.timeline.at(-1)?.substeps).toHaveLength(2);

					const message = appendProjectMessage(db, {
						project_id: project.id,
						role: 'assistant',
						content: 'เรียบร้อย',
						meta: { steps: [] }
					});
					return { message };
				}
			)
		});

		await done;
		const finished = getJob(project.id);
		expect(finished?.status).toBe('done');
		expect(finished?.timeline.at(-1)?.substeps?.every((s) => s.status === 'done')).toBe(true);
		const saved = listProjectMessages(db, project.id).at(-1);
		expect(saved.meta.timeline.at(-1)?.thinking).toBe('กำลังวางโครงปมหลัก');
	});

	it('parseSlashCommand resolves /command prefixes and runStudioTurn injects the requested skill', async () => {
		const { parseSlashCommand } = await import('#lib/skills/commands.js');
		const { runStudioTurn } = await import('#lib/server/studio.js');
		expect(parseSlashCommand('/prompt แก้ช็อต 2')).toMatchObject({
			command: '/prompt',
			skillFile: '04-prompt-engineer.md',
			rest: 'แก้ช็อต 2'
		});
		expect(parseSlashCommand('/unknown test')).toBeNull();

		const db = createDatabase(':memory:');
		saveOAuthTokens(db, {
			access_token: 'tok',
			refresh_token: 'ref',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			has_plan_scope: 1
		});
		const project = createProject(db, { title: 'Slash Skill' });
		createEpisode(db, { project_id: project.id, episode_number: 1, title: 'EP1', raw_script: 'คิน: สวัสดี' });

		/** @type {any} */
		let capturedBody = null;
		await runStudioTurn({
			db,
			projectId: project.id,
			message: '/prompt เขียน prompt ให้กระชับ',
			fetchFn: async (_url, init) => {
				capturedBody = JSON.parse(String(init?.body ?? '{}'));
				return new Response(
					JSON.stringify({
						model: 'gpt-6.2-sol',
						output_text: JSON.stringify({
							action: 'chat_only',
							summary_plan: 'ตอบตาม Prompt Engineer',
							assistant_reply: 'เรียบร้อย',
							target_episode_number: 1,
							suggestions: [],
							asset_updates: [],
							script_update: { has_update: false, title: '', scene_lighting_override: '', raw_script: '' },
							remove_shot_orders: [],
							shot_edits: [],
							next_episode_idea: '',
							auto_produce_next_episode: false
						})
					}),
					{ headers: { 'content-type': 'application/json' } }
				);
			}
		});

		expect(capturedBody.instructions).toContain('คำสั่ง Skill ที่ผู้ใช้ระบุ (/prompt · Prompt Engineer (Stage 4))');
		expect(capturedBody.instructions).toContain('Gemini Omni 1.2 Flash');
	});

	it('clearProjectMessages resets chat session while preserving story, episodes, and assets', async () => {
		const { appendProjectMessage, clearProjectMessages, getProjectById, listEpisodesByProject } = await import('#lib/server/db.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'Keep Story' });
		createEpisode(db, { project_id: project.id, episode_number: 1, title: 'EP1' });
		appendProjectMessage(db, { project_id: project.id, role: 'user', content: 'สวัสดี' });
		expect(listProjectMessages(db, project.id)).toHaveLength(1);

		clearProjectMessages(db, project.id);
		expect(listProjectMessages(db, project.id)).toHaveLength(0);
		expect(getProjectById(db, project.id)?.title).toBe('Keep Story');
		expect(listEpisodesByProject(db, project.id)).toHaveLength(1);
	});

	it('archiveProjectChatSession and resumeProjectChatSession switch sessions without losing messages', async () => {
		const {
			appendProjectMessage,
			archiveProjectChatSession,
			listProjectChatSessions,
			resumeProjectChatSession
		} = await import('#lib/server/db.js');
		const db = createDatabase(':memory:');
		const project = createProject(db, { title: 'Sessions' });

		appendProjectMessage(db, { project_id: project.id, role: 'user', content: 'รอบแรก: วางโครงเรื่อง' });
		appendProjectMessage(db, { project_id: project.id, role: 'assistant', content: 'รับทราบครับ' });

		const archived1 = archiveProjectChatSession(db, project.id);
		expect(archived1?.title).toBe('รอบแรก: วางโครงเรื่อง');
		expect(listProjectMessages(db, project.id)).toHaveLength(0);

		appendProjectMessage(db, { project_id: project.id, role: 'user', content: 'รอบสอง: แก้ EP 2' });
		const sessions = listProjectChatSessions(db, project.id);
		expect(sessions).toHaveLength(1);

		const resumed = resumeProjectChatSession(db, project.id, sessions[0].id);
		expect(resumed?.message_count).toBe(2);
		expect(listProjectMessages(db, project.id).map((m) => m.content)).toEqual([
			'รอบแรก: วางโครงเรื่อง',
			'รับทราบครับ'
		]);

		// The second session was automatically archived before switching back
		const afterSwitch = listProjectChatSessions(db, project.id);
		expect(afterSwitch).toHaveLength(1);
		expect(afterSwitch[0].title).toBe('รอบสอง: แก้ EP 2');
	});
});
