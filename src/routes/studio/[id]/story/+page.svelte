<script>
	import Icon from '#lib/components/Icon.svelte';
	import ImageViewer from '#lib/components/ImageViewer.svelte';
	import Markdown from '#lib/components/Markdown.svelte';

	/**
	 * "เรื่อง" tab: the story foundation written by the Series Showrunner skill:
	 * the Series Bible (story, characters, places, arc, secrets) and, per episode,
	 * its outline and the Continuity Notes handed to the next episode.
	 * @type {{ data: any }}
	 */
	let { data } = $props();

	let openNotes = $state(/** @type {Record<number, boolean>} */ ({}));
	let viewing = $state(/** @type {string | null} */ (null));

	let project = $derived(data.project);
	let episodes = $derived(/** @type {any[]} */ (data.episodes ?? []));
	let base = $derived(`/studio/${project.id}`);
	let hasFoundation = $derived(
		Boolean(String(project.bible_md ?? '').trim()) || episodes.some((ep) => ep.outline || ep.continuity_md)
	);
</script>

<svelte:head><title>เรื่อง · {project.title}</title></svelte:head>

<div class="min-h-0 flex-1 overflow-y-auto">
	<div class="mx-auto w-full max-w-3xl px-4 py-6">
		{#if !hasFoundation}
			<div class="rounded-lg border border-dashed border-gh-border p-6 text-center">
				<p class="text-sm text-gh-fg">เรื่องนี้ยังไม่มี Story Bible</p>
				<p class="mt-1 text-xs leading-relaxed text-gh-fg-muted">
					เรื่องที่เริ่มใหม่จากนี้ไป AI จะเขียน Series Bible, ตัวละคร, สถานที่, โครงทุกตอน และ Continuity Notes
					ไว้ให้ที่หน้านี้อัตโนมัติ
				</p>
				<a href={base} class="gh-btn-accent mt-3">ไปที่แชต</a>
			</div>
		{:else}
			{#if String(project.bible_md ?? '').trim()}
				<section aria-labelledby="bible-title">
					<h2 id="bible-title" class="text-lg font-semibold text-gh-fg">Story Bible</h2>
					<p class="mt-1 mb-4 text-xs text-gh-fg-muted">
						ข้อมูลหลักของเรื่องที่ AI ยึดเป็นหลักทุกครั้งที่เขียนตอนต่อหรือแก้ไข มีเฉลยและความลับของเรื่องรวมอยู่ด้วย
					</p>
					<div class="rounded-lg border border-gh-border-muted bg-gh-subtle p-4">
						<Markdown text={project.bible_md} onImage={(src) => (viewing = src)} />
					</div>
				</section>
			{/if}

			<section class="mt-8" aria-labelledby="episodes-title">
				<h2 id="episodes-title" class="text-lg font-semibold text-gh-fg">โครงแต่ละตอน</h2>
				<ol class="mt-3 space-y-3">
					{#each episodes as ep (ep.id)}
						<li class="rounded-lg border border-gh-border-muted bg-gh-canvas p-4">
							<div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
								<h3 class="min-w-0 flex-1 text-sm font-semibold text-gh-fg">EP {ep.episode_number}: {ep.title}</h3>
								<span class="text-[11px] text-gh-fg-subtle">
									{ep.raw_script ? 'มีบทแล้ว' : 'ยังไม่มีบท'} · {ep.shot_count ? `${ep.shot_count} ช็อต` : 'ยังไม่มีช็อต'}
								</span>
								<a href={`${base}/episodes/${ep.id}`} class="text-[11px] text-gh-accent hover:underline">ดูบทและช็อต</a>
							</div>
							{#if ep.outline}
								<div class="mt-2"><Markdown text={ep.outline} /></div>
							{/if}
							{#if ep.continuity_md}
								<button
									type="button"
									onclick={() => (openNotes[ep.id] = !openNotes[ep.id])}
									aria-expanded={Boolean(openNotes[ep.id])}
									class="mt-3 inline-flex items-center gap-1 text-[11px] font-medium text-gh-fg-muted hover:text-gh-fg"
								>
									<Icon name="chevron-right" size={12} class="transition-transform {openNotes[ep.id] ? 'rotate-90' : ''}" />
									Continuity Notes (ส่งต่อให้ตอนถัดไป)
								</button>
								{#if openNotes[ep.id]}
									<div class="mt-2 rounded-md border border-gh-border-muted bg-gh-subtle p-3">
										<Markdown text={ep.continuity_md} />
									</div>
								{/if}
							{/if}
						</li>
					{/each}
				</ol>
			</section>
		{/if}
	</div>
</div>

<ImageViewer src={viewing} onClose={() => (viewing = null)} />
