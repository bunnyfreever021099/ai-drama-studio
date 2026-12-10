<script>
	import Icon from '#lib/components/Icon.svelte';
	import { SHOT_STATUSES, shotStatus } from '#lib/labels.js';
	import { copyToClipboard, startAssetImageDrag } from '#lib/utils/dragAsset.js';

	/**
	 * One shot on the episode detail page. Closed, it is a single short row with the
	 * spoken line, the three copy buttons and the status, so a whole episode fits on
	 * about one screen. Open, it shows the full prompts, characters and fix tools.
	 * @type {{
	 *   shot: any,
	 *   assetsByTag: Map<string, any>,
	 *   open?: boolean,
	 *   busy?: 'safe' | 'custom' | null,
	 *   onToggle: () => void,
	 *   onUpdate: (patch: Record<string, any>) => Promise<void> | void,
	 *   onRewrite: (mode: 'safe_rewrite' | 'custom_edit', instruction?: string) => Promise<void> | void,
	 *   onDelete: () => void
	 * }}
	 */
	let { shot, assetsByTag, open = false, busy = null, onToggle, onUpdate, onRewrite, onDelete } = $props();

	const PROMPTS = /** @type {const} */ ([
		['image_prompt', 'ภาพ'],
		['video_prompt', 'วิดีโอ'],
		['audio_prompt', 'เสียง']
	]);

	let askOpen = $state(false);
	let instruction = $state('');
	let editing = $state(false);
	let copied = $state('');
	/** @type {Record<string, string>} */
	let form = $state({});

	let status = $derived(shotStatus(shot.status));
	let done = $derived(shot.status === 'completed');
	let people = $derived(
		(shot.used_tags ?? []).map((/** @type {string} */ t) => assetsByTag.get(t) ?? { tag_name: t })
	);

	/** @param {string} field */
	async function copy(field) {
		if (await copyToClipboard(shot[field])) {
			copied = field;
			setTimeout(() => copied === field && (copied = ''), 1400);
		}
	}

	function startEdit() {
		form = {
			dialogue: shot.dialogue ?? '',
			image_prompt: shot.image_prompt ?? '',
			video_prompt: shot.video_prompt ?? '',
			audio_prompt: shot.audio_prompt ?? ''
		};
		editing = true;
	}

	async function saveEdit() {
		await onUpdate({ ...form });
		editing = false;
	}

	async function sendAsk() {
		const text = instruction.trim();
		if (!text) return;
		await onRewrite('custom_edit', text);
		instruction = '';
		askOpen = false;
	}
</script>

{#snippet copyButton(/** @type {string} */ field, /** @type {string} */ label, /** @type {boolean} */ big)}
	<button
		type="button"
		onclick={() => copy(field)}
		title="คัดลอก Prompt {label}"
		class="inline-flex shrink-0 items-center gap-1 rounded-md font-medium transition-colors {big
			? 'px-2.5 py-1 text-xs'
			: 'px-2 py-1 text-[11px]'} {copied === field
			? 'bg-gh-success-btn text-white'
			: 'bg-gh-accent-emphasis/20 text-gh-accent-soft hover:bg-gh-accent-emphasis hover:text-white'}"
	>
		<Icon name={copied === field ? 'check' : 'copy'} size={12} />
		{copied === field ? 'คัดลอกแล้ว' : label}
	</button>
{/snippet}

<article
	id="shot-{shot.id}"
	class="scroll-mt-28 rounded-lg border bg-gh-canvas transition-colors {open
		? 'border-gh-accent/60'
		: done
			? 'border-gh-success/40'
			: 'border-gh-border-muted'}"
