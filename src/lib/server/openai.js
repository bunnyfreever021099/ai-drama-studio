import { readFile } from 'node:fs/promises';
import OpenAI from 'openai';
import { getDb } from '#lib/server/db.js';
import { getValidAccessToken } from '#lib/server/oauth.js';
import { resolveUploadFile } from '#lib/server/uploads.js';
import {
	SHOT_REWRITE_SCHEMA,
	buildShotRewritePrompts
} from '#lib/server/prompts.js';

/** @typedef {import('#lib/types.js').StudioDb} StudioDb */

export const DEFAULT_MODEL = process.env.OPENAI_MODEL || 'gpt-6.2-sol';

/**
 * Extract structured JSON from an OpenAI Responses API response payload.
 * Supports top-level `output_text` shorthand and raw `output` message arrays.
 * @param {any} response
 */
export function extractStructuredJson(response) {
	if (!response) {
		throw new Error('Empty response received from OpenAI Responses API');
	}

	let rawText = typeof response.output_text === 'string' ? response.output_text.trim() : '';

	if (!rawText && Array.isArray(response.output)) {
		for (const item of response.output) {
			if (item?.type !== 'message' || !Array.isArray(item.content)) continue;
			for (const block of item.content) {
				if (block?.type === 'refusal') {
					throw new Error(`Model refused request: ${block.refusal || 'Policy refusal'}`);
				}
				if (block?.type === 'output_text' && typeof block.text === 'string') {
					rawText += block.text;
				}
			}
		}
		rawText = rawText.trim();
	}

	if (!rawText) {
		throw new Error('OpenAI Responses API returned no structured text output');
	}

	try {
		return JSON.parse(rawText);
	} catch (err) {
		const msg = err instanceof Error ? err.message : String(err);
		throw new Error(`Failed to parse structured JSON output: ${msg}`);
	}
}

/**
 * Invoke OpenAI Responses API (`POST https://api.openai.com/v1/responses`) with `store: false`
 * and strict JSON Schema formatting.
 * @param {{
 *   db?: StudioDb,
 *   instructions: string,
 *   input: string,
 *   schema: any,
 *   images?: string[],
 *   model?: string,
 *   fetchFn?: typeof fetch
 * }} params
 * `images` are app upload paths (/uploads/...) sent along with the text so the model can see them.
 */
export async function callResponsesStructured({
	db = getDb(),
	instructions,
	input,
	schema,
	images = [],
	model = DEFAULT_MODEL,
	fetchFn = fetch
}) {
	const { token, source } = await getValidAccessToken({ db, fetchFn });

	const client = new OpenAI({
		apiKey: token,
		fetch: fetchFn
	});

	const selectedModel = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
	// The ChatGPT plan backend only accepts streamed requests whose input is a list.
	const raw = await client.responses
		.create({
			model: selectedModel,
			instructions,
			input: typeof input === 'string' ? [{ role: 'user', content: await withImages(input, images) }] : input,
			store: false,
			stream: true,
			text: {
				format: schema
			}
		})
		.asResponse();
	const response = await readResponsesPayload(raw);

	const data = extractStructuredJson(response);
	return {
		data,
		model: response.model || selectedModel,
		authSource: source
	};
}

/**
 * Message content for the user's turn: plain text, or text plus images read from
 * the app's uploads folder and sent inline (the model cannot reach localhost URLs).
 * @param {string} text @param {string[]} images
 */
async function withImages(text, images) {
	if (!images.length) return text;
	/** @type {any[]} */
	const parts = [{ type: 'input_text', text }];
	for (const src of images) {
		const file = resolveUploadFile(String(src).replace(/^\/uploads\//, ''));
		if (!file) continue;
		const base64 = (await readFile(file.filePath)).toString('base64');
		parts.push({ type: 'input_image', image_url: `data:${file.mimeType};base64,${base64}` });
	}
	return parts;
}

/**
 * Read a Responses API reply that may be streamed (SSE) or plain JSON, returning
 * the final response object.
 * @param {Response} raw
 */
export async function readResponsesPayload(raw) {
	const text = await raw.text();
	const type = raw.headers.get('content-type') || '';
	const looksLikeSse = type.includes('text/event-stream') || /^\s*(event|data):/.test(text);
	if (!looksLikeSse) {
		return JSON.parse(text);
	}
	/** @type {any} */
	let final = null;
	let streamedText = '';
	for (const block of text.split(/\r?\n\r?\n/)) {
		const data = block
			.split(/\r?\n/)
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice(5).trim())
			.join('');
		if (!data || data === '[DONE]') continue;
		let evt;
		try {
			evt = JSON.parse(data);
		} catch {
			continue;
		}
		if (evt.type === 'response.output_text.delta') streamedText += evt.delta ?? '';
		if (evt.type === 'response.completed' || evt.type === 'response.done') final = evt.response;
		if (evt.type === 'response.failed' || evt.type === 'error') {
			throw new Error(evt.response?.error?.message || evt.message || 'OpenAI stream failed');
		}
	}
	if (!final) final = {};
	if (streamedText && !final.output_text && !(final.output ?? []).length) {
		final.output_text = streamedText;
	}
	return final;
}

/**
 * Rewrite a single shot using Veo Safe-Rewrite or Custom Edit mode.
 * @param {{
 *   db?: StudioDb,
 *   shot: any,
 *   previousShot: any | null,
 *   project: any,
 *   episode: any,
 *   allProjectAssets: Array<any>,
 *   mode: 'safe_rewrite' | 'custom_edit',
 *   userInstruction?: string,
 *   model?: string,
 *   fetchFn?: typeof fetch
 * }} params
 */
export async function rewriteSingleShot({
	db = getDb(),
	shot,
	previousShot,
	project,
	episode,
	allProjectAssets,
	mode,
	userInstruction,
	model = DEFAULT_MODEL,
	fetchFn = fetch
}) {
	const { instructions, input } = buildShotRewritePrompts({
		shot,
		previousShot,
		project,
		episode,
		allProjectAssets,
		mode,
		userInstruction
	});

	const result = await callResponsesStructured({
		db,
		instructions,
		input,
		schema: SHOT_REWRITE_SCHEMA,
		model,
		fetchFn
	});

	const item = result.data;
	const isExtend = shot.shot_order <= 1 ? false : Boolean(item.is_extend);

	return {
		shotPatch: {
			shot_size: String(item.shot_size || shot.shot_size).trim(),
			used_tags: Array.isArray(item.used_tags) ? item.used_tags : shot.used_tags,
			is_extend: isExtend,
			is_lipsync: Boolean(item.is_lipsync),
			dialogue: String(item.dialogue ?? shot.dialogue ?? ''),
			image_prompt: isExtend ? '' : String(item.image_prompt ?? ''),
			video_prompt: String(item.video_prompt ?? shot.video_prompt ?? ''),
			audio_prompt: String(item.audio_prompt ?? shot.audio_prompt ?? '')
		},
		rewrite_notes: String(item.rewrite_notes ?? ''),
		model: result.model
	};
}

