import { stageLabel } from '#lib/labels.js';
import { createProject, getProjectById, listProjectMessages, mergeProjectMessageMeta } from '#lib/server/db.js';
import { OAuthRequiredError } from '#lib/server/oauth.js';
import { JobCancelledError, isAbortError } from '#lib/server/openai.js';
import { runStudioTurn } from '#lib/server/studio.js';
import { resolveUploadFile, sanitizeDisplayName } from '#lib/server/uploads.js';

/**
 * Background AI jobs for the chat Studio. A job runs on the server independently of
 * any browser request, so leaving or reloading the page does not stop the AI; the
 * page polls the job's progress instead of holding one long connection.
 *
 * @typedef {{
 *   projectId: number,
 *   status: 'running' | 'done' | 'error' | 'cancelled',
 *   statusText: string,
 *   phase: 'connecting' | 'thinking' | 'writing',
 *   thinking: string,
 *   activity: string,
 *   chars: number,
 *   lastChunkAt: number,
 *   steps: string[],
 *   error: string | null,
 *   code: string | null,
 *   startedAt: number,
 *   finishedAt: number | null,
 *   plan: string,
 *   batch: { total: number, done: number } | null,
 *   episode: { number: number, title: string, startedAt: number } | null,
 *   stage: number,
 *   stageStartedAt: number,
 *   lastNote: string,
 *   timeline: TimelineEntry[]
 * }} StudioJob
 *
 * One visible step of the AI's work, shown in the chat like an AI chat app's
 * "thinking / tool call" rows. `kind` is 'think' (planning, with the plan as
 * detail) or 'tool' (an action such as writing a script or breaking down shots).
 * @typedef {{
 *   kind: 'think' | 'tool',
 *   label: string,
 *   detail?: string,
 *   thinking?: string,
 *   substeps?: Array<{ id: string, label: string, status: 'running' | 'done' }>,
 *   phase?: 'connecting' | 'thinking' | 'writing',
 *   chars?: number,
 *   status: 'running' | 'done' | 'failed' | 'cancelled',
 *   startedAt: number,
 *   endedAt?: number,
 *   stage?: number
 * }} TimelineEntry
 */

const KEEP_FINISHED_MS = 10 * 60 * 1000;

/** Survives dev-server module reloads. @type {Map<number, StudioJob>} */
const jobs = (/** @type {any} */ (globalThis).__studioJobs ??= new Map());
/** Abort controllers keyed by projectId. @type {Map<number, AbortController>} */
const controllers = (/** @type {any} */ (globalThis).__studioJobControllers ??= new Map());

/** @param {number | string} projectId */
export function getJob(projectId) {
	const job = jobs.get(Number(projectId));
	if (job && job.finishedAt && Date.now() - job.finishedAt > KEEP_FINISHED_MS) {
		jobs.delete(Number(projectId));
		return null;
	}
	return job ?? null;
}

/** @returns {number[]} */
export function runningProjectIds() {
	return [...jobs.values()].filter((j) => j.status === 'running').map((j) => j.projectId);
}

/** @param {number | string} projectId */
export function isRunning(projectId) {
	return getJob(projectId)?.status === 'running';
}

/** @param {number | string} projectId */
export function clearJob(projectId) {
	if (!isRunning(projectId)) {
		jobs.delete(Number(projectId));
		controllers.delete(Number(projectId));
	}
}

/**
 * Abort a running Studio AI job cleanly, marking it `'cancelled'` so the client UI
 * unlocks right away and trailing callbacks cannot overwrite the cancelled state.
 * @param {number | string} projectId
 * @returns {{ cancelled: boolean, job: StudioJob | null }}
 */
export function cancelJob(projectId) {
	const id = Number(projectId);
	const job = jobs.get(id) ?? null;
	const controller = controllers.get(id);
	if (!job || job.status !== 'running') {
		return { cancelled: false, job };
	}

	const endedAt = Date.now();
	const runningEntry = job.timeline.findLast((e) => e.status === 'running');
	if (runningEntry) {
		runningEntry.status = 'cancelled';
		runningEntry.endedAt = endedAt;
		runningEntry.detail = 'หยุดโดยผู้ใช้';
	}
	job.status = 'cancelled';
	job.statusText = 'หยุดการทำงานแล้ว';
	job.code = 'CANCELLED';
	job.error = null;
	job.finishedAt = endedAt;

	controllers.delete(id);
	controller?.abort(new JobCancelledError());

	return { cancelled: true, job };
}

