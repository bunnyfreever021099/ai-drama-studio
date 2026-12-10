<script>
	import { invalidateAll } from '$app/navigation';
	import { page } from '$app/state';
	import { setContext, untrack } from 'svelte';
	import Icon from '#lib/components/Icon.svelte';

	/**
	 * Every page of one story shares this header: the title and three tabs
	 * (แชต / ตอนและช็อต / รูปอ้างอิง). It also follows the background AI job so
	 * any tab shows fresh results while the AI works.
	 * @type {{ data: any, children: import('svelte').Snippet }}
	 */
	let { data, children } = $props();

	const POLL_MS = 1500;

	/** Live AI job state shared with the pages below. */
	const live = $state({ job: /** @type {any} */ (null) });
	setContext('studio-job', live);

	$effect(() => {
		live.job = data.job ?? null;
	});

	let working = $derived(live.job?.status === 'running');

	$effect(() => {
		const id = data.project.id;
		if (!working) return;
		let seenSteps = untrack(() => live.job?.steps?.length ?? 0);
		let stopped = false;
		const timer = setInterval(async () => {
			try {
				const res = await fetch(`/api/studio/job?projectId=${id}`);
				const body = await res.json();
				if (stopped) return;
				const next = body.job;
				live.job = next;
				const steps = next?.steps?.length ?? 0;
				if (!next || next.status !== 'running' || steps !== seenSteps) {
					seenSteps = steps;
					invalidateAll();
				}
			} catch {
				// network blip; next tick tries again
			}
		}, POLL_MS);
		return () => {
			stopped = true;
			clearInterval(timer);
		};
	});

	let base = $derived(`/studio/${data.project.id}`);
	let path = $derived(page.url.pathname);
	let episodes = $derived(/** @type {any[]} */ (data.episodes ?? []));
	let assets = $derived(/** @type {any[]} */ (data.assets ?? []));
	let pictured = $derived(assets.filter((a) => a.image_path).length);

	let tabs = $derived([
		{ href: base, label: 'แชต', icon: 'sparkles', note: '', active: path === base },
		{ href: `${base}/story`, label: 'เรื่อง', icon: 'film', note: '', active: path.startsWith(`${base}/story`) },
		{
			href: `${base}/episodes`,
			label: 'ตอนและช็อต',
			icon: 'grid',
			note: episodes.length ? `${episodes.length} ตอน` : '',
			active: path.startsWith(`${base}/episodes`)
		},
		{
			href: `${base}/pictures`,
			label: 'รูปอ้างอิง',
			icon: 'user',
			note: assets.length ? `${pictured}/${assets.length}` : '',
			active: path.startsWith(`${base}/pictures`)
		}
	]);
</script>

<header class="shrink-0 border-b border-gh-border-muted bg-gh-canvas-inset px-4 pt-3">
	<!-- Fixed height so the header never changes size between tabs. -->
	<div class="flex h-7 items-center gap-3">
		<h1 class="min-w-0 flex-1 truncate text-sm font-semibold text-gh-fg" title={data.project.title}>
			{data.project.title}
		</h1>
		{#if working}
			<a href={base} class="flex h-6 shrink-0 items-center gap-1.5 rounded-full border border-gh-done/40 px-2.5 text-[11px] text-gh-done-soft hover:bg-gh-done/10">
				<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-gh-done"></span>
				AI กำลังทำงาน
			</a>
		{/if}
	</div>
	<nav class="mt-1.5 flex h-9 items-stretch" aria-label="ส่วนของเรื่องนี้">
		{#each tabs as t (t.href)}
			<a
				href={t.href}
				aria-current={t.active ? 'page' : undefined}
				class="flex min-w-0 items-center gap-1.5 border-b-2 px-2 text-xs font-medium whitespace-nowrap transition-colors sm:px-3 {t.active
					? 'border-gh-tab-active text-gh-fg'
					: 'border-transparent text-gh-fg-muted hover:text-gh-fg'}"
			>
				<Icon name={t.icon} size={14} class="hidden sm:block" />
				{t.label}
				{#if t.note}<span class="gh-counter">{t.note}</span>{/if}
			</a>
		{/each}
	</nav>
</header>

<div class="flex min-h-0 flex-1 flex-col">
	{@render children()}
</div>
