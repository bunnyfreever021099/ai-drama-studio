<script>
	import Icon from '#lib/components/Icon.svelte';

	/**
	 * The AI's thinking and actions for one reply, shown the way AI chat apps
	 * show reasoning and tool calls: open and moving while the AI works, folded
	 * into one line ("ทำงาน 6 ขั้นตอน · 3:12 นาที") once it is done.
	 * @type {{
	 *   timeline: Array<{ kind: 'think' | 'tool', label: string, detail?: string, status: 'running' | 'done' | 'failed', startedAt?: number, endedAt?: number }>,
	 *   live?: boolean,
	 *   startedAt?: number,
	 *   durationMs?: number,
	 *   progress?: string
	 * }}
	 */
	let { timeline, live = false, startedAt, durationMs, progress = '' } = $props();

	const SHOW_WHILE_LIVE = 6;

	let open = $state(false);
	let showAll = $state(false);
	let openDetail = $state(/** @type {Record<number, boolean>} */ ({}));
	let now = $state(Date.now());

	$effect(() => {
		if (!live) return;
		const t = setInterval(() => (now = Date.now()), 1000);
		return () => clearInterval(t);
	});

	let expanded = $derived(live || open);
	let failedCount = $derived(timeline.filter((e) => e.status === 'failed').length);
	let elapsed = $derived(live ? now - (startedAt ?? now) : (durationMs ?? 0));
	let hidden = $derived(live && !showAll ? Math.max(0, timeline.length - SHOW_WHILE_LIVE) : 0);
	let visible = $derived(timeline.slice(hidden));

	/** @param {number} ms */
	function clock(ms) {
		const sec = Math.max(0, Math.round(ms / 1000));
		return sec < 60 ? `${sec} วิ` : `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} นาที`;
	}

	/** @param {any} e */
	function took(e) {
		if (!e.startedAt) return '';
		const end = e.endedAt ?? (e.status === 'running' ? now : e.startedAt);
		const ms = end - e.startedAt;
		return ms >= 1000 ? clock(ms) : '';
	}
</script>

<div class="text-xs">
	<!-- Summary line -->
	<button
		type="button"
		onclick={() => !live && (open = !open)}
		aria-expanded={expanded}
		disabled={live}
		class="group flex max-w-full items-center gap-1.5 rounded-md py-1 text-left text-gh-fg-muted transition-colors enabled:hover:text-gh-fg"
	>
		{#if live}
			<Icon name="loader" size={14} class="animate-spin text-gh-done" />
			<span class="ai-working truncate font-medium text-gh-fg">กำลังทำงาน</span>
			<span class="shrink-0 font-mono text-[11px] text-gh-fg-subtle">{clock(elapsed)}</span>
			{#if progress}<span class="shrink-0 text-[11px] text-gh-fg-subtle">· {progress}</span>{/if}
		{:else}
			<Icon name={failedCount ? 'alert-circle' : 'check-circle'} size={14} class={failedCount ? 'text-gh-attention' : 'text-gh-success'} />
			<span class="truncate">
				ทำงาน {timeline.length} ขั้นตอน{elapsed >= 1000 ? ` · ${clock(elapsed)}` : ''}{failedCount ? ` · ไม่สำเร็จ ${failedCount}` : ''}
			</span>
			<Icon name="chevron-right" size={12} class="shrink-0 transition-transform {open ? 'rotate-90' : ''}" />
		{/if}
	</button>

	<!-- Steps -->
	{#if expanded && timeline.length}
		<ol class="mt-1 ml-[7px] space-y-0.5 border-l border-gh-border-muted pl-3.5">
			{#if hidden}
				<li>
					<button type="button" class="py-1 text-[11px] text-gh-fg-subtle hover:text-gh-fg" onclick={() => (showAll = true)}>
						ดูอีก {hidden} ขั้นตอนก่อนหน้า
					</button>
				</li>
			{/if}
			{#each visible as e, i (i + hidden)}
				{@const idx = i + hidden}
				<li class="relative">
					<span class="absolute top-[7px] -left-[21px] flex h-3.5 w-3.5 items-center justify-center rounded-full bg-gh-canvas">
						{#if e.status === 'running'}
							<Icon name="loader" size={12} class="animate-spin text-gh-done" />
						{:else if e.status === 'failed'}
							<Icon name="alert-circle" size={12} class="text-gh-danger" />
						{:else if e.kind === 'think'}
							<Icon name="lightbulb" size={12} class="text-gh-done-soft" />
						{:else}
							<Icon name="check" size={12} class="text-gh-success" />
						{/if}
					</span>
					<button
						type="button"
						disabled={!e.detail}
						onclick={() => (openDetail[idx] = !openDetail[idx])}
						class="flex w-full items-baseline gap-2 py-1 text-left enabled:cursor-pointer"
					>
						<span class="min-w-0 flex-1 {e.status === 'running' ? 'font-medium text-gh-fg' : e.status === 'failed' ? 'text-gh-danger' : 'text-gh-fg-soft'}">
							{e.label}
						</span>
						<span class="shrink-0 font-mono text-[10px] text-gh-fg-subtle">{took(e)}</span>
					</button>
					{#if e.detail}
						<p
							class="mb-1 text-[11px] leading-relaxed whitespace-pre-wrap {e.kind === 'think'
								? 'text-gh-fg-muted italic'
								: 'text-gh-fg-subtle'} {openDetail[idx] ? '' : 'line-clamp-2'}"
						>
							{e.detail}
						</p>
					{/if}
				</li>
			{/each}
		</ol>
	{/if}
</div>

<style>
	/* Gentle fade on the "doing now" text so it reads as in progress. */
	.ai-working {
		animation: ai-working 1.8s ease-in-out infinite;
	}
	@keyframes ai-working {
		50% {
			opacity: 0.55;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.ai-working {
			animation: none;
		}
	}
</style>
