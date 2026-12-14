import { readFile } from 'node:fs/promises';
import path from 'node:path';
import OpenAI from 'openai';
import { getDb } from '#lib/server/db.js';
import { getValidAccessToken } from '#lib/server/oauth.js';
import { resolveUploadFile } from '#lib/server/uploads.js';
import { parseJsonStreamMilestones } from '#lib/server/streamProgress.js';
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

const MAX_INLINE_TEXT_CHARS = 120_000;

export class JobCancelledError extends Error {
	constructor(message = 'หยุดการทำงานของ AI แล้ว') {
		super(message);
		this.name = 'JobCancelledError';
	}
}

/**
 * Determine whether an error represents user cancellation or an aborted signal.
 * @param {unknown} err
 * @param {AbortSignal | null} [signal]
 */
export function isAbortError(err, signal = null) {
	if (err instanceof JobCancelledError) return true;
	if (signal?.aborted) return true;
	return err instanceof Error && (err.name === 'AbortError' || err.name === 'APIUserAbortError');
}

/**
 * Throw `JobCancelledError` when the operation's AbortSignal has already been aborted.
 * @param {AbortSignal | null} [signal]
 */
export function throwIfAborted(signal = null) {
	if (signal?.aborted) {
		throw new JobCancelledError();
	}
}

/**
 * Enable reasoning summaries on reasoning-capable models (GPT-5/6/o-series),
 * skipping GPT-4 family models that reject `reasoning`.
 * @param {string} model
 */
function supportsReasoningSummary(model) {
	return !/^gpt-4(\b|[.-])/i.test(String(model || ''));
}

/**
 * Invoke OpenAI Responses API (`POST https://api.openai.com/v1/responses`) with `store: false`
 * and strict JSON Schema formatting.
 * @param {{
 *   db?: StudioDb,
 *   instructions: string,
 *   input: string,
 *   schema: any,
 *   attachments?: Array<string | { src: string, name?: string }>,
 *   images?: string[],
 *   model?: string,
 *   signal?: AbortSignal | null,
 *   onStream?: (evt: Record<string, any>) => void,
 *   fetchFn?: typeof fetch
 * }} params
 * `attachments` and `images` are app upload paths (/uploads/...) sent inline so the model can read/see them.
 */
export async function callResponsesStructured({
	db = getDb(),
	instructions,
	input,
	schema,
	attachments = [],
	images = [],
	model = DEFAULT_MODEL,
	signal = null,
	onStream = undefined,
	fetchFn = fetch
}) {
	throwIfAborted(signal);
	onStream?.({ type: 'phase', phase: 'connecting', at: Date.now() });
	const { token, source } = await getValidAccessToken({ db, fetchFn });
	throwIfAborted(signal);

	const client = new OpenAI({
		apiKey: token,
		fetch: fetchFn
	});

	const selectedModel = String(model || DEFAULT_MODEL).trim() || DEFAULT_MODEL;
	const formattedInput =
		typeof input === 'string'
			? [{ role: /** @type {const} */ ('user'), content: await withAttachments(input, attachments, images) }]
			: input;
	throwIfAborted(signal);

	const useReasoning = supportsReasoningSummary(selectedModel);
	/**
	 * @param {boolean} withReasoning
	 */
	const sendRequest = (withReasoning) =>
		client.responses
			.create(
				{
					model: selectedModel,
					instructions,
					input: formattedInput,
					store: false,
					stream: true,
					...(withReasoning ? { reasoning: { summary: /** @type {const} */ ('auto') } } : {}),
					text: {
						format: schema
					}
				},
				signal ? { signal } : undefined
			)
			.asResponse();

	let response;
	try {
		let raw;
		try {
			raw = await sendRequest(useReasoning);
		} catch (err) {
			const status = /** @type {any} */ (err)?.status;
			const msg = err instanceof Error ? err.message : String(err ?? '');
			if (useReasoning && (status === 400 || status === 422) && /reasoning|summary/i.test(msg) && !isAbortError(err, signal)) {
				raw = await sendRequest(false);
			} else {
				throw err;
			}
		}
		response = await readResponsesPayload(raw, {
			onStream,
			schemaName: schema?.name || '',
			signal
		});
	} catch (err) {
		if (isAbortError(err, signal)) {
			throw new JobCancelledError();
		}
		throw err;
	}
	throwIfAborted(signal);

	const data = extractStructuredJson(response);
	return {
		data,
		model: response.model || selectedModel,
		authSource: source
	};
}

