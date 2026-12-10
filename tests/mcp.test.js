import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, listShotsByEpisode } from '#lib/server/db.js';
import { MCP_TOOL_GUIDE, createStudioMcpServer, recentAgentActivity } from '#lib/server/mcp.js';
import { POST } from '../src/routes/mcp/+server.js';

/** Connect a real MCP client to the studio tools over in-process HTTP. @param {any} db */
async function connect(db) {
	/** @type {typeof fetch} */
	const fetchFn = async (url, init) => {
		const server = createStudioMcpServer({ db });
		const transport = new WebStandardStreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true
		});
		await server.connect(transport);
		return transport.handleRequest(new Request(url, init));
	};
	const client = new Client({ name: 'test-agent', version: '1.0.0' });
	await client.connect(new StreamableHTTPClientTransport(new URL('http://localhost/mcp'), { fetch: fetchFn }));
	return client;
}

/** @param {any} client @param {string} name @param {Record<string, unknown>} [args] */
async function call(client, name, args = {}) {
	const res = await client.callTool({ name, arguments: args });
	const text = res.content?.[0]?.text ?? '';
	if (res.isError) return { error: text };
	return JSON.parse(text);
}

describe('MCP server for AI agents', () => {
	/** @type {any} */
	let db;
	/** @type {any} */
	let client;

	beforeEach(async () => {
		db = createDatabase(':memory:');
		client = await connect(db);
	});
	afterEach(async () => {
		await client.close();
		db.close();
	});

	it('lists read and add tools, and offers no delete tool', async () => {
		const { tools } = await client.listTools();
		const names = tools.map((/** @type {any} */ t) => t.name).sort();
		expect(names).toEqual([
			'add_cast_or_set',
			'add_episode',
			'add_shot',
			'ask_director',
			'create_story',
			'get_ai_status',
			'get_chat',
			'get_episode',
			'get_story',
			'get_story_bible',
			'list_stories',
			'update_cast_or_set',
			'update_episode',
			'update_shot',
			'write_character_sheet_prompt'
		]);
		expect(names.some((n) => n.startsWith('delete'))).toBe(false);
		const readOnly = tools.filter((/** @type {any} */ t) => t.annotations?.readOnlyHint).map((/** @type {any} */ t) => t.name);
		expect(readOnly.sort()).toEqual(['get_ai_status', 'get_chat', 'get_episode', 'get_story', 'get_story_bible', 'list_stories']);
	});

	it('describes every tool on the agent page, and only real tools', async () => {
		const { tools } = await client.listTools();
		expect(MCP_TOOL_GUIDE.map((t) => t.name).sort()).toEqual(tools.map((/** @type {any} */ t) => t.name).sort());
	});

	it('records recent calls for the agent page', async () => {
		const story = await call(client, 'create_story', { title: 'บันทึกการใช้งาน' });
		await call(client, 'get_story', { story_id: 424242 });
		const [failed, created] = recentAgentActivity();
		expect(created).toMatchObject({ tool: 'create_story', ok: true, target: '"บันทึกการใช้งาน"' });
		expect(failed).toMatchObject({ tool: 'get_story', ok: false, target: 'story 424242' });
		expect(failed.error).toMatch(/not found/i);
		expect(story.story_id).toBeGreaterThan(0);
	});

	it('builds a story by hand and reads it back', async () => {
		const story = await call(client, 'create_story', { title: 'ทดสอบ MCP', aspect_ratio: '9:16' });
		const ep = await call(client, 'add_episode', { story_id: story.story_id, title: 'เปิดเรื่อง', script: 'ริน: สวัสดี' });
		const rin = await call(client, 'add_cast_or_set', {
			story_id: story.story_id,
			type: 'character',
			tag: 'Rin',
			description: 'Thai woman, 27',
			voice: 'warm'
		});
		const outfit = await call(client, 'add_cast_or_set', {
			story_id: story.story_id,
			type: 'outfit',
			tag: 'Rin:Office',
			description: 'Grey blazer'
		});
		expect(rin.tag).toBe('@Rin');
		expect(outfit.parent_asset_id).toBe(rin.asset_id);

		const shot = await call(client, 'add_shot', {
			episode_id: ep.episode_id,
			video_prompt: 'Slow push-in on Rin',
			dialogue: 'สวัสดี',
			characters_and_sets: ['@Rin:Office'],
			seconds: 4
		});
		expect(shot.order).toBe(1);
		expect(shot.seconds).toBe(4);

		const done = await call(client, 'update_shot', { shot_id: shot.shot_id, status: 'completed' });
		expect(done.status).toBe('completed');
		expect(listShotsByEpisode(db, ep.episode_id)[0].status).toBe('completed');

		const full = await call(client, 'get_story', { story_id: story.story_id });
		expect(full.episodes).toEqual([
			expect.objectContaining({ episode_id: ep.episode_id, shots: 1, shots_done: 1, has_script: true })
		]);
		expect(full.cast_and_sets.map((/** @type {any} */ a) => a.tag)).toEqual(['@Rin', '@Rin:Office']);
		expect(full.ai_status).toEqual({ status: 'idle' });

		const bible = await call(client, 'get_story_bible', { story_id: story.story_id });
		expect(bible).toMatchObject({ bible_markdown: null, episodes: [expect.objectContaining({ number: 1, has_script: true })] });

		const episode = await call(client, 'get_episode', { episode_id: ep.episode_id });
		expect(episode.script).toBe('ริน: สวัสดี');
		expect(episode.shots[0].video_prompt).toBe('Slow push-in on Rin');

		const list = await call(client, 'list_stories');
		expect(list).toEqual([expect.objectContaining({ story_id: story.story_id, episodes: 1, ai_working: false })]);
	});

	it('edits only the fields given', async () => {
		const story = await call(client, 'create_story', { title: 'แก้ไข' });
		const ep = await call(client, 'add_episode', { story_id: story.story_id, title: 'เดิม', script: 'บทเดิม' });
		const renamed = await call(client, 'update_episode', { episode_id: ep.episode_id, title: 'ใหม่' });
		expect(renamed.title).toBe('ใหม่');
		expect((await call(client, 'get_episode', { episode_id: ep.episode_id })).script).toBe('บทเดิม');

		const a = await call(client, 'add_cast_or_set', { story_id: story.story_id, type: 'prop', tag: 'Prop_Ring', description: 'Gold ring' });
		const changed = await call(client, 'update_cast_or_set', { asset_id: a.asset_id, description: 'Silver ring' });
		expect(changed.description).toBe('Silver ring');
		expect(changed.tag).toBe('@Prop_Ring');
	});

	it('explains bad ids and bad input instead of failing silently', async () => {
		expect((await call(client, 'get_story', { story_id: 999 })).error).toMatch(/not found/i);
		expect((await call(client, 'ask_director', { story_id: 999, message: 'hi' })).error).toMatch(/ไม่พบเรื่องนี้/);
		const story = await call(client, 'create_story', { title: 'x' });
		const bad = await call(client, 'add_cast_or_set', {
			story_id: story.story_id,
			type: 'outfit',
			tag: 'Ghost:Suit',
			description: 'no parent'
		});
		expect(bad.error).toMatch(/@Ghost not found/);
		expect((await call(client, 'update_shot', { shot_id: 1, status: 'flying' })).error).toBeTruthy();
	});
});

describe('MCP endpoint access', () => {
	const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' });

	it('refuses requests not addressed to localhost or coming from another site', async () => {
		const remote = await POST({
			request: new Request('http://evil.example/mcp', { method: 'POST', headers: { host: 'evil.example' }, body })
		});
		expect(remote.status).toBe(403);
		const crossSite = await POST({
			request: new Request('http://localhost:5173/mcp', {
				method: 'POST',
				headers: { host: 'localhost:5173', origin: 'https://evil.example' },
				body
			})
		});
		expect(crossSite.status).toBe(403);
	});

	it('requires the token when STUDIO_MCP_TOKEN is set', async () => {
		process.env.STUDIO_MCP_TOKEN = 'secret';
		try {
			const res = await POST({
				request: new Request('http://localhost:5173/mcp', { method: 'POST', headers: { host: 'localhost:5173' }, body })
			});
			expect(res.status).toBe(403);
		} finally {
			delete process.env.STUDIO_MCP_TOKEN;
		}
	});
});
