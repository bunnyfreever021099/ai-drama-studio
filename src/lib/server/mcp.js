import { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import { SHOT_STATUSES } from '#lib/labels.js';
import {
	createAsset,
	createEpisode,
	createProject,
	createShot,
	getAssetById,
	getDb,
	getEpisodeById,
	getProjectById,
	getShotById,
	listAssetsByProject,
	listEpisodesByProject,
	listProjectMessages,
	listProjectsWithSummaries,
	listShotsByEpisode,
	updateAsset,
	updateEpisode,
	updateShot
} from '#lib/server/db.js';
import { writeCharacterSheetPrompt } from '#lib/server/characterSheet.js';
import { ChatTurnError, getJob, startChatTurn } from '#lib/server/jobs.js';

/**
 * MCP tools that let an AI agent read and add to AI Drama Studio: stories,
 * episodes, shots, characters/sets, and the AI Director chat. There are no
 * delete tools on purpose; deleting stays a human action in the app.
 *
 * Ids in every tool are the numbers the read tools return.
 */

const ASSET_TYPES = /** @type {const} */ (['character', 'outfit', 'location', 'prop']);
const STATUS_VALUES = /** @type {[string, ...string[]]} */ (SHOT_STATUSES.map((s) => s.value));

const READ = { readOnlyHint: true, openWorldHint: false };
const ADD = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const EDIT = { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false };

/**
 * What each tool does, in the user's words, for the "เชื่อมต่อ AI Agent" page.
 * A test checks this list matches the registered tools exactly.
 */
export const MCP_TOOL_GUIDE = /** @type {const} */ ([
	{ name: 'list_stories', group: 'read', th: 'ดูรายชื่อเรื่องทั้งหมด' },
	{ name: 'get_story', group: 'read', th: 'ดูตอน ตัวละคร ฉาก ของเรื่อง' },
	{ name: 'get_story_bible', group: 'read', th: 'อ่าน Story Bible และ Continuity Notes' },
	{ name: 'get_episode', group: 'read', th: 'ดูบทและช็อตทั้งหมดของตอน' },
	{ name: 'get_chat', group: 'read', th: 'อ่านแชตกับ AI ผู้กำกับ' },
	{ name: 'get_ai_status', group: 'read', th: 'ดูว่า AI กำลังทำอะไรอยู่' },
	{ name: 'ask_director', group: 'add', th: 'สั่ง AI ผู้กำกับ (เหมือนพิมพ์ในแชต)' },
	{ name: 'create_story', group: 'add', th: 'สร้างเรื่องเปล่า' },
	{ name: 'add_episode', group: 'add', th: 'เพิ่มตอน' },
	{ name: 'add_cast_or_set', group: 'add', th: 'เพิ่มตัวละคร ชุด ฉาก หรือของประกอบฉาก' },
	{ name: 'add_shot', group: 'add', th: 'เพิ่มช็อต' },
	{ name: 'write_character_sheet_prompt', group: 'add', th: 'ให้ AI เขียน Prompt ชีตตัวละคร' },
	{ name: 'update_episode', group: 'edit', th: 'แก้ชื่อตอนหรือบท' },
	{ name: 'update_cast_or_set', group: 'edit', th: 'แก้คำบรรยายหรือเสียงตัวละคร' },
	{ name: 'update_shot', group: 'edit', th: 'แก้ Prompt บทพูด ความยาว หรือสถานะช็อต' }
]);

const ACTIVITY_LIMIT = 100;
/**
 * Recent tool calls from agents, newest first. Kept in memory (survives dev
 * reloads, cleared when the app restarts).
 * @type {Array<{ at: string, agent: string, tool: string, target: string, ok: boolean, error?: string, ms: number }>}
 */
const activity = (/** @type {any} */ (globalThis).__studioMcpActivity ??= []);

export function recentAgentActivity() {
	return activity.slice();
}

/** Short, readable summary of what a call was about. @param {any} args */
function describeTarget(args) {
	if (!args || typeof args !== 'object') return '';
	const parts = [];
	for (const key of ['story_id', 'episode_id', 'shot_id', 'asset_id']) {
		if (args[key] !== undefined) parts.push(`${key.replace('_id', '')} ${args[key]}`);
	}
	const text = args.title ?? args.tag ?? args.message;
	if (text) parts.push(`"${String(text).slice(0, 50)}"`);
	return parts.join(' · ');
}

/** @param {unknown} data */
function reply(data) {
	return { content: [{ type: /** @type {const} */ ('text'), text: JSON.stringify(data, null, 2) }] };
}

/** @template T @param {T | null | undefined} row @param {string} what @returns {T} */
function must(row, what) {
	if (!row) throw new Error(`${what} not found. Use the list/get tools to find valid ids.`);
	return row;
}

/** @param {any} job */
function jobView(job) {
	if (!job) return { status: 'idle' };
	return {
		status: job.status,
		now_doing: job.statusText,
		finished_steps: job.steps,
		error: job.error ?? undefined,
		started_at: new Date(job.startedAt).toISOString()
	};
}

/** @param {any} a */
function assetView(a) {
	return {
		asset_id: a.id,
		type: a.asset_type,
		tag: a.tag_name,
		description: a.visual_desc,
		voice: a.voice_desc ?? undefined,
		parent_asset_id: a.parent_asset_id ?? undefined,
		has_picture: Boolean(a.image_path),
		sheet_prompt: a.sheet_prompt ?? undefined
	};
}

/** @param {any} s */
function shotView(s) {
	return {
		shot_id: s.id,
		order: s.shot_order,
		status: s.status,
		seconds: s.estimated_duration,
		shot_size: s.shot_size,
		characters_and_sets: s.used_tags,
		dialogue: s.dialogue,
		continues_previous_shot: Boolean(s.is_extend),
		character_speaks: Boolean(s.is_lipsync),
		image_prompt: s.image_prompt,
		video_prompt: s.video_prompt,
		audio_prompt: s.audio_prompt
	};
}

/**
 * Build a fresh MCP server bound to the studio database.
 * @param {{ db?: any, agent?: string }} [opts] `agent` names the caller in the activity log.
 */
export function createStudioMcpServer({ db = getDb(), agent = 'agent' } = {}) {
	const server = new McpServer(
		{ name: 'ai-drama-studio', version: '1.0.0' },
		{
			instructions:
				'AI Drama Studio holds short drama series ("stories"). Each story has episodes, each episode has shots ' +
				'(with image/video/audio prompts), and a cast of characters, outfits, sets and props referenced by @tags. ' +
				'Start with list_stories. To have the built-in AI Director write or change a whole story, use ask_director ' +
				'and then poll get_ai_status; while it runs, do not edit that story. Use the add_/update_ tools for small, ' +
				'exact changes. Story text (scripts, dialogue) is Thai; prompts are English.'
		}
	);

	// Log every tool call (who, what, which story, result) for the agent page.
	const register = server.registerTool.bind(server);
	server.registerTool = /** @type {any} */ (
		(/** @type {string} */ name, /** @type {any} */ config, /** @type {any} */ handler) =>
			register(name, config, async (/** @type {any[]} */ ...callArgs) => {
				const started = Date.now();
				const target = describeTarget(callArgs.length > 1 ? callArgs[0] : undefined);
				const entry = { at: new Date().toISOString(), agent, tool: name, target, ok: true, ms: 0 };
				try {
					return await handler(...callArgs);
				} catch (err) {
					entry.ok = false;
					/** @type {any} */ (entry).error = err instanceof Error ? err.message : String(err);
					throw err;
				} finally {
					entry.ms = Date.now() - started;
					activity.unshift(entry);
					activity.length = Math.min(activity.length, ACTIVITY_LIMIT);
				}
			})
	);

	// ---------------------------------------------------------------- read

	server.registerTool(
		'list_stories',
		{
			title: 'List stories',
			description: 'List every story with its episode count, cast size and whether the AI is working on it.',
			annotations: READ
		},
		async () =>
			reply(
				listProjectsWithSummaries(db).map((/** @type {any} */ p) => ({
					story_id: p.id,
					title: p.title,
					aspect_ratio: p.aspect_ratio,
					episodes: p.episode_count,
					cast_and_sets: p.asset_count,
					ai_working: getJob(p.id)?.status === 'running'
				}))
			)
	);

	server.registerTool(
		'get_story',
		{
			title: 'Get a story',
			description:
				'Get one story: its visual style, every episode (with shot counts and progress), its characters/outfits/sets/props, and AI status. Scripts and shots are not included; use get_episode.',
			inputSchema: z.object({ story_id: z.number().int().positive() }),
			annotations: READ
		},
		async ({ story_id }) => {
			const p = must(getProjectById(db, story_id), 'Story');
			return reply({
				story_id: p.id,
				title: p.title,
				aspect_ratio: p.aspect_ratio,
				visual_style: p.global_style_prompt,
				ai_status: jobView(getJob(p.id)),
				episodes: listEpisodesByProject(db, p.id).map((/** @type {any} */ e) => ({
					episode_id: e.id,
					number: e.episode_number,
					title: e.title,
					shots: e.shot_count,
					shots_done: e.completed_shot_count,
					has_script: Boolean(String(e.raw_script ?? '').trim())
				})),
				cast_and_sets: listAssetsByProject(db, p.id).map(assetView)
			});
		}
	);

	server.registerTool(
		'get_story_bible',
		{
			title: 'Read the Story Bible',
			description:
				'Read the story foundation written by the Series Showrunner: the Series Bible (premise, Character Bible with Identity Locks, Location Bible, story arc, Secret & Reveal Map — contains spoilers) and every episode\'s outline and Continuity Notes. Read this before writing or changing episodes so you keep the canon.',
			inputSchema: z.object({ story_id: z.number().int().positive() }),
			annotations: READ
		},
		async ({ story_id }) => {
			const p = must(getProjectById(db, story_id), 'Story');
			return reply({
				story_id: p.id,
				title: p.title,
				bible_markdown: p.bible_md || null,
				episodes: listEpisodesByProject(db, p.id).map((/** @type {any} */ e) => ({
					episode_id: e.id,
					number: e.episode_number,
					title: e.title,
					outline: e.outline || null,
					continuity_notes: e.continuity_md || null,
					has_script: Boolean(String(e.raw_script ?? '').trim())
				}))
			});
		}
	);

	server.registerTool(
		'get_episode',
		{
			title: 'Get an episode',
			description: 'Get one episode with its full Thai script and every shot, including the three prompts per shot.',
			inputSchema: z.object({ episode_id: z.number().int().positive() }),
			annotations: READ
		},
		async ({ episode_id }) => {
			const e = must(getEpisodeById(db, episode_id), 'Episode');
			return reply({
				episode_id: e.id,
				story_id: e.project_id,
				number: e.episode_number,
				title: e.title,
				lighting: e.scene_lighting_override ?? undefined,
				script: e.raw_script,
				shots: listShotsByEpisode(db, e.id).map(shotView)
			});
		}
	);

	server.registerTool(
		'get_chat',
		{
			title: 'Read the Director chat',
			description: 'Read the latest messages between the user and the AI Director for a story.',
			inputSchema: z.object({
				story_id: z.number().int().positive(),
				limit: z.number().int().min(1).max(100).default(20)
			}),
			annotations: READ
		},
		async ({ story_id, limit }) => {
			must(getProjectById(db, story_id), 'Story');
			return reply(
				listProjectMessages(db, story_id)
					.slice(-limit)
					.map((/** @type {any} */ m) => ({
						role: m.role,
						text: m.content,
						steps: m.meta?.steps ?? undefined,
						at: m.created_at
					}))
			);
		}
	);

	server.registerTool(
		'get_ai_status',
		{
			title: 'AI Director status',
			description:
				'Check whether the AI Director is working on a story, what it is doing now, and what it has finished. Poll this after ask_director (every 15–30 s is enough; a whole new story takes several minutes).',
			inputSchema: z.object({ story_id: z.number().int().positive() }),
			annotations: READ
		},
		async ({ story_id }) => {
			must(getProjectById(db, story_id), 'Story');
			return reply(jobView(getJob(story_id)));
		}
	);

	// ----------------------------------------------------------------- add

	server.registerTool(
		'ask_director',
		{
			title: 'Ask the AI Director',
			description:
				'Send a message to the AI Director, exactly as if the user typed it in the app chat. Without story_id the message is a new story idea: the Director creates the story and writes the cast, scripts and shots for every episode. With story_id it changes that story as asked (e.g. "make the villain harsher in EP 2", "continue with EP 5"). Runs in the background and returns at once; poll get_ai_status. Uses the user\'s ChatGPT account.',
			inputSchema: z.object({
				message: z.string().min(1).describe('What to tell the Director, in Thai or English.'),
				story_id: z.number().int().positive().optional()
			}),
			annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true }
		},
		async ({ message, story_id }) => {
			try {
				const { projectId, created } = startChatTurn({ db, projectId: story_id ?? null, message });
				return reply({
					story_id: projectId,
					new_story: created,
					ai_status: jobView(getJob(projectId)),
					next: 'Poll get_ai_status with this story_id until status is "done" or "error".'
				});
			} catch (err) {
				if (err instanceof ChatTurnError) throw new Error(err.message);
				throw err;
			}
		}
	);

	server.registerTool(
		'create_story',
		{
			title: 'Create an empty story',
			description:
				'Create a story without using the AI, for when you will add episodes, cast and shots yourself. To have the AI write everything from an idea, use ask_director without story_id instead.',
			inputSchema: z.object({
				title: z.string().min(1),
				aspect_ratio: z.string().default('9:16').describe('e.g. 9:16 vertical, 16:9 widescreen'),
				visual_style: z.string().optional().describe('English style prompt applied to every shot.')
			}),
			annotations: ADD
		},
		async ({ title, aspect_ratio, visual_style }) => {
			const p = createProject(db, { title, aspect_ratio, global_style_prompt: visual_style });
			return reply({ story_id: p.id, title: p.title, aspect_ratio: p.aspect_ratio });
		}
	);

	server.registerTool(
		'add_episode',
		{
			title: 'Add an episode',
			description: 'Add an episode to a story. Leave number out to add it after the last episode.',
			inputSchema: z.object({
				story_id: z.number().int().positive(),
				title: z.string().min(1),
				script: z.string().default('').describe('Full Thai script.'),
				number: z.number().int().positive().optional()
			}),
			annotations: ADD
		},
		async ({ story_id, title, script, number }) => {
			must(getProjectById(db, story_id), 'Story');
			const e = createEpisode(db, { project_id: story_id, title, raw_script: script, episode_number: number });
			return reply({ episode_id: e.id, number: e.episode_number, title: e.title });
		}
	);

	server.registerTool(
		'add_cast_or_set',
		{
			title: 'Add a character, outfit, set or prop',
			description:
				'Add a character, an outfit (belongs to a character), a set/location, or a prop. The tag is how shots refer to it: e.g. "Rin" becomes @Rin, an outfit "Rin:Office" needs parent "Rin", sets usually start with BG_ and props with Prop_.',
			inputSchema: z.object({
				story_id: z.number().int().positive(),
				type: z.enum(ASSET_TYPES),
				tag: z.string().min(1).describe('Name without spaces, e.g. Rin, Rin:Office, BG_Office, Prop_Ring.'),
				description: z.string().min(1).describe('English visual description used in image prompts.'),
				voice: z.string().optional().describe('Characters only: how they sound.'),
				parent_tag: z.string().optional().describe('Outfits only: the character tag, e.g. Rin.')
			}),
			annotations: ADD
		},
		async ({ story_id, type, tag, description, voice, parent_tag }) => {
			must(getProjectById(db, story_id), 'Story');
			let parentId = null;
			if (type === 'outfit') {
				const wanted = `@${String(parent_tag || tag.split(':')[0]).replace(/^@/, '')}`;
				const parent = listAssetsByProject(db, story_id).find(
					(/** @type {any} */ a) => a.asset_type === 'character' && a.tag_name === wanted
				);
				parentId = must(parent, `Character ${wanted}`).id;
			}
			const a = createAsset(db, {
				project_id: story_id,
				asset_type: type,
				tag_name: tag,
				visual_desc: description,
				voice_desc: voice ?? null,
				parent_asset_id: parentId
			});
			return reply(assetView(a));
		}
	);

	server.registerTool(
		'add_shot',
		{
			title: 'Add a shot',
			description: 'Add a shot to the end of an episode.',
			inputSchema: z.object({
				episode_id: z.number().int().positive(),
				video_prompt: z.string().min(1).describe('English prompt for the video model.'),
				image_prompt: z.string().default('').describe('English prompt for the first frame.'),
				audio_prompt: z.string().default(''),
				dialogue: z.string().default('').describe('Thai line spoken in this shot, if any.'),
				seconds: z.number().int().min(1).max(30).default(3),
				shot_size: z.string().default('Medium Shot'),
				characters_and_sets: z.array(z.string()).default([]).describe('Tags such as @Rin, @BG_Office.'),
				continues_previous_shot: z.boolean().default(false),
				character_speaks: z.boolean().default(false)
			}),
			annotations: ADD
		},
		async (args) => {
			must(getEpisodeById(db, args.episode_id), 'Episode');
			const s = createShot(db, {
				episode_id: args.episode_id,
				shot_size: args.shot_size,
				used_tags: args.characters_and_sets,
				dialogue: args.dialogue,
				estimated_duration: args.seconds,
				image_prompt: args.image_prompt,
				video_prompt: args.video_prompt,
				audio_prompt: args.audio_prompt,
				is_extend: args.continues_previous_shot,
				is_lipsync: args.character_speaks
			});
			return reply(shotView(s));
		}
	);

	server.registerTool(
		'write_character_sheet_prompt',
		{
			title: 'Write a character sheet prompt',
			description:
				'Have the AI write the image prompt for a character (or outfit) reference sheet: one person, front/side/back full-body views plus a large face close-up, plain light-grey studio background, series style medium only. The prompt is saved on the cast member and returned; use it in an image generator. Uses the user\'s ChatGPT account.',
			inputSchema: z.object({ asset_id: z.number().int().positive().describe('A character or outfit from get_story.') }),
			annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true }
		},
		async ({ asset_id }) => reply(assetView(await writeCharacterSheetPrompt({ db, assetId: asset_id })))
	);

	// -------------------------------------------------------------- update

	server.registerTool(
		'update_episode',
		{
			title: 'Edit an episode',
			description: 'Change an episode\'s title or replace its script. Fields you leave out stay as they are.',
			inputSchema: z.object({
				episode_id: z.number().int().positive(),
				title: z.string().min(1).optional(),
				script: z.string().optional()
			}),
			annotations: EDIT
		},
		async ({ episode_id, title, script }) => {
			must(getEpisodeById(db, episode_id), 'Episode');
			const e = updateEpisode(db, episode_id, {
				...(title !== undefined ? { title } : {}),
				...(script !== undefined ? { raw_script: script } : {})
			});
			return reply({ episode_id: e.id, number: e.episode_number, title: e.title });
		}
	);

	server.registerTool(
		'update_cast_or_set',
		{
			title: 'Edit a character, outfit, set or prop',
			description: 'Change the description or voice of a cast member, set or prop. Fields you leave out stay as they are.',
			inputSchema: z.object({
				asset_id: z.number().int().positive(),
				description: z.string().min(1).optional(),
				voice: z.string().optional()
			}),
			annotations: EDIT
		},
		async ({ asset_id, description, voice }) => {
			must(getAssetById(db, asset_id), 'Cast member, set or prop');
			const a = updateAsset(db, asset_id, {
				...(description !== undefined ? { visual_desc: description } : {}),
				...(voice !== undefined ? { voice_desc: voice } : {})
			});
			return reply(assetView(a));
		}
	);

	server.registerTool(
		'update_shot',
		{
			title: 'Edit a shot',
			description: `Change a shot's prompts, dialogue, length or production status (${SHOT_STATUSES.map((s) => `${s.value} = ${s.label}`).join(', ')}). Fields you leave out stay as they are.`,
			inputSchema: z.object({
				shot_id: z.number().int().positive(),
				status: z.enum(STATUS_VALUES).optional(),
				dialogue: z.string().optional(),
				image_prompt: z.string().optional(),
				video_prompt: z.string().min(1).optional(),
				audio_prompt: z.string().optional(),
				seconds: z.number().int().min(1).max(30).optional()
			}),
			annotations: EDIT
		},
		async ({ shot_id, seconds, ...rest }) => {
			must(getShotById(db, shot_id), 'Shot');
			/** @type {Record<string, any>} */
			const patch = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
			if (seconds !== undefined) patch.estimated_duration = seconds;
			return reply(shotView(updateShot(db, shot_id, patch)));
		}
	);

	return server;
}