/**
 * Message content for the user's turn: plain text, or text plus uploaded images,
 * documents (.pdf/.docx/.pptx/.xlsx as `input_file`), and text/script files inlined
 * from the app's uploads folder (the model cannot reach localhost URLs).
 * @param {string} text
 * @param {Array<string | { src: string, name?: string }>} [attachments]
 * @param {string[]} [images]
 */
async function withAttachments(text, attachments = [], images = []) {
	/** @type {Array<{ src: string, name?: string }>} */
	const merged = [];
	const seen = new Set();
	for (const item of [...(attachments ?? []), ...(images ?? [])]) {
		const src = typeof item === 'string' ? item : String(item?.src ?? '');
		if (!src || seen.has(src)) continue;
		seen.add(src);
		merged.push(typeof item === 'string' ? { src } : { src, name: item?.name });
	}
	if (!merged.length) return text;

	/** @type {any[]} */
	const parts = [{ type: 'input_text', text }];
	for (const item of merged) {
		const file = resolveUploadFile(String(item.src).replace(/^\/uploads\//, ''));
		if (!file) continue;
		let bytes;
		try {
			bytes = await readFile(file.filePath);
		} catch {
			continue;
		}
		const displayName = String(item.name || '').trim() || path.basename(file.filePath);

		if (file.category === 'image') {
			parts.push({
				type: 'input_image',
				image_url: `data:${file.mimeType};base64,${bytes.toString('base64')}`
			});
		} else if (file.category === 'text') {
			let body = bytes.toString('utf8').replace(/^\uFEFF/, '');
			if (body.length > MAX_INLINE_TEXT_CHARS) {
				body =
					body.slice(0, MAX_INLINE_TEXT_CHARS) +
					`\n\n[... ตัดทอนข้อความส่วนท้ายเนื่องจากไฟล์ยาวเกิน ${MAX_INLINE_TEXT_CHARS.toLocaleString('en-US')} ตัวอักษร ...]`;
			}
			parts.push({
				type: 'input_text',
				text: `[ไฟล์แนบ: ${displayName}]\n${body}`
			});
		} else if (file.category === 'document') {
			const openAiFilename = displayName.toLowerCase().endsWith(file.ext)
				? displayName
				: `${displayName}${file.ext}`;
			parts.push({
				type: 'input_file',
				filename: openAiFilename,
				file_data: `data:${file.mimeType};base64,${bytes.toString('base64')}`
			});
		}
	}

	return parts.length === 1 ? text : parts;
}

/**
 * Read a Responses API reply incrementally when streamed (SSE) or as plain JSON,
 * emitting live thinking and structured-JSON milestone updates via `onStream`,
 * and returning the final response object.
 * @param {Response} raw
 * @param {{ onStream?: (evt: Record<string, any>) => void, schemaName?: string, signal?: AbortSignal | null }} [opts]
 */
export async function readResponsesPayload(raw, opts = {}) {
	const { onStream, schemaName = '', signal = null } = opts;
	const type = raw.headers.get('content-type') || '';

	/** @type {any} */
	let final = null;
	let streamedText = '';
	let thinkingText = '';
	let lastEmitAt = 0;
	let lastPhase = '';

	const emitPhase = (/** @type {'connecting' | 'thinking' | 'writing'} */ phase) => {
		const now = Date.now();
		if (phase !== lastPhase || now - lastEmitAt >= 1000) {
			lastPhase = phase;
			lastEmitAt = now;
			onStream?.({ type: 'phase', phase, at: now });
		}
	};

	const emitThinking = (force = false) => {
		const clean = thinkingText.trim();
		if (!clean) return;
		const now = Date.now();
		if (force || lastPhase !== 'thinking' || now - lastEmitAt >= 120) {
			lastPhase = 'thinking';
			lastEmitAt = now;
			onStream?.({ type: 'thinking', phase: 'thinking', thinking: clean, at: now });
		}
	};

	const emitWriting = (force = false) => {
		const now = Date.now();
		if (force || lastPhase !== 'writing' || now - lastEmitAt >= 200) {
			lastPhase = 'writing';
			lastEmitAt = now;
			const parsed = parseJsonStreamMilestones(streamedText, schemaName);
			onStream?.({
				type: 'writing',
				phase: 'writing',
				activity: parsed.activity,
				substeps: parsed.substeps,
				chars: parsed.chars,
				at: now
			});
		}
	};

	const appendThinking = (/** @type {string} */ delta) => {
		if (!delta) return;
		thinkingText = (thinkingText + delta).slice(-4000);
	};

	/** @param {string} block */
	const handleSseBlock = (block) => {
		const data = block
			.split(/\r?\n/)
			.filter((line) => line.startsWith('data:'))
			.map((line) => line.slice(5).trim())
			.join('');
		if (!data || data === '[DONE]') return;
		let evt;
		try {
			evt = JSON.parse(data);
		} catch {
			return;
		}
		switch (evt.type) {
			case 'response.created':
			case 'response.in_progress':
				if (!lastPhase || lastPhase === 'connecting') emitPhase('thinking');
				break;
			case 'response.output_item.added':
				if (evt.item?.type === 'reasoning') emitPhase('thinking');
				else if (evt.item?.type === 'message') emitPhase('writing');
				break;
			case 'response.reasoning_summary_part.added':
				if (thinkingText && !thinkingText.endsWith('\n\n')) thinkingText += '\n\n';
				emitPhase('thinking');
				break;
			case 'response.reasoning_summary_text.delta':
			case 'response.reasoning_text.delta':
				appendThinking(String(evt.delta ?? ''));
				emitThinking(false);
				break;
			case 'response.reasoning_summary_text.done':
			case 'response.reasoning_text.done':
				if (typeof evt.text === 'string' && evt.text && !thinkingText.endsWith(evt.text)) {
					appendThinking(evt.text);
				}
				emitThinking(true);
				break;
			case 'response.output_item.done':
				if (evt.item?.type === 'reasoning' && Array.isArray(evt.item.summary) && !thinkingText.trim()) {
					const summary = evt.item.summary
						.map((/** @type {any} */ s) => String(s?.text ?? '').trim())
						.filter(Boolean)
						.join('\n\n');
					if (summary) {
						appendThinking(summary);
						emitThinking(true);
					}
				}
				break;
			case 'response.output_text.delta':
				streamedText += evt.delta ?? '';
				emitWriting(false);
				break;
			case 'response.completed':
			case 'response.done':
				final = evt.response;
				if (streamedText) emitWriting(true);
				break;
			case 'response.failed':
			case 'error':
				throw new Error(evt.response?.error?.message || evt.message || 'OpenAI stream failed');
		}
	};

	if (type.includes('text/event-stream') && raw.body) {
		const reader = raw.body.getReader();
		const decoder = new TextDecoder();
		let buffer = '';
		try {
			while (true) {
				throwIfAborted(signal);
				const { value, done } = await reader.read();
				if (done) break;
				throwIfAborted(signal);
				buffer += decoder.decode(value, { stream: true });
				const parts = buffer.split(/\r?\n\r?\n/);
				buffer = parts.pop() ?? '';
				for (const part of parts) {
					if (part.trim()) handleSseBlock(part);
				}
			}
			buffer += decoder.decode();
			for (const part of buffer.split(/\r?\n\r?\n/)) {
				if (part.trim()) handleSseBlock(part);
			}
		} finally {
			try {
				await reader.cancel();
			} catch {
				// ignore reader cleanup error
			}
		}
	} else {
		const text = await raw.text();
		const looksLikeSse = type.includes('text/event-stream') || /^\s*(event|data):/.test(text);
		if (!looksLikeSse) {
			return JSON.parse(text);
		}
		for (const block of text.split(/\r?\n\r?\n/)) {
			if (block.trim()) handleSseBlock(block);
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

