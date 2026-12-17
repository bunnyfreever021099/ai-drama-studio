<script>
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, tick } from 'svelte';
	import AiActivity from '#lib/components/AiActivity.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ImageViewer from '#lib/components/ImageViewer.svelte';
	import Markdown from '#lib/components/Markdown.svelte';
	import { SKILL_COMMANDS } from '#lib/skills/commands.js';

	/**
	 * The conversation with the AI Director. With no project it is the "new story"
	 * screen; sending the idea creates the story and moves to it.
	 * @type {{ project?: any, messages?: any[], episodes?: any[] }}
	 */
	let { project = null, messages = [], episodes = [] } = $props();

	const STARTERS = [
		'ลูกสาวคนใช้ถูกใส่ร้ายว่าขโมยสร้อย กลับมาอีกครั้งในฐานะทายาทตัวจริงของบ้าน',
		'หมอหนุ่มย้อนเวลากลับไปคืนก่อนแฟนถูกฆ่า มีเวลาแค่ 24 ชั่วโมง',
		'บอดี้การ์ดความจำเสื่อมถูกจ้างให้คุ้มกันผู้หญิงที่เคยเป็นภรรยาตัวเอง'
	];
	const LONG_MESSAGE = 280;
	const MAX_ATTACHMENTS = 6;
	const ACCEPT_FILES =
		'image/png,image/jpeg,image/webp,image/gif,.pdf,.docx,.pptx,.xlsx,.txt,.md,.markdown,.csv,.tsv,.json,.srt,.vtt,.fountain,.yaml,.yml,.xml';

	/** Shared with the story header, which keeps it fresh. */
	const fallback = $state({ job: /** @type {any} */ (null) });
	const live = /** @type {{ job: any }} */ (getContext('studio-job') ?? fallback);

	let draft = $state('');
	let sending = $state(false);
	let sendError = $state('');
	let expanded = $state(/** @type {Record<number, boolean>} */ ({}));
	/** @type {HTMLDivElement | null} */
	let scroller = $state(null);
	/** @type {HTMLTextAreaElement | null} */
	let input = $state(null);
	/** @type {HTMLInputElement | null} */
	let filePicker = $state(null);
	/**
	 * Files attached to the message being written.
	 * @type {Array<{ key: number, name: string, size: number, kind: 'image' | 'file', preview?: string, src?: string, mimeType?: string, error?: string }>}
	 */
	let attachments = $state([]);
	let dragging = $state(false);
	let viewing = $state(/** @type {string | null} */ (null));
	let stopping = $state(false);
	let slashDismissed = $state(false);
	let slashIndex = $state(0);
	let resumeOpen = $state(false);
	let resumeLoading = $state(false);
	/** @type {Array<{ id: number, title: string, message_count: number, created_at: string }>} */
	let resumeSessions = $state([]);
	/** @type {HTMLDialogElement | null} */
	let resumeDialog = $state(null);

	$effect(() => {
		if (!resumeDialog) return;
		if (resumeOpen && !resumeDialog.open) resumeDialog.showModal();
		if (!resumeOpen && resumeDialog.open) resumeDialog.close();
	});

	let slashQuery = $derived.by(() => {
		const m = /^(\/[a-zA-Z0-9_-]*)$/.exec(draft.trimStart());
		return m ? m[1].toLowerCase() : null;
	});
	let slashMatches = $derived(
		slashQuery && !slashDismissed
			? SKILL_COMMANDS.filter(
					(s) => s.command.startsWith(slashQuery) || s.label.toLowerCase().includes(slashQuery.slice(1))
				)
			: []
	);

	$effect(() => {
		void draft;
		slashDismissed = false;
		slashIndex = 0;
	});

	/** @param {string} cmd */
	function pickSlashCommand(cmd) {
		draft = `${cmd} `;
		slashDismissed = true;
		tick().then(() => input?.focus());
	}

	let job = $derived(live.job);
	let auth = $derived(page.data.authStatus ?? {});
	let aiReady = $derived(Boolean(auth.connected || auth.usingEnvApiKey));
	let loginHref = $derived(`/auth/login?returnTo=${encodeURIComponent(page.url.pathname)}`);
	let base = $derived(project ? `/studio/${project.id}` : '/studio');

	let working = $derived(job?.status === 'running');
	let failed = $derived(job?.status === 'error');
	let cancelled = $derived(job?.status === 'cancelled');
	let lastMessage = $derived(messages.at(-1));
	// The user spoke last and nothing is running: the job was cut off or failed.
	let unanswered = $derived(Boolean(project && lastMessage?.role === 'user' && !working));
	let suggestions = $derived(
		working || unanswered
			? []
			: lastMessage?.role === 'assistant'
				? /** @type {string[]} */ (lastMessage.meta?.suggestions ?? [])
				: project && !messages.length
					? ['ทำตอนต่อไปเลย', 'ขอฉากเปิดที่ช็อกกว่านี้']
					: []
	);

	let episodesWithShots = $derived(episodes.filter((ep) => ep.shot_count).length);
	let justFinished = $derived(
		lastMessage?.role === 'assistant' && ['create_series', 'produce_all_episodes', 'full_episode_production', 'edit_shots'].includes(lastMessage.meta?.action)
	);
	let uploading = $derived(attachments.some((a) => !a.src && !a.error));
	let readyAttachments = $derived(
		attachments
			.filter((a) => a.src)
			.map((a) => ({
				src: /** @type {string} */ (a.src),
				name: a.name,
				...(a.mimeType ? { mimeType: a.mimeType } : {}),
				size: a.size,
				kind: a.kind
			}))
	);
	let canSend = $derived(!sending && !working && !uploading && (Boolean(draft.trim()) || readyAttachments.length > 0));

	/** Steps for a saved reply: the recorded timeline, or older replies' plain step list. @param {any} m */
	function stepsOf(m) {
		if (m.meta?.timeline?.length) return m.meta.timeline;
		return (m.meta?.steps ?? []).map((/** @type {string} */ label) => ({ kind: 'tool', label, status: 'done' }));
	}

	/** Live steps; jobs started before the timeline existed only have a status line. */
	let liveSteps = $derived(
		job?.timeline?.length ? job.timeline : [{ kind: 'think', label: (job?.statusText ?? 'กำลังคิด').replace(/\.+$/, ''), status: 'running', startedAt: job?.startedAt }]
	);

	/** @param {File} file */
	function isImageFile(file) {
		return file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif)$/i.test(file.name);
	}

	/** @param {number} bytes */
	function formatBytes(bytes) {
		if (!Number.isFinite(bytes) || bytes < 0) return '';
		if (bytes < 1024) return `${bytes} B`;
		if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}

	/** @param {string} name */
	function fileExtLabel(name) {
		const idx = name.lastIndexOf('.');
		if (idx <= 0 || idx === name.length - 1) return 'FILE';
		return name.slice(idx + 1).toUpperCase().slice(0, 8);
	}

	/**
	 * Normalize attachments saved in a message (falls back cleanly to legacy `meta.images`).
	 * @param {any} m
	 * @returns {Array<{ src: string, name: string, kind: 'image' | 'file', mimeType?: string, size?: number }>}
	 */
	function messageAttachments(m) {
		if (Array.isArray(m?.meta?.attachments) && m.meta.attachments.length) {
			return m.meta.attachments.map((/** @type {any} */ a) => {
				const src = String(a?.src ?? '');
				return {
					src,
					name: String(a?.name || src.split('/').pop() || 'file'),
					kind: a?.kind === 'image' ? 'image' : 'file',
					mimeType: a?.mimeType,
					size: a?.size
				};
			});
		}
		if (Array.isArray(m?.meta?.images) && m.meta.images.length) {
			return m.meta.images.map((/** @type {string} */ src) => ({
				src,
				name: src.split('/').pop() || 'image',
				kind: /** @type {const} */ ('image')
			}));
		}
		return [];
	}

	/** @param {FileList | File[] | null | undefined} files */
	async function addFiles(files) {
		const list = [...(files ?? [])];
		if (!list.length) return;
		sendError = '';
		const slots = MAX_ATTACHMENTS - attachments.length;
		if (list.length > slots) sendError = `แนบไฟล์ได้ครั้งละ ${MAX_ATTACHMENTS} ไฟล์`;
		for (const file of list.slice(0, Math.max(0, slots))) {
			const key = Date.now() + Math.random();
			const kind = isImageFile(file) ? 'image' : 'file';
			attachments.push({
				key,
				name: file.name || 'file',
				size: Number(file.size ?? 0),
				kind,
				preview: kind === 'image' ? URL.createObjectURL(file) : undefined
			});
			try {
				const fd = new FormData();
				fd.append('file', file);
				const res = await fetch('/api/upload', { method: 'POST', body: fd });
				const body = await res.json();
				if (!res.ok) throw new Error(body.error || 'อัปโหลดไม่สำเร็จ');
				const a = attachments.find((x) => x.key === key);
				if (a) {
					a.src = body.path || body.image_path;
					a.name = body.name || file.name;
					a.mimeType = body.mimeType;
					a.size = body.size ?? file.size;
					a.kind = body.kind || kind;
				}
			} catch (err) {
				const msg = err instanceof Error ? err.message : 'อัปโหลดไม่สำเร็จ';
				const a = attachments.find((x) => x.key === key);
				if (a) a.error = msg;
				sendError = `${file.name}: ${msg}`;
			}
		}
	}

	/** @param {number} key */
	function removeAttachment(key) {
		const a = attachments.find((x) => x.key === key);
		if (a?.preview) URL.revokeObjectURL(a.preview);
		attachments = attachments.filter((x) => x.key !== key);
		if (a?.error && !attachments.some((x) => x.error)) sendError = '';
	}

	/** @param {ClipboardEvent} e */
	function onPaste(e) {
		const files = [...(e.clipboardData?.files ?? [])];
		if (files.length) {
			e.preventDefault();
			addFiles(files);
		}
	}

	$effect(() => {
		void messages.length;
		const shouldStick =
			!scroller || scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 140;
		void job?.activity;
		void job?.thinking?.length;
		void job?.statusText;
		if (!shouldStick) return;
		tick().then(() => scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }));
	});

	/** @param {{ text?: string, retry?: boolean }} [opts] */
	async function send(opts = {}) {
		const text = (opts.text ?? draft).trim();
		const files = opts.text ? [] : readyAttachments;
		const images = files.filter((f) => f.kind === 'image').map((f) => f.src);
		if ((!text && !files.length && !opts.retry) || sending || working || uploading) return;

		if (text.toLowerCase() === '/resume') {
			if (!project) {
				sendError = 'กรุณาเปิดเรื่องที่ต้องการก่อนใช้คำสั่ง /resume';
				return;
			}
			draft = '';
			await openResumePicker();
			return;
		}

		sending = true;
		sendError = '';
		try {
			const res = await fetch('/api/studio/chat', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					projectId: project?.id ?? null,
					message: text,
					attachments: files,
					images,
					retry: Boolean(opts.retry)
				})
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'ส่งข้อความไม่สำเร็จ');
			draft = '';
			if (files.length) {
				for (const a of attachments) if (a.preview) URL.revokeObjectURL(a.preview);
				attachments = [];
			}
			if (body.cleared) {
				live.job = null;
				await invalidateAll();
				return;
			}
			live.job = { status: 'running', statusText: 'กำลังเริ่ม', steps: [], timeline: [], startedAt: Date.now() };
			if (project?.id === body.projectId) await invalidateAll();
			else await goto(`/studio/${body.projectId}`);
		} catch (err) {
			sendError = err instanceof Error ? err.message : 'ส่งข้อความไม่สำเร็จ';
		} finally {
			sending = false;
			input?.focus();
		}
	}

	/** @param {KeyboardEvent} e */
	function onKey(e) {
		if (slashMatches.length) {
			if (e.key === 'ArrowDown') {
				e.preventDefault();
				slashIndex = (slashIndex + 1) % slashMatches.length;
				return;
			}
			if (e.key === 'ArrowUp') {
				e.preventDefault();
				slashIndex = (slashIndex - 1 + slashMatches.length) % slashMatches.length;
				return;
			}
			if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.isComposing)) {
				e.preventDefault();
				const chosen = slashMatches[slashIndex] ?? slashMatches[0];
				if (chosen) pickSlashCommand(chosen.command);
				return;
			}
			if (e.key === 'Escape') {
				e.preventDefault();
				slashDismissed = true;
				return;
			}
		}
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
		}
	}

	async function openResumePicker() {
		if (!project) return;
		resumeLoading = true;
		resumeOpen = true;
		sendError = '';
		try {
			const res = await fetch(`/api/studio/chat?projectId=${project.id}`);
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'โหลดรายการแชตเดิมไม่สำเร็จ');
			resumeSessions = body.sessions ?? [];
		} catch (err) {
			sendError = err instanceof Error ? err.message : 'โหลดรายการแชตเดิมไม่สำเร็จ';
			resumeOpen = false;
		} finally {
			resumeLoading = false;
		}
	}

	/** @param {number} sessionId */
	async function resumeSession(sessionId) {
		if (!project || sending || working) return;
		sending = true;
		sendError = '';
		try {
			const res = await fetch('/api/studio/chat', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ projectId: project.id, resumeSessionId: sessionId })
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'สลับแชตไม่สำเร็จ');
			resumeOpen = false;
			live.job = null;
			await invalidateAll();
		} catch (err) {
			sendError = err instanceof Error ? err.message : 'สลับแชตไม่สำเร็จ';
		} finally {
			sending = false;
			input?.focus();
		}
	}

	async function stop() {
		if (!project || !working || stopping) return;
		stopping = true;
		sendError = '';
		try {
			const res = await fetch(`/api/studio/job?projectId=${project.id}`, { method: 'DELETE' });
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'หยุดการทำงานไม่สำเร็จ');
			live.job = body.job ?? { ...(live.job ?? {}), status: 'cancelled', statusText: 'หยุดการทำงานแล้ว' };
			await invalidateAll();
		} catch (err) {
			sendError = err instanceof Error ? err.message : 'หยุดการทำงานไม่สำเร็จ';
		} finally {
			stopping = false;
			input?.focus();
		}
	}
