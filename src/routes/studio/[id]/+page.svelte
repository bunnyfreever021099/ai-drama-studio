<script>
	import { getContext } from 'svelte';
	import ChatView from '#lib/components/ChatView.svelte';
	import Icon from '#lib/components/Icon.svelte';

	/**
	 * Chat tab. On wide screens a short overview sits beside the chat; every row in
	 * it opens the matching tab, so the overview never duplicates the work pages.
	 * @type {{ data: any }}
	 */
	let { data } = $props();

	const live = /** @type {{ job: any }} */ (getContext('studio-job'));

	let base = $derived(`/studio/${data.project.id}`);
	let episodes = $derived(/** @type {any[]} */ (data.episodes ?? []));
	let assets = $derived(/** @type {any[]} */ (data.assets ?? []));
	let pictured = $derived(assets.filter((a) => a.image_path).length);
	let workingEp = $derived(
		live.job?.status === 'running'
			? live.job?.episode?.number ?? Number(/EP (\d+)/.exec(live.job?.statusText ?? '')?.[1] ?? 0)
			: 0
	);
</script>

<svelte:head><title>แชต · {data.project.title}</title></svelte:head>

<div class="flex min-h-0 flex-1">
	<ChatView project={data.project} messages={data.messages} {episodes} />

	<aside class="hidden w-80 shrink-0 flex-col overflow-y-auto border-l border-gh-border-muted bg-gh-canvas-inset px-4 py-4 lg:flex xl:w-96" aria-label="ภาพรวมเรื่อง">
		<h2 class="text-xs font-semibold text-gh-fg-muted">ภาพรวม</h2>

		{#if episodes.length}
			<ul class="mt-2 space-y-1">
				{#each episodes as ep (ep.id)}
					{@const done = ep.shot_count && ep.completed_shot_count === ep.shot_count}
					<li>
						<a
							href={`${base}/episodes/${ep.id}`}
							class="flex items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-gh-subtle"
						>
							<span
								class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold {done
									? 'bg-gh-success-btn text-white'
									: ep.shot_count
										? 'bg-gh-accent-emphasis/30 text-gh-accent-soft'
										: 'bg-gh-elevated text-gh-fg-subtle'}"
							>
								{ep.episode_number}
							</span>
							<span class="min-w-0 flex-1">
								<span class="block truncate text-xs text-gh-fg">{ep.title}</span>
								<span class="block text-[10px] text-gh-fg-subtle">
									{#if workingEp === ep.episode_number}
										<span class="text-gh-done-soft">AI กำลังทำ...</span>
									{:else if ep.shot_count}
										{ep.shot_count} ช็อต · ทำแล้ว {ep.completed_shot_count}
									{:else}
										ยังไม่มีช็อต
									{/if}
								</span>
							</span>
							<Icon name="chevron-right" size={12} class="text-gh-fg-subtle" />
						</a>
					</li>
				{/each}
			</ul>
		{:else}
			<p class="mt-2 text-xs text-gh-fg-subtle">ตอนต่างๆ จะขึ้นตรงนี้เมื่อ AI เขียนบทเสร็จ</p>
		{/if}

		{#if assets.length}
			<a href={`${base}/pictures`} class="mt-4 flex items-center gap-2.5 rounded-md border border-gh-border-muted px-3 py-2.5 hover:border-gh-border-hover">
				<Icon name="user" size={16} class="text-gh-fg-muted" />
				<span class="min-w-0 flex-1">
					<span class="block text-xs text-gh-fg">รูปอ้างอิง</span>
					<span class="block text-[10px] text-gh-fg-subtle">มีรูปแล้ว {pictured} จาก {assets.length}</span>
				</span>
				<Icon name="chevron-right" size={12} class="text-gh-fg-subtle" />
			</a>
		{/if}
	</aside>
</div>
