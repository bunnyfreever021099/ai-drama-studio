<script>
	import '../app.css';
	import { page } from '$app/state';
	import favicon from '#lib/assets/favicon.svg';

	/** Full-height app frame. The Studio layout below draws the sidebar and tabs. */
	/** @type {{ children: import('svelte').Snippet }} */
	let { children } = $props();

	let dismissed = $state(false);
	let authError = $derived(page.url.searchParams.get('auth_error'));
	let authConnected = $derived(page.url.searchParams.get('auth') === 'connected');
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
</svelte:head>

<div class="relative flex h-dvh flex-col overflow-hidden bg-gh-canvas text-gh-fg">
	{#if !dismissed && (authError || authConnected)}
		<div
			role={authError ? 'alert' : 'status'}
			class="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-1.5 text-xs {authError
				? 'border-gh-danger/50 bg-gh-danger-emphasis/15 text-gh-danger'
				: 'border-gh-success/50 bg-gh-success-btn/15 text-gh-success'}"
		>
			<span>{authError ? `เชื่อมต่อ ChatGPT ไม่สำเร็จ: ${authError}` : 'เชื่อมต่อ ChatGPT สำเร็จ พร้อมใช้งานแล้ว'}</span>
			<button type="button" onclick={() => (dismissed = true)} class="gh-btn px-2 py-0.5 text-[11px]">ปิด</button>
		</div>
	{/if}

	<main class="flex min-h-0 flex-1 flex-col">
		{@render children()}
	</main>
</div>