</script>

<section class="flex min-h-0 min-w-0 flex-1 flex-col">
	<div bind:this={scroller} class="min-h-0 flex-1 overflow-y-auto">
		<div class="mx-auto flex w-full max-w-2xl flex-col gap-5 px-4 py-6">
			{#if !project}
				<div class="pt-[6vh]">
					<h1 class="text-xl font-semibold text-gh-fg">อยากทำเรื่องอะไร</h1>
					<p class="mt-1.5 text-sm leading-relaxed text-gh-fg-muted">
						เล่าไอเดียสั้นๆ ประโยคเดียวก็พอ AI จะคิดเรื่อง ตัวละคร ฉาก เขียนบท และแตกช็อตให้ครบทุกตอน
						อยากแก้ตรงไหนค่อยบอกทีหลัง
					</p>
					{#if !aiReady}
						<div class="mt-5 rounded-md border border-gh-attention/40 bg-gh-attention/10 p-3 text-xs text-gh-fg">
							เชื่อมต่อบัญชี ChatGPT ก่อน เพื่อให้ AI เริ่มทำงานได้
							<a href={loginHref} class="gh-btn-primary mt-2 w-full py-2">เชื่อมต่อ ChatGPT</a>
						</div>
					{:else}
						<p class="mt-6 mb-2 text-[11px] font-medium text-gh-fg-subtle">หรือลองไอเดียนี้</p>
						<div class="grid gap-2">
							{#each STARTERS as idea (idea)}
								<button
									type="button"
									onclick={() => send({ text: idea })}
									disabled={sending}
									class="rounded-md border border-gh-border-muted bg-gh-subtle px-3 py-2.5 text-left text-xs leading-relaxed text-gh-fg-soft transition-colors hover:border-gh-border-hover hover:text-gh-fg disabled:opacity-50"
								>
									{idea}
								</button>
							{/each}
						</div>
					{/if}
				</div>
			{/if}

			{#each messages as m (m.id)}
				{#if m.role === 'user'}
					{@const long = m.content.length > LONG_MESSAGE}
					{@const items = messageAttachments(m)}
					{@const imgItems = items.filter((f) => f.kind === 'image')}
					{@const fileItems = items.filter((f) => f.kind !== 'image')}
					<div class="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
						{#if imgItems.length}
							<div class="flex flex-wrap justify-end gap-1.5">
								{#each imgItems as img (img.src)}
									<button type="button" onclick={() => (viewing = img.src)} class="overflow-hidden rounded-lg border border-gh-border-muted" aria-label="ดูรูปขนาดเต็ม">
										<img src={img.src} alt={img.name} loading="lazy" class="h-28 w-28 object-cover transition-opacity hover:opacity-90" />
									</button>
								{/each}
							</div>
						{/if}
						{#if fileItems.length}
							<div class="flex flex-wrap justify-end gap-1.5">
								{#each fileItems as f (f.src)}
									<a
										href={f.src}
										target="_blank"
										rel="noopener noreferrer"
										class="inline-flex max-w-60 items-center gap-2 rounded-lg border border-gh-border-muted bg-gh-subtle px-2.5 py-1.5 text-xs text-gh-fg transition-colors hover:border-gh-border-hover hover:bg-gh-elevated"
									>
										<Icon name="file-text" size={14} class="text-gh-accent-soft" />
										<span class="truncate">{f.name}</span>
										<span class="shrink-0 rounded bg-gh-elevated px-1 py-0.5 font-mono text-[10px] text-gh-fg-muted">
											{fileExtLabel(f.name)}
										</span>
									</a>
								{/each}
							</div>
						{/if}
						<div class="rounded-2xl rounded-br-sm bg-gh-accent-emphasis/25 px-3.5 py-2 text-sm whitespace-pre-wrap text-gh-fg">
							{long && !expanded[m.id] ? `${m.content.slice(0, LONG_MESSAGE)}…` : m.content}
							{#if long}
								<button type="button" onclick={() => (expanded[m.id] = !expanded[m.id])} class="mt-1 block text-xs text-gh-accent-soft hover:underline">
									{expanded[m.id] ? 'ย่อ' : 'อ่านทั้งหมด'}
								</button>
							{/if}
						</div>
					</div>
				{:else}
					{@const steps = stepsOf(m)}
					<article class="max-w-[92%]">
						<p class="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-gh-fg-muted">
							<Icon name="sparkles" size={13} class="text-gh-done" /> AI ผู้กำกับ
						</p>
						{#if steps.length}
							<div class="mb-1.5"><AiActivity timeline={steps} durationMs={m.meta?.duration_ms} /></div>
						{/if}
						<Markdown text={m.content} onImage={(src) => (viewing = src)} />
						{#if project && m === lastMessage && justFinished && episodes.length}
							<a href={`${base}/episodes`} class="gh-btn-accent mt-3">
								ดูตอนและช็อต <Icon name="arrow-right" size={13} />
							</a>
						{/if}
					</article>
				{/if}
			{/each}

			{#if working}
				<article class="max-w-[92%]" aria-live="polite" aria-busy="true">
					<p class="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-gh-fg-muted">
						<Icon name="sparkles" size={13} class="text-gh-done" /> AI ผู้กำกับ
					</p>
					<AiActivity
						timeline={liveSteps}
						live
						startedAt={job.startedAt}
						phase={job.phase ?? ''}
						activity={job.activity ?? ''}
						chars={job.chars ?? 0}
						lastChunkAt={job.lastChunkAt ?? 0}
						progress={episodes.length > 1 ? `เสร็จ ${episodesWithShots}/${episodes.length} ตอน` : ''}
					/>
					<div class="mt-1.5 flex flex-wrap items-center justify-between gap-2">
						<p class="text-[11px] text-gh-fg-subtle">ไปแท็บอื่นหรือปิดหน้านี้ได้ AI ยังทำงานต่อ</p>
						{#if project}
							<button
								type="button"
								onclick={stop}
								disabled={stopping}
								class="inline-flex cursor-pointer items-center gap-1 rounded-md border border-gh-danger/40 bg-gh-danger-emphasis/10 px-2 py-0.5 text-[11px] font-medium text-gh-danger transition-colors hover:border-gh-danger hover:bg-gh-danger-emphasis hover:text-white disabled:opacity-50"
							>
								<Icon name={stopping ? 'loader' : 'square'} size={10} class={stopping ? 'animate-spin' : ''} />
								{stopping ? 'กำลังหยุด...' : 'หยุดทำงาน'}
							</button>
						{/if}
					</div>
				</article>
			{:else if unanswered}
				{#if cancelled}
					<div role="status" class="rounded-md border border-gh-border bg-gh-subtle px-3 py-2.5 text-xs text-gh-fg">
						หยุดการทำงานของ AI แล้ว{job?.steps?.length ? ' · งานที่ทำเสร็จก่อนหน้าถูกบันทึกไว้แล้ว' : ''}
						<button type="button" class="gh-btn mt-2 w-full" onclick={() => send({ retry: true })} disabled={sending}>
							<Icon name="refresh" size={14} /> ทำต่อจากที่ค้างไว้
						</button>
					</div>
				{:else}
					<div role="alert" class="rounded-md border border-gh-danger/40 bg-gh-danger-emphasis/10 px-3 py-2.5 text-xs text-gh-fg">
						{#if failed && job.code === 'OAUTH_REQUIRED'}
							ต้องเชื่อมต่อ ChatGPT ใหม่ก่อน
							<a href={loginHref} class="gh-btn-primary mt-2 w-full py-2">เชื่อมต่อ ChatGPT</a>
						{:else}
							{failed ? `AI ทำงานไม่สำเร็จ: ${job.error}` : 'งานล่าสุดหยุดไปกลางคัน'}
							<button type="button" class="gh-btn mt-2 w-full" onclick={() => send({ retry: true })} disabled={sending}>
								<Icon name="refresh" size={14} /> ทำต่อจากที่ค้างไว้
							</button>
						{/if}
					</div>
				{/if}
			{/if}
		</div>
	</div>

	<div class="shrink-0 px-4 pb-4">
		<div class="mx-auto w-full max-w-2xl">
			{#if suggestions.length}
				<div class="mb-2 flex flex-wrap gap-1.5">
					{#each suggestions as s (s)}
						<button
							type="button"
							onclick={() => send({ text: s })}
							disabled={sending}
							class="rounded-full border border-gh-border px-3 py-1 text-xs text-gh-fg-soft transition-colors hover:border-gh-accent hover:text-gh-fg">{s}</button
						>
					{/each}
				</div>
			{/if}
			{#if sendError}
				<p role="alert" class="mb-2 text-xs text-gh-danger">{sendError}</p>
			{/if}
			{#if slashMatches.length}
				<div
					role="listbox"
					aria-label="เลือก Skill ด้วยคำสั่ง /"
					class="mb-2 overflow-hidden rounded-lg border border-gh-border bg-gh-elevated shadow-lg"
				>
					{#each slashMatches as item, i (item.command)}
						<button
							type="button"
							role="option"
							aria-selected={i === slashIndex}
							onclick={() => pickSlashCommand(item.command)}
							class="flex w-full items-baseline gap-2.5 px-3 py-2 text-left text-xs transition-colors {i === slashIndex
								? 'bg-gh-accent-emphasis/20 text-gh-fg'
								: 'text-gh-fg-soft hover:bg-gh-subtle'}"
						>
							<span class="shrink-0 font-mono font-semibold text-gh-accent-soft">{item.command}</span>
							<span class="shrink-0 font-medium text-gh-fg">{item.label}</span>
							<span class="min-w-0 flex-1 truncate text-[11px] text-gh-fg-muted">{item.description}</span>
						</button>
					{/each}
				</div>
			{/if}
			<form
				onsubmit={(e) => {
					e.preventDefault();
					send();
				}}
				ondragover={(e) => {
					if (e.dataTransfer?.types.includes('Files')) {
						e.preventDefault();
						dragging = true;
					}
				}}
				ondragleave={() => (dragging = false)}
				ondrop={(e) => {
					if (!e.dataTransfer?.files.length) return;
					e.preventDefault();
					dragging = false;
					addFiles(e.dataTransfer.files);
				}}
				class="rounded-xl border bg-gh-subtle p-2 transition-colors focus-within:border-gh-accent {dragging
					? 'border-gh-accent bg-gh-accent-emphasis/10'
					: 'border-gh-border'}"
			>
				{#if attachments.length}
					<ul class="mb-2 flex flex-wrap gap-2 px-1 pt-1" aria-label="ไฟล์ที่แนบ">
						{#each attachments as a (a.key)}
							<li class="relative">
								{#if a.kind === 'image' && a.preview}
									<button type="button" onclick={() => (viewing = a.src ?? a.preview ?? null)} aria-label="ดูรูปที่แนบ">
										<img src={a.preview} alt={a.name} class="h-16 w-16 rounded-md border object-cover {a.error ? 'border-gh-danger opacity-50' : 'border-gh-border-muted'} {a.src ? '' : 'opacity-60'}" />
									</button>
									{#if !a.src && !a.error}
										<span class="pointer-events-none absolute inset-0 flex items-center justify-center">
											<Icon name="loader" size={16} class="animate-spin text-gh-fg" />
										</span>
									{/if}
								{:else}
									<div
										class="flex h-16 max-w-52 items-center gap-2 rounded-md border px-2.5 py-2 {a.error
											? 'border-gh-danger/60 bg-gh-danger-emphasis/10'
											: 'border-gh-border-muted bg-gh-canvas'} {a.src || a.error ? '' : 'opacity-70'}"
										title={a.error || a.name}
									>
										<Icon
											name={!a.src && !a.error ? 'loader' : 'file-text'}
											size={16}
											class={!a.src && !a.error ? 'animate-spin text-gh-fg-muted' : a.error ? 'text-gh-danger' : 'text-gh-accent-soft'}
										/>
										<div class="min-w-0 flex-1">
											<p class="truncate text-xs font-medium text-gh-fg">{a.name}</p>
											<p class="truncate font-mono text-[10px] {a.error ? 'text-gh-danger' : 'text-gh-fg-subtle'}">
												{a.error ? 'อัปโหลดไม่สำเร็จ' : `${fileExtLabel(a.name)} · ${formatBytes(a.size)}`}
											</p>
										</div>
									</div>
								{/if}
								<button
									type="button"
									onclick={() => removeAttachment(a.key)}
									class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-gh-border bg-gh-elevated text-gh-fg-muted hover:text-gh-fg"
									aria-label={a.kind === 'image' ? 'เอารูปออก' : 'เอาไฟล์ออก'}
									title={a.error ?? (a.kind === 'image' ? 'เอารูปออก' : 'เอาไฟล์ออก')}
								>
									<Icon name="x" size={11} />
								</button>
							</li>
						{/each}
					</ul>
				{/if}
				<div class="flex items-end gap-1.5">
					<input
						bind:this={filePicker}
						type="file"
						accept={ACCEPT_FILES}
						multiple
						class="sr-only"
						tabindex="-1"
						onchange={(e) => {
							addFiles(e.currentTarget.files);
							e.currentTarget.value = '';
						}}
					/>
					<button
						type="button"
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-gh-fg-muted hover:bg-gh-elevated hover:text-gh-fg disabled:opacity-50"
						onclick={() => filePicker?.click()}
						disabled={working || !aiReady || attachments.length >= MAX_ATTACHMENTS}
						aria-label="แนบไฟล์"
						title="แนบรูปหรือเอกสาร (PDF, Word, Excel, PowerPoint, TXT, MD, CSV, SRT — หรือวาง / ลากมาใส่ได้)"
					>
						<Icon name="paperclip" size={16} />
					</button>
					<textarea
						bind:this={input}
						bind:value={draft}
						onkeydown={onKey}
						onpaste={onPaste}
						rows="1"
						disabled={working || !aiReady}
						placeholder={!aiReady
							? 'เชื่อมต่อ ChatGPT ก่อนเริ่มใช้งาน'
							: working
								? 'AI กำลังทำงาน รอสักครู่...'
								: project
									? 'อยากให้ปรับตรงไหน บอกได้เลย'
									: 'เล่าไอเดียเรื่องของคุณ...'}
						aria-label="ข้อความถึง AI ผู้กำกับ"
						class="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-1.5 text-sm text-gh-fg placeholder-gh-fg-subtle [field-sizing:content] focus:outline-none disabled:opacity-60"
					></textarea>
					{#if working && project}
						<button
							type="button"
							onclick={stop}
							disabled={stopping}
							class="gh-btn-danger h-9 shrink-0 px-3"
							aria-label="หยุดการทำงานของ AI"
						>
							<Icon name={stopping ? 'loader' : 'square'} size={13} class={stopping ? 'animate-spin' : ''} />
							<span>{stopping ? 'กำลังหยุด' : 'หยุด'}</span>
						</button>
					{:else}
						<button type="submit" class="gh-btn-accent h-9 px-3" disabled={!canSend} aria-label="ส่ง">
							<Icon name="arrow-right" size={16} />
						</button>
					{/if}
				</div>
			</form>
		</div>
	</div>
</section>

<ImageViewer src={viewing} onClose={() => (viewing = null)} />

<dialog
	bind:this={resumeDialog}
	onclose={() => (resumeOpen = false)}
	onclick={(e) => e.target === resumeDialog && (resumeOpen = false)}
	aria-label="เลือก Session แชตเดิม"
	class="m-auto w-[min(34rem,92vw)]"
>
	<div class="flex items-center gap-2 border-b border-gh-border-muted px-4 py-3">
		<p class="min-w-0 flex-1 truncate text-sm font-semibold text-gh-fg">เลือก Session แชตเดิม</p>
		<button type="button" class="gh-btn px-2" onclick={() => (resumeOpen = false)} aria-label="ปิด">
			<Icon name="x" size={14} />
		</button>
	</div>
	<div class="max-h-[65vh] overflow-y-auto p-3">
		{#if resumeLoading}
			<div class="flex items-center justify-center gap-2 py-8 text-xs text-gh-fg-muted">
				<Icon name="loader" size={14} class="animate-spin" /> กำลังโหลดประวัติแชต...
			</div>
		{:else if !resumeSessions.length}
			<p class="py-8 text-center text-xs text-gh-fg-muted">ยังไม่มี Session แชตก่อนหน้า (ใช้ /new เพื่อเก็บแชตปัจจุบันแล้วเริ่มใหม่)</p>
		{:else}
			<ul class="space-y-1.5">
				{#each resumeSessions as s (s.id)}
					<li>
						<button
							type="button"
							disabled={sending}
							onclick={() => resumeSession(s.id)}
							class="flex w-full cursor-pointer items-center justify-between gap-3 rounded-md border border-gh-border-muted bg-gh-canvas px-3 py-2.5 text-left transition-colors hover:border-gh-border-hover hover:bg-gh-subtle disabled:opacity-50"
						>
							<div class="min-w-0 flex-1">
								<p class="truncate text-xs font-medium text-gh-fg">{s.title}</p>
								<p class="mt-0.5 text-[11px] text-gh-fg-subtle">{s.message_count} ข้อความ · {s.created_at}</p>
							</div>
							<Icon name="arrow-right" size={13} class="shrink-0 text-gh-fg-muted" />
						</button>
					</li>
				{/each}
			</ul>
		{/if}
	</div>
</dialog>
