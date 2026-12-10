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
});
