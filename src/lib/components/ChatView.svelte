<script>
	import { goto, invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { getContext, tick } from 'svelte';
	import AiActivity from '#lib/components/AiActivity.svelte';
	import Icon from '#lib/components/Icon.svelte';
	import ImageViewer from '#lib/components/ImageViewer.svelte';
	import Markdown from '#lib/components/Markdown.svelte';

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
	const MAX_IMAGES = 4;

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
	/** Pictures attached to the message being written. */
	let attachments = $state(/** @type {Array<{ key: number, preview: string, src?: string, error?: string }>} */ ([]));
	let dragging = $state(false);
	let viewing = $state(/** @type {string | null} */ (null));

	let job = $derived(live.job);
	let auth = $derived(page.data.authStatus ?? {});
	let aiReady = $derived(Boolean(auth.connected || auth.usingEnvApiKey));
	let loginHref = $derived(`/auth/login?returnTo=${encodeURIComponent(page.url.pathname)}`);
	let base = $derived(project ? `/studio/${project.id}` : '/studio');

	let working = $derived(job?.status === 'running');
	let failed = $derived(job?.status === 'error');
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
	let readyImages = $derived(attachments.filter((a) => a.src).map((a) => /** @type {string} */ (a.src)));
	let canSend = $derived(!sending && !working && !uploading && (Boolean(draft.trim()) || readyImages.length > 0));

	/** Steps for a saved reply: the recorded timeline, or older replies' plain step list. @param {any} m */
	function stepsOf(m) {
		if (m.meta?.timeline?.length) return m.meta.timeline;
		return (m.meta?.steps ?? []).map((/** @type {string} */ label) => ({ kind: 'tool', label, status: 'done' }));
	}

	/** Live steps; jobs started before the timeline existed only have a status line. */
	let liveSteps = $derived(
		job?.timeline?.length ? job.timeline : [{ kind: 'think', label: (job?.statusText ?? 'กำลังคิด').replace(/\.+$/, ''), status: 'running', startedAt: job?.startedAt }]
	);

	/** @param {FileList | File[] | null | undefined} files */
	async function addImages(files) {
		const list = [...(files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (list.length > MAX_IMAGES - attachments.length) sendError = `แนบรูปได้ครั้งละ ${MAX_IMAGES} รูป`;
		for (const file of list.slice(0, MAX_IMAGES - attachments.length)) {
			const key = Date.now() + Math.random();
			attachments.push({ key, preview: URL.createObjectURL(file) });
			try {
				const fd = new FormData();
				fd.append('file', file);
				const res = await fetch('/api/upload', { method: 'POST', body: fd });
				const body = await res.json();
				if (!res.ok) throw new Error(body.error || 'อัปโหลดไม่สำเร็จ');
				const a = attachments.find((x) => x.key === key);
				if (a) a.src = body.image_path;
			} catch (err) {
				const a = attachments.find((x) => x.key === key);
				if (a) a.error = err instanceof Error ? err.message : 'อัปโหลดไม่สำเร็จ';
			}
		}
	}

	/** @param {number} key */
	function removeImage(key) {
		const a = attachments.find((x) => x.key === key);
		if (a) URL.revokeObjectURL(a.preview);
		attachments = attachments.filter((x) => x.key !== key);
	}

	/** @param {ClipboardEvent} e */
	function onPaste(e) {
		const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/'));
		if (files.length) {
			e.preventDefault();
			addImages(files);
		}
	}

	$effect(() => {
		void messages.length;
		void job?.statusText;
		tick().then(() => scroller?.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' }));
	});

	/** @param {{ text?: string, retry?: boolean }} [opts] */
	async function send(opts = {}) {
		const text = (opts.text ?? draft).trim();
		const images = opts.text ? [] : readyImages;
		if ((!text && !images.length && !opts.retry) || sending || working || uploading) return;
		sending = true;
		sendError = '';
		try {
			const res = await fetch('/api/studio/chat', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					projectId: project?.id ?? null,
					message: text,
					images,
					retry: Boolean(opts.retry)
				})
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'ส่งข้อความไม่สำเร็จ');
			draft = '';
			if (images.length) {
				for (const a of attachments) URL.revokeObjectURL(a.preview);
				attachments = [];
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
		if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
			e.preventDefault();
			send();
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
					<div class="ml-auto flex max-w-[85%] flex-col items-end gap-1.5">
						{#if m.meta?.images?.length}
							<div class="flex flex-wrap justify-end gap-1.5">
								{#each m.meta.images as src (src)}
									<button type="button" onclick={() => (viewing = src)} class="overflow-hidden rounded-lg border border-gh-border-muted" aria-label="ดูรูปขนาดเต็ม">
										<img {src} alt="" loading="lazy" class="h-28 w-28 object-cover transition-opacity hover:opacity-90" />
									</button>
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
						progress={episodes.length > 1 ? `เสร็จ ${episodesWithShots}/${episodes.length} ตอน` : ''}
					/>
					<p class="mt-1.5 text-[11px] text-gh-fg-subtle">ไปแท็บอื่นหรือปิดหน้านี้ได้ AI ยังทำงานต่อ</p>
				</article>
			{:else if unanswered}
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
					addImages(e.dataTransfer.files);
				}}
				class="rounded-xl border bg-gh-subtle p-2 transition-colors focus-within:border-gh-accent {dragging
					? 'border-gh-accent bg-gh-accent-emphasis/10'
					: 'border-gh-border'}"
			>
				{#if attachments.length}
					<ul class="mb-2 flex flex-wrap gap-2 px-1 pt-1" aria-label="รูปที่แนบ">
						{#each attachments as a (a.key)}
							<li class="relative">
								<button type="button" onclick={() => (viewing = a.src ?? a.preview)} aria-label="ดูรูปที่แนบ">
									<img src={a.preview} alt="" class="h-16 w-16 rounded-md border object-cover {a.error ? 'border-gh-danger opacity-50' : 'border-gh-border-muted'} {a.src ? '' : 'opacity-60'}" />
								</button>
								{#if !a.src && !a.error}
									<span class="pointer-events-none absolute inset-0 flex items-center justify-center">
										<Icon name="loader" size={16} class="animate-spin text-gh-fg" />
									</span>
								{/if}
								<button
									type="button"
									onclick={() => removeImage(a.key)}
									class="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full border border-gh-border bg-gh-elevated text-gh-fg-muted hover:text-gh-fg"
									aria-label="เอารูปออก"
									title={a.error ?? 'เอารูปออก'}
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
						accept="image/*"
						multiple
						class="sr-only"
						tabindex="-1"
						onchange={(e) => {
							addImages(e.currentTarget.files);
							e.currentTarget.value = '';
						}}
					/>
					<button
						type="button"
						class="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-gh-fg-muted hover:bg-gh-elevated hover:text-gh-fg disabled:opacity-50"
						onclick={() => filePicker?.click()}
						disabled={working || !aiReady || attachments.length >= MAX_IMAGES}
						aria-label="แนบรูป"
						title="แนบรูป (หรือวาง / ลากรูปมาใส่ได้)"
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
					<button type="submit" class="gh-btn-accent h-9 px-3" disabled={!canSend} aria-label="ส่ง">
						<Icon name="arrow-right" size={16} />
					</button>
				</div>
			</form>
		</div>
	</div>
</section>

<ImageViewer src={viewing} onClose={() => (viewing = null)} />