/**
 * Start a Studio turn in the background. Returns immediately.
 * @param {{
 *   db: any,
 *   projectId: number,
 *   message: string,
 *   newSeries?: boolean,
 *   appendUser?: boolean,
 *   attachments?: import('#lib/types.js').ChatAttachment[],
 *   images?: string[],
 *   model?: string,
 *   run?: typeof runStudioTurn
 * }} p
 * @returns {{ job: StudioJob, done: Promise<void> }}
 */
export function startStudioJob({ db, projectId, message, newSeries = false, appendUser = true, attachments = [], images = [], model, run = runStudioTurn }) {
	const id = Number(projectId);
	if (isRunning(id)) {
		throw new Error('AI กำลังทำงานกับเรื่องนี้อยู่ รอให้เสร็จก่อนนะ');
	}
	/** @type {StudioJob} */
	const job = {
		projectId: id,
		status: 'running',
		statusText: newSeries ? 'กำลังคิดเรื่อง ตัวละคร ฉาก และเขียนบท...' : 'กำลังอ่านข้อความ...',
		phase: 'connecting',
		thinking: '',
		activity: '',
		chars: 0,
		lastChunkAt: Date.now(),
		steps: [],
		error: null,
		code: null,
		startedAt: Date.now(),
		finishedAt: null,
		plan: '',
		batch: null,
		episode: null,
		stage: 0,
		stageStartedAt: Date.now(),
		lastNote: '',
		timeline: []
	};
	const controller = new AbortController();
	jobs.set(id, job);
	controllers.set(id, controller);

	/** @param {TimelineEntry['kind']} kind @param {string} label @param {number} [stage] */
	const open = (kind, label, stage) => {
		job.phase = 'connecting';
		job.thinking = '';
		job.activity = '';
		job.chars = 0;
		job.timeline.push({ kind, label, status: 'running', phase: 'connecting', startedAt: Date.now(), ...(stage ? { stage } : {}) });
	};
	const running = () => job.timeline.findLast((e) => e.status === 'running');
	/** @param {'done' | 'failed' | 'cancelled'} status @param {string} [detail] */
	const close = (status, detail) => {
		const e = running();
		if (!e) return;
		e.status = status;
		e.endedAt = Date.now();
		if (detail) e.detail = detail;
		if (status === 'done' && Array.isArray(e.substeps)) {
			e.substeps = e.substeps.map((s) => ({ ...s, status: 'done' }));
		}
		if (e.thinking && e.thinking.length > 1500) {
			e.thinking = e.thinking.slice(-1500);
		}
	};

	open(newSeries ? 'tool' : 'think', newSeries ? 'คิดเรื่อง ตัวละคร ฉาก และเขียนบททุกตอน' : 'อ่านข้อความและวางแผน');

	/** @param {any} evt */
	const onProgress = (evt) => {
		if (controller.signal.aborted || job.status !== 'running' || jobs.get(id) !== job) return;
		switch (evt.type) {
			case 'stream': {
				job.lastChunkAt = evt.at || Date.now();
				if (evt.phase) job.phase = evt.phase;
				if (typeof evt.thinking === 'string') job.thinking = evt.thinking;
				if (typeof evt.activity === 'string') {
					job.activity = evt.activity;
					if (evt.activity) job.statusText = evt.activity;
				}
				if (typeof evt.chars === 'number') job.chars = evt.chars;

				const e = running();
				if (e) {
					if (evt.phase) e.phase = evt.phase;
					if (typeof evt.thinking === 'string' && evt.thinking) {
						e.thinking = evt.thinking.length > 2000 ? evt.thinking.slice(-2000) : evt.thinking;
					}
					if (Array.isArray(evt.substeps)) e.substeps = evt.substeps;
					if (typeof evt.chars === 'number') e.chars = evt.chars;
				}
				break;
			}
			case 'status':
				if (evt.message) job.statusText = evt.message;
				break;
			case 'plan': {
				job.plan = String(evt.summary ?? '').trim();
				const e = running();
				if (e?.kind === 'think') e.label = 'คิดและวางแผน';
				close('done', job.plan);
				break;
			}
			case 'batch_start':
				job.batch = { total: Number(evt.total) || 0, done: 0 };
				break;
			case 'episode_start':
				job.episode = {
					number: evt.episodeNumber,
					title: String(evt.label ?? '').replace(/^EP \d+:\s*/, ''),
					startedAt: Date.now()
				};
				job.stage = 0;
				job.statusText = `กำลังทำ ${evt.label}`;
				break;
			case 'stage_start':
				close('done');
				open(
					'tool',
					`${evt.episodeNumber ? `EP ${evt.episodeNumber} · ` : ''}${stageLabel(evt.stage) || evt.name}`,
					Number(evt.stage) || undefined
				);
				job.stage = Number(evt.stage) || 0;
				job.stageStartedAt = Date.now();
				job.statusText = `${evt.episodeNumber ? `EP ${evt.episodeNumber} · ` : ''}${
					stageLabel(evt.stage) || evt.name
				}...`;
				break;
			case 'stage_done':
				if (evt.summary) job.lastNote = String(evt.summary).trim().slice(0, 220);
				close('done', String(evt.summary ?? '').trim().slice(0, 400) || undefined);
				break;
			case 'step_done':
			case 'step_failed': {
				const ok = evt.type === 'step_done';
				const e = running();
				if (e && !e.stage) {
					// e.g. "คิดเรื่อง..." finishing with "วางโครงเรื่อง ... 10 ตอน"
					close(ok ? 'done' : 'failed', evt.label);
				} else {
					if (!ok) close('failed');
					job.timeline.push({ kind: 'tool', label: evt.label, status: ok ? 'done' : 'failed', startedAt: Date.now(), endedAt: Date.now() });
				}
				if (evt.label) job.steps.push(evt.label);
				if (job.batch && /^(แตกช็อต )?EP \d+/.test(String(evt.label))) job.batch.done += 1;
				break;
			}
		}
	};

	const done = run({
		db,
		projectId: id,
		message,
		newSeries,
		appendUser,
		attachments,
		images,
		model,
		signal: controller.signal,
		onProgress
	})
		.then((/** @type {any} */ result) => {
			if (jobs.get(id) !== job || controller.signal.aborted || job.status === 'cancelled') return;
			close('done');
			job.status = 'done';
			// Keep the steps with the reply so they can be reopened later.
			if (result?.message?.id) {
				mergeProjectMessageMeta(db, result.message.id, {
					timeline: job.timeline,
					duration_ms: Date.now() - job.startedAt
				});
			}
		})
		.catch((/** @type {unknown} */ err) => {
			if (jobs.get(id) !== job) return;
			if (isAbortError(err, controller.signal) || job.status === 'cancelled') {
				close('cancelled', 'หยุดโดยผู้ใช้');
				job.status = 'cancelled';
				job.statusText = 'หยุดการทำงานแล้ว';
				job.code = 'CANCELLED';
				job.error = null;
				job.finishedAt ??= Date.now();
				return;
			}
			close('failed', err instanceof Error ? err.message : undefined);
			job.status = 'error';
			job.code = err instanceof OAuthRequiredError ? 'OAUTH_REQUIRED' : 'INTERNAL_ERROR';
			job.error = err instanceof Error ? err.message : 'AI ทำงานไม่สำเร็จ';
		})
		.finally(() => {
			if (controllers.get(id) === controller) controllers.delete(id);
			if (jobs.get(id) === job && !job.finishedAt) {
				job.finishedAt = Date.now();
			}
		});

	return { job, done };
}

