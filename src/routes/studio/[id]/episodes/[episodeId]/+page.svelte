<script>
	import { goto } from '$app/navigation';
	import { tick } from 'svelte';
	import { page } from '$app/state';
	import Icon from '#lib/components/Icon.svelte';
	import Markdown from '#lib/components/Markdown.svelte';
	import ShotCard from '#lib/components/ShotCard.svelte';
	import { shotStatus } from '#lib/labels.js';
	import { startAssetImageDrag } from '#lib/utils/dragAsset.js';
	import { downloadTextFile, generateSrt, generateVoiceScript } from '#lib/utils/exporters.js';
	import { normalizeDurationSeconds } from '#lib/utils/speechTimer.js';

	/**
	 * Episode detail page: everything needed to turn one episode into clips,
	 * shot by shot. Planning and big changes happen in the chat; this page is
	 * for copying prompts, tracking progress, small fixes and downloads.
	 * @type {{ data: any }}
	 */
	let { data } = $props();

	/** @type {any[]} */
	let shots = $state([]);
	let scriptOpen = $state(false);
	let guideOpen = $state(false);
	/** The one shot shown open; null shows every shot as a short row. */
	let openId = $state(/** @type {number | null} */ (null));
	/** @type {Record<number, 'safe' | 'custom' | null>} */
	let busy = $state({});
	let toast = $state(/** @type {{ text: string, kind: 'ok' | 'error', login?: boolean } | null} */ (null));

	$effect(() => {
		shots = data.shots ?? [];
		openId = null;
	});

	let project = $derived(data.project);
	let episode = $derived(data.episode);
	let episodes = $derived(/** @type {any[]} */ (data.episodes ?? []));
	let assetsByTag = $derived(new Map((data.assets ?? []).map((/** @type {any} */ a) => [a.tag_name, a])));
	let withImages = $derived((data.assets ?? []).filter((/** @type {any} */ a) => a.image_path));
	let epIndex = $derived(episodes.findIndex((ep) => ep.id === episode.id));
	let prevEp = $derived(epIndex > 0 ? episodes[epIndex - 1] : null);
	let nextEp = $derived(epIndex >= 0 && epIndex < episodes.length - 1 ? episodes[epIndex + 1] : null);
	let doneCount = $derived(shots.filter((s) => s.status === 'completed').length);
	let runtime = $derived(shots.reduce((n, s) => n + normalizeDurationSeconds(s.estimated_duration, 3), 0));
	let nextTodo = $derived(shots.find((s) => s.status !== 'completed') ?? null);

	/** Open one shot and bring it into view. @param {number | null} id */
	async function jumpTo(id) {
		openId = id;
		if (id === null) return;
		await tick();
		document.getElementById(`shot-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	let chatHref = $derived(`/studio/${project.id}`);
	let loginHref = $derived(`/auth/login?returnTo=${encodeURIComponent(page.url.pathname)}`);
	let fileBase = $derived(`EP${String(episode.episode_number).padStart(2, '0')}`);

	/** @param {string} text @param {'ok' | 'error'} [kind] @param {boolean} [login] */
	function notify(text, kind = 'ok', login = false) {
		toast = { text, kind, login };
		if (kind === 'ok') setTimeout(() => toast?.text === text && (toast = null), 2600);
	}

	/** @param {number} sec */
	function minutes(sec) {
		return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
	}

	/** @param {any} shot @param {Record<string, any>} patch */
	async function updateShot(shot, patch) {
		try {
			const res = await fetch(`/api/shots/${shot.id}`, {
				method: 'PATCH',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(patch)
			});
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'บันทึกไม่สำเร็จ');
			shots = shots.map((s) => (s.id === shot.id ? body.shot : s));
			if (!('status' in patch)) notify(`บันทึกช็อต ${shot.shot_order} แล้ว`);
			else if (patch.status === 'completed' && openId === shot.id) {
				// Finished the shot being worked on: move straight to the next one to do.
				const next = shots.find((s) => s.status !== 'completed' && s.shot_order > shot.shot_order) ?? nextTodo;
				jumpTo(next?.id ?? null);
			}
		} catch (err) {
			notify(err instanceof Error ? err.message : 'บันทึกไม่สำเร็จ', 'error');
		}
	}

	/** @param {any} shot @param {'safe_rewrite' | 'custom_edit'} mode @param {string} [instruction] */
	async function rewriteShot(shot, mode, instruction) {
		busy[shot.id] = mode === 'safe_rewrite' ? 'safe' : 'custom';
		try {
			const res = await fetch('/api/shots/rewrite', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					shotId: shot.id,
					mode,
					userInstruction: instruction
				})
			});
			const body = await res.json();
			if (!res.ok) {
				const login = res.status === 401 || body.code === 'OAUTH_REQUIRED';
				notify(login ? 'ต้องเชื่อมต่อ ChatGPT ก่อน' : body.error || 'AI แก้ไม่สำเร็จ', 'error', login);
				return;
			}
			shots = shots.map((s) => (s.id === shot.id ? body.shot : s));
			notify(body.rewrite_notes ? `แก้ช็อต ${shot.shot_order} แล้ว: ${body.rewrite_notes}` : `แก้ช็อต ${shot.shot_order} แล้ว`);
		} catch (err) {
			notify(err instanceof Error ? err.message : 'AI แก้ไม่สำเร็จ', 'error');
		} finally {
			busy[shot.id] = null;
		}
	}

	/** @param {any} shot */
	async function deleteShot(shot) {
		if (!confirm(`ลบช็อต ${shot.shot_order}? ลบแล้วกู้คืนไม่ได้`)) return;
		const res = await fetch(`/api/shots/${shot.id}`, { method: 'DELETE' });
		if (!res.ok) return notify('ลบไม่สำเร็จ', 'error');
		shots = shots.filter((s) => s.id !== shot.id);
		notify(`ลบช็อต ${shot.shot_order} แล้ว`);
	}

	function downloadSubtitles() {
		const srt = generateSrt(shots);
		if (!srt.trim()) return notify('ตอนนี้ไม่มีบทพูด เลยไม่มีซับไตเติล', 'error');
		downloadTextFile(`${fileBase}.srt`, srt);
		notify('ดาวน์โหลดซับไตเติลแล้ว');
	}

	function downloadVoiceScript() {
		const text = generateVoiceScript(shots, data.assets ?? [], {
			episodeNumber: episode.episode_number,
			episodeTitle: episode.title
		});
		downloadTextFile(`${fileBase}_บทพากย์.txt`, text);
		notify('ดาวน์โหลดบทพากย์แยกตามตัวละครแล้ว');
	}
</script>

<svelte:head><title>EP {episode.episode_number} · {project.title}</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col">

	<div class="min-h-0 flex-1 overflow-y-auto">
		<div class="mx-auto w-full max-w-3xl px-4 py-5">
			<!-- Episode title + switcher -->
			<div class="flex flex-wrap items-center gap-x-3 gap-y-2">
				<h2 class="min-w-0 basis-full text-lg font-semibold text-gh-fg sm:basis-auto sm:flex-1">EP {episode.episode_number}: {episode.title}</h2>
				<nav class="flex shrink-0 items-center gap-1" aria-label="เปลี่ยนตอน">
					<button
						type="button"
						class="gh-btn px-2"
						disabled={!prevEp}
						onclick={() => prevEp && goto(`/studio/${project.id}/episodes/${prevEp.id}`)}
						aria-label="ตอนก่อนหน้า"
					>
						<Icon name="chevron-left" size={14} />
					</button>
					<select
						value={String(episode.id)}
						onchange={(e) => goto(`/studio/${project.id}/episodes/${e.currentTarget.value}`)}
						aria-label="เลือกตอน"
						class="max-w-40 rounded-md border border-gh-border bg-gh-subtle px-2 py-1.5 text-xs text-gh-fg sm:max-w-60"
					>
						{#each episodes as ep (ep.id)}
							<option value={String(ep.id)}>EP {ep.episode_number}: {ep.title}{ep.shot_count ? '' : ' (ยังไม่มีช็อต)'}</option>
						{/each}
					</select>
					<button
						type="button"
						class="gh-btn px-2"
						disabled={!nextEp}
						onclick={() => nextEp && goto(`/studio/${project.id}/episodes/${nextEp.id}`)}
						aria-label="ตอนถัดไป"
					>
						<Icon name="chevron-right" size={14} />
					</button>
				</nav>
			</div>
			{#if shots.length}
				<p class="mt-1 text-xs text-gh-fg-muted">
					{shots.length} ช็อต · ยาวประมาณ {minutes(runtime)} นาที · เสร็จแล้ว {doneCount} จาก {shots.length} ช็อต
				</p>
				<div class="mt-2 h-1.5 overflow-hidden rounded-full bg-gh-elevated">
					<div class="h-full rounded-full bg-gh-success transition-[width]" style="width: {(doneCount / shots.length) * 100}%"></div>
				</div>
			{/if}

			<div class="mt-4 flex flex-wrap gap-2">
				{#if episode.raw_script}
					<button type="button" class="gh-btn" onclick={() => (scriptOpen = !scriptOpen)} aria-expanded={scriptOpen}>
						<Icon name={scriptOpen ? 'chevron-down' : 'chevron-right'} size={13} /> อ่านบทเต็ม
					</button>
				{/if}
				{#if shots.length}
					<button type="button" class="gh-btn" onclick={downloadSubtitles}>
						<Icon name="download" size={13} /> ซับไตเติล (.srt)
					</button>
					<button type="button" class="gh-btn" onclick={downloadVoiceScript}>
						<Icon name="download" size={13} /> บทพากย์ (.txt)
					</button>
				{/if}
			</div>

			{#if scriptOpen}
				<div class="mt-3 rounded-md border border-gh-border-muted bg-gh-subtle p-3.5">
					<Markdown text={episode.raw_script} />
				</div>
			{/if}

			{#if !shots.length}
				<div class="mt-6 rounded-lg border border-dashed border-gh-border p-6 text-center">
					<p class="text-sm text-gh-fg">ตอนนี้ยังไม่มีช็อต</p>
					<p class="mt-1 text-xs text-gh-fg-muted">ไปที่แท็บแชตแล้วบอก AI ว่า "ทำ EP {episode.episode_number} ต่อ"</p>
					<a href={chatHref} class="gh-btn-accent mt-3">ไปที่แชต</a>
				</div>
			{:else}
				<button
					type="button"
					onclick={() => (guideOpen = !guideOpen)}
					aria-expanded={guideOpen}
					class="mt-4 inline-flex items-center gap-1 text-[11px] text-gh-fg-muted hover:text-gh-fg"
				>
					<Icon name={guideOpen ? 'chevron-down' : 'chevron-right'} size={12} /> วิธีใช้หน้านี้
				</button>
				{#if guideOpen}
					<ol class="mt-1.5 list-decimal space-y-0.5 rounded-md border border-gh-border-muted bg-gh-subtle py-2.5 pr-3 pl-7 text-xs leading-relaxed text-gh-fg-muted">
						<li>กดปุ่ม <b class="text-gh-fg-soft">ภาพ</b> เพื่อคัดลอก Prompt ไปสร้างภาพแรก</li>
						<li>กดปุ่ม <b class="text-gh-fg-soft">วิดีโอ</b> เพื่อคัดลอก Prompt ไปสร้างวิดีโอจากภาพนั้น</li>
						<li>เปลี่ยนสถานะเป็น "เสร็จแล้ว" หน้านี้จะพาไปช็อตถัดไปให้เอง</li>
						<li>กดที่ช็อตเพื่อดู Prompt เต็ม หรือให้ AI แก้</li>
					</ol>
				{/if}

				{#if withImages.length}
					<section class="mt-4" aria-label="รูปอ้างอิง">
						<p class="mb-1.5 text-[11px] font-medium text-gh-fg-muted">รูปอ้างอิง (ลากไปวางในเครื่องมือสร้างภาพได้)</p>
						<ul class="flex flex-wrap gap-2">
							{#each withImages as a (a.id)}
								<li draggable="true" ondragstart={(e) => startAssetImageDrag(e, a)} class="w-16 shrink-0 cursor-grab text-center" title={a.visual_desc}>
									<img src={a.image_path} alt={a.tag_name} class="h-16 w-16 rounded-md border border-gh-border-muted object-cover" />
									<span class="mt-0.5 block truncate text-[10px] text-gh-fg-muted">{a.tag_name.replace(/^@/, '')}</span>
								</li>
							{/each}
						</ul>
					</section>
				{:else}
					<p class="mt-4 text-[11px] text-gh-fg-subtle">
						ยังไม่มีรูปอ้างอิงตัวละคร ถ้าใส่ไว้ ตัวละครจะหน้าตาเหมือนกันทุกช็อต
						<a href={`/studio/${project.id}/pictures`} class="text-gh-accent hover:underline">ใส่รูป</a>
					</p>
				{/if}

				<nav
					class="sticky top-0 z-10 -mx-4 mt-4 mb-2 border-b border-gh-border-muted bg-gh-canvas/95 px-4 py-2 backdrop-blur"
					aria-label="ไปยังช็อต"
				>
					<div class="flex items-center gap-2">
						<ol class="flex min-w-0 flex-1 flex-wrap gap-1">
							{#each shots as s (s.id)}
								<li>
									<button
										type="button"
										onclick={() => jumpTo(s.id)}
										aria-label="ไปช็อต {s.shot_order}"
										aria-current={openId === s.id ? 'true' : undefined}
										class="h-7 w-7 shrink-0 rounded-full text-[11px] font-semibold {shotStatus(s.status).chip} {openId === s.id
											? 'ring-2 ring-gh-accent ring-offset-1 ring-offset-gh-canvas'
											: ''}"
									>
										{s.shot_order}
									</button>
								</li>
							{/each}
						</ol>
						{#if nextTodo}
							<button type="button" class="gh-btn-accent shrink-0" onclick={() => jumpTo(nextTodo.id)}>
								ช็อตที่ต้องทำต่อ
							</button>
						{/if}
					</div>
				</nav>

				<div class="space-y-1.5 pb-16">
					{#each shots as shot (shot.id)}
						<ShotCard
							{shot}
							{assetsByTag}
							open={openId === shot.id}
							onToggle={() => (openId = openId === shot.id ? null : shot.id)}
							busy={busy[shot.id] ?? null}
							onUpdate={(patch) => updateShot(shot, patch)}
							onRewrite={(mode, text) => rewriteShot(shot, mode, text)}
							onDelete={() => deleteShot(shot)}
						/>
					{/each}
				</div>
			{/if}
		</div>
	</div>

	{#if toast}
		<div
			role={toast.kind === 'error' ? 'alert' : 'status'}
			class="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100%-2rem)] -translate-x-1/2 items-center gap-3 rounded-lg border px-4 py-2.5 text-xs shadow-lg {toast.kind === 'error'
				? 'border-gh-danger/50 bg-gh-toast-danger-bg text-gh-toast-danger-fg'
				: 'border-gh-success/50 bg-gh-toast-success-bg text-gh-toast-success-fg'}"
		>
			<span>{toast.text}</span>
			{#if toast.login}<a href={loginHref} class="font-semibold underline">เชื่อมต่อ ChatGPT</a>{/if}
			{#if toast.kind === 'error'}
				<button type="button" onclick={() => (toast = null)} aria-label="ปิด" class="opacity-70 hover:opacity-100">
					<Icon name="x" size={13} />
				</button>
			{/if}
		</div>
	{/if}
</div>