>
	<!-- Always-visible row -->
	<div class="flex items-center gap-2 px-3 py-2">
		<button
			type="button"
			onclick={onToggle}
			aria-expanded={open}
			aria-label="{open ? 'ย่อ' : 'เปิด'}ช็อต {shot.shot_order}"
			class="flex min-w-0 flex-1 items-center gap-2.5 text-left"
		>
			<span
				class="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold {done
					? 'bg-gh-success-btn text-white'
					: 'bg-gh-elevated text-gh-fg'}"
			>
				{#if done}<Icon name="check" size={13} />{:else}{shot.shot_order}{/if}
			</span>
			<span class="min-w-0 flex-1">
				<span class="block truncate text-sm {shot.dialogue ? 'text-gh-fg' : 'text-gh-fg-subtle'} {done ? 'opacity-60' : ''}">
					{shot.dialogue ? `"${shot.dialogue}"` : 'ไม่มีบทพูด'}
				</span>
				<span class="block text-[11px] text-gh-fg-subtle">
					{shot.estimated_duration} วิ{shot.is_extend ? ' · ต่อจากช็อตก่อน' : ''}{shot.is_lipsync ? ' · มีบทพูด' : ''}
				</span>
			</span>
		</button>

		{#if !open}
			<div class="hidden items-center gap-1 sm:flex">
				{#each PROMPTS as [field, label] (field)}
					{#if shot[field]}{@render copyButton(field, label, false)}{/if}
				{/each}
			</div>
		{/if}

		<select
			value={shot.status}
			aria-label="สถานะช็อต {shot.shot_order}"
			onchange={(e) => onUpdate({ status: e.currentTarget.value })}
			class="shrink-0 rounded-md border border-gh-border bg-gh-subtle py-1 pr-1 pl-2 text-[11px] focus:border-gh-accent focus:outline-none {status.text}"
		>
			{#each SHOT_STATUSES as s (s.value)}
				<option value={s.value}>{s.label}</option>
			{/each}
		</select>

		<button type="button" onclick={onToggle} class="shrink-0 rounded p-1 text-gh-fg-muted hover:bg-gh-elevated hover:text-gh-fg" aria-hidden="true" tabindex="-1">
			<Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
		</button>
	</div>

	{#if open}
		<div class="border-t border-gh-border-muted px-3.5 pt-3 pb-3">
			{#if editing}
				<div class="space-y-2.5">
					{#each [['dialogue', 'บทพูด (ภาษาไทย)'], ...PROMPTS.map(([f, l]) => [f, `Prompt ${l}`])] as [field, label] (field)}
						<label class="block text-[11px] font-medium text-gh-fg-muted">
							{label}
							<textarea
								bind:value={form[field]}
								rows={field === 'dialogue' ? 2 : 4}
								class="gh-input mt-1 font-mono text-xs leading-relaxed"
							></textarea>
						</label>
					{/each}
					<div class="flex justify-end gap-2">
						<button type="button" class="gh-btn" onclick={() => (editing = false)}>ยกเลิก</button>
						<button type="button" class="gh-btn-primary" onclick={saveEdit}>บันทึก</button>
					</div>
				</div>
			{:else}
				{#if people.length}
					<ul class="mb-3 flex flex-wrap gap-1.5" aria-label="ตัวละครและฉากในช็อตนี้">
						{#each people as p (p.tag_name)}
							<li
								draggable={Boolean(p.image_path)}
								ondragstart={(e) => startAssetImageDrag(e, p)}
								title={p.image_path ? 'ลากรูปนี้ไปวางในเครื่องมือสร้างภาพได้' : p.visual_desc ?? ''}
								class="flex items-center gap-1.5 rounded-full border border-gh-border-muted bg-gh-subtle py-0.5 pr-2.5 text-[11px] text-gh-fg-soft {p.image_path
									? 'cursor-grab pl-0.5'
									: 'pl-2.5'}"
							>
								{#if p.image_path}<img src={p.image_path} alt="" class="h-5 w-5 rounded-full object-cover" />{/if}
								{p.tag_name.replace(/^@/, '')}
							</li>
						{/each}
					</ul>
				{/if}

				<div class="space-y-2">
					{#each PROMPTS as [field, label] (field)}
						{#if shot[field]}
							<div class="rounded-md border border-gh-border-muted bg-gh-subtle p-2.5">
								<div class="mb-1.5 flex items-center">
									<span class="text-xs font-semibold text-gh-fg">Prompt {label}</span>
									<span class="ml-auto">{@render copyButton(field, 'คัดลอก', true)}</span>
								</div>
								<p class="font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-gh-fg-muted">{shot[field]}</p>
							</div>
						{/if}
					{/each}
				</div>

				{#if askOpen}
					<form
						class="mt-3 flex gap-2"
						onsubmit={(e) => {
							e.preventDefault();
							sendAsk();
						}}
					>
						<!-- svelte-ignore a11y_autofocus -->
						<input
							bind:value={instruction}
							autofocus
							placeholder="เช่น ให้โกรธกว่านี้, ถ่ายใกล้ขึ้น"
							aria-label="บอก AI ว่าจะแก้ช็อตนี้อย่างไร"
							class="gh-input text-xs"
						/>
						<button type="submit" class="gh-btn-accent shrink-0" disabled={!instruction.trim() || Boolean(busy)}>แก้เลย</button>
					</form>
				{/if}

				<div class="mt-3 flex flex-wrap items-center gap-1.5">
					{#if busy}
						<span class="flex items-center gap-2 text-xs text-gh-fg-muted">
							<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-gh-done"></span>
							{busy === 'safe' ? 'AI กำลังเกลา Prompt ให้ผ่าน...' : 'AI กำลังแก้ช็อตนี้...'}
						</span>
					{:else}
						<button type="button" class="gh-btn" onclick={() => (askOpen = !askOpen)}>
							<Icon name="sparkles" size={13} /> ให้ AI แก้
						</button>
						<button
							type="button"
							class="gh-btn"
							onclick={() => onRewrite('safe_rewrite')}
							title="ถ้าเครื่องมือสร้างวิดีโอปฏิเสธเพราะคำบางคำดูรุนแรง AI จะเขียนใหม่ให้ปลอดภัยแต่ได้ภาพเหมือนเดิม"
						>
							<Icon name="shield" size={13} /> สร้างวิดีโอไม่ผ่าน?
						</button>
						<button type="button" class="gh-btn" onclick={startEdit}>
							<Icon name="edit" size={13} /> แก้เอง
						</button>
						<button
							type="button"
							class="ml-auto rounded-md p-1.5 text-gh-fg-subtle hover:bg-gh-danger-emphasis/20 hover:text-gh-danger"
							onclick={onDelete}
							aria-label="ลบช็อต {shot.shot_order}"
							title="ลบช็อตนี้"
						>
							<Icon name="trash" size={14} />
						</button>
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</article>