/** An error a caller can show as-is, with the HTTP status it maps to. */
export class ChatTurnError extends Error {
	/** @param {string} message @param {number} status */
	constructor(message, status) {
		super(message);
		this.status = status;
	}
}

const MAX_ATTACHMENTS = 6;

/**
 * Keep only supported files uploaded to this app, deduplicated up to MAX_ATTACHMENTS.
 * @param {unknown} rawAttachments
 * @param {unknown} rawImages
 * @returns {import('#lib/types.js').ChatAttachment[]}
 */
function cleanAttachments(rawAttachments, rawImages) {
	const candidates = [
		...(Array.isArray(rawAttachments) ? rawAttachments : []),
		...(Array.isArray(rawImages) ? rawImages : []).map((src) => ({ src }))
	];
	/** @type {import('#lib/types.js').ChatAttachment[]} */
	const cleaned = [];
	const seen = new Set();

	for (const item of candidates) {
		const src = typeof item === 'string' ? item : String(item?.src ?? '');
		if (!/^\/uploads\/[a-zA-Z0-9._-]+$/.test(src) || seen.has(src)) continue;
		const filename = src.slice('/uploads/'.length);
		const resolved = resolveUploadFile(filename);
		if (!resolved) continue;
		seen.add(src);

		const rawSize = typeof item === 'object' && item !== null ? Number(item.size) : NaN;
		cleaned.push({
			src,
			name: sanitizeDisplayName(typeof item === 'object' && item !== null ? item.name : '', filename),
			mimeType: resolved.mimeType,
			...(Number.isFinite(rawSize) && rawSize >= 0 ? { size: rawSize } : {}),
			kind: resolved.category === 'image' ? 'image' : 'file'
		});
		if (cleaned.length >= MAX_ATTACHMENTS) break;
	}

	return cleaned;
}

