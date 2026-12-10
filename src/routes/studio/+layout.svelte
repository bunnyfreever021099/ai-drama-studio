<script>
	import { afterNavigate } from '$app/navigation';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';

	/**
	 * The one frame every Studio page lives in: your stories on the left, the
	 * current page on the right. It never changes, so there is no "back" to find.
	 * @type {{ children: import('svelte').Snippet }}
	 */
	let { children } = $props();

	let menuOpen = $state(false);
	afterNavigate(() => (menuOpen = false));

	let stories = $derived(/** @type {any[]} */ (page.data.projects ?? []));
	let currentId = $derived(Number(page.params.id) || null);
	let runningIds = $derived(new Set(/** @type {number[]} */ (page.data.runningProjectIds ?? [])));
	let auth = $derived(page.data.authStatus ?? {});
	let loginHref = $derived(`/auth/login?returnTo=${encodeURIComponent(page.url.pathname)}`);
</script>

<div class="flex min-h-0 flex-1">
	<aside
		class="{menuOpen ? 'fixed inset-y-0 left-0 z-40 flex shadow-2xl' : 'hidden'} w-64 shrink-0 flex-col border-r border-gh-border-muted bg-gh-canvas-inset md:static md:flex"
		aria-label="เรื่องของฉัน"
	>
		<a href="/studio" class="flex items-center gap-2 px-4 pt-4 pb-3 text-sm font-semibold text-gh-fg">
			<Icon name="film" size={16} /> AI Drama Studio
		</a>
		<div class="px-3">
			<a
				href="/studio"
				class="gh-btn w-full justify-start py-2 {page.url.pathname === '/studio' ? 'border-gh-border-hover' : ''}"
			>
				<Icon name="plus" size={14} /> เริ่มเรื่องใหม่
			</a>
		</div>
		<p class="mt-4 px-4 text-[11px] font-medium text-gh-fg-subtle">เรื่องของฉัน</p>
		<nav class="mt-1 min-h-0 flex-1 overflow-y-auto px-2 pb-3">
			{#each stories as s (s.id)}
				<a
					href={`/studio/${s.id}`}
					aria-current={currentId === s.id ? 'page' : undefined}
					class="flex items-center gap-2 rounded-md px-2 py-2 text-xs transition-colors {currentId === s.id
						? 'bg-gh-elevated font-medium text-gh-fg'
						: 'text-gh-fg-muted hover:bg-gh-subtle hover:text-gh-fg'}"
				>
					<span class="min-w-0 flex-1 truncate">{s.title}</span>
					{#if runningIds.has(s.id)}
						<span class="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-gh-done" title="AI กำลังทำงาน"></span>
					{/if}
				</a>
			{:else}
				<p class="px-2 py-2 text-[11px] text-gh-fg-subtle">ยังไม่มีเรื่อง</p>
			{/each}
		</nav>
		<a
			href="/studio/agents"
			aria-current={page.url.pathname === '/studio/agents' ? 'page' : undefined}
			class="mx-2 mb-2 flex items-center gap-2 rounded-md px-2 py-2 text-xs transition-colors {page.url.pathname === '/studio/agents'
				? 'bg-gh-elevated font-medium text-gh-fg'
				: 'text-gh-fg-muted hover:bg-gh-subtle hover:text-gh-fg'}"
		>
			<Icon name="box" size={14} /> เชื่อมต่อ AI Agent
		</a>
		<div class="border-t border-gh-border-muted p-3 text-[11px]">
			{#if auth.connected}
				<div class="flex items-center gap-2 text-gh-fg-muted">
					<span class="h-1.5 w-1.5 rounded-full bg-gh-success"></span>
					<span class="min-w-0 flex-1 truncate">เชื่อมต่อ ChatGPT แล้ว</span>
					<form method="POST" action="/auth/logout">
						<button type="submit" class="text-gh-fg-subtle hover:text-gh-fg">ออกจากระบบ</button>
					</form>
				</div>
			{:else if auth.usingEnvApiKey}
				<p class="text-gh-fg-muted">ใช้ API key จากเครื่องนี้</p>
			{:else}
				<a href={loginHref} class="gh-btn-primary w-full py-2">เชื่อมต่อ ChatGPT</a>
			{/if}
		</div>
	</aside>
	{#if menuOpen}
		<button type="button" class="fixed inset-0 z-30 bg-black/50 md:hidden" aria-label="ปิดเมนู" onclick={() => (menuOpen = false)}></button>
	{/if}

	<div class="flex min-w-0 flex-1 flex-col">
		<div class="flex shrink-0 items-center gap-2 border-b border-gh-border-muted bg-gh-canvas-inset px-3 py-2 md:hidden">
			<button type="button" class="gh-btn px-2" onclick={() => (menuOpen = true)} aria-label="เปิดรายการเรื่องของฉัน">
				<Icon name="grid" size={14} />
			</button>
			<span class="text-xs font-semibold text-gh-fg">AI Drama Studio</span>
		</div>
		{@render children()}
	</div>
</div>