/** @param {string} idea */
function draftTitle(idea) {
	const oneLine = idea.replace(/\s+/g, ' ').trim();
	return oneLine.length > 40 ? `${oneLine.slice(0, 40)}…` : oneLine;
}

/**
 * Start one AI Director chat turn in the background, the same way for the web
 * page and for MCP agents. Without a story, the message is a new idea and a
 * story is created for it. With `retry`, the last unanswered message is re-run.
 * Returns right away; follow progress with `getJob(projectId)`.
 *
 * @param {{
 *   db: any,
 *   projectId?: number | null,
 *   message?: string,
 *   attachments?: Array<string | import('#lib/types.js').ChatAttachment>,
 *   images?: string[],
 *   retry?: boolean,
 *   run?: typeof runStudioTurn
 * }} p
 * @returns {{ projectId: number, created: boolean, done: Promise<void> }}
 */
export function startChatTurn({ db, projectId = null, message = '', attachments = [], images = [], retry = false, run }) {
	let text = String(message ?? '').trim();
	let files = cleanAttachments(attachments, images);
	if (projectId && !getProjectById(db, projectId)) {
		throw new ChatTurnError('ไม่พบเรื่องนี้', 404);
	}
	if (projectId && isRunning(projectId)) {
		throw new ChatTurnError('AI กำลังทำงานกับเรื่องนี้อยู่ รอให้เสร็จก่อนนะ', 409);
	}
	if (retry && projectId) {
		const last = listProjectMessages(db, projectId).at(-1);
		text = last?.role === 'user' ? last.content : '';
		files = cleanAttachments(
			last?.role === 'user' ? last.meta?.attachments : [],
			last?.role === 'user' ? last.meta?.images : []
		);
	}
	const pictures = files.filter((f) => f.kind === 'image').map((f) => f.src);
	if (!text && files.length) {
		text = files.every((f) => f.kind === 'image')
			? 'ดูรูปนี้แล้วช่วยใช้กับเรื่องนี้ด้วย'
			: 'อ่านไฟล์ที่แนบมานี้แล้วช่วยใช้กับเรื่องนี้ด้วย';
	}
	if (!text) {
		throw new ChatTurnError('พิมพ์ไอเดียหรือสิ่งที่อยากให้ปรับได้เลย', 400);
	}

	const created = !projectId;
	const id = projectId ?? createProject(db, { title: draftTitle(text) }).id;
	clearJob(id);
	const { done } = startStudioJob({
		db,
		projectId: id,
		message: text,
		newSeries: created,
		appendUser: !retry,
		attachments: files,
		images: pictures,
		...(run ? { run } : {})
	});
	return { projectId: id, created, done };
}

