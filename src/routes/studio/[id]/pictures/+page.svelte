<script>
	import Icon from '#lib/components/Icon.svelte';
	import { copyToClipboard, startAssetImageDrag } from '#lib/utils/dragAsset.js';

	/**
	 * Reference pictures: attach one picture per character, outfit, set and prop so
	 * they look the same in every shot. Creating or rewriting characters happens in
	 * the chat; this page only handles pictures.
	 * @type {{ data: any }}
	 */
	let { data } = $props();

	/** @type {any[]} */
	let assets = $state([]);
	/** @type {Record<number, boolean>} */
	let uploading = $state({});
	/** @type {number | null} */
	let dragOver = $state(null);
	let copiedId = $state(/** @type {string | null} */ (null));
	let error = $state('');
	/** Character sheet prompts the AI is writing right now. @type {Record<number, boolean>} */
	let writing = $state({});
	let batch = $state(/** @type {{ done: number, total: number } | null} */ (null));
	/** @type {AbortController | null} */
	let sheetAbort = $state(null);
	/** Asset whose sheet prompt is open for reading. */
	let reading = $state(/** @type {any | null} */ (null));
	/** @type {HTMLDialogElement | null} */
	let readDialog = $state(null);

	$effect(() => {
		if (!readDialog) return;
		if (reading && !readDialog.open) readDialog.showModal();
		if (!reading && readDialog.open) readDialog.close();
	});

	$effect(() => {
		assets = data.assets ?? [];
	});

	let project = $derived(data.project);
	let withImage = $derived(assets.filter((a) => a.image_path).length);
	let people = $derived(assets.filter((a) => a.asset_type === 'character' || a.asset_type === 'outfit'));
	let missingSheets = $derived(people.filter((a) => !a.sheet_prompt));
	/** @param {any} a */
	const isPerson = (a) => a.asset_type === 'character' || a.asset_type === 'outfit';
	let groups = $derived([
		{
			title: 'ตัวละคร',
			hint: 'ใช้รูปหน้าตรงหรือรูปรวมหลายมุมของตัวละคร',
			items: assets.filter((a) => a.asset_type === 'character' || a.asset_type === 'outfit')
		},
		{ title: 'ฉาก', hint: 'ใช้รูปสถานที่เปล่าๆ ไม่มีคน', items: assets.filter((a) => a.asset_type === 'location') },
		{ title: 'ของประกอบฉาก', hint: 'ของสำคัญที่ต้องหน้าตาเหมือนเดิมทุกช็อต', items: assets.filter((a) => a.asset_type === 'prop') }
	]);

	/** @param {any} a */
	function displayName(a) {
		const name = a.tag_name.replace(/^@/, '');
		if (a.asset_type !== 'outfit') return name;
		const [who, outfit] = name.split(':');
		return `${who} · ชุด ${outfit ?? ''}`.trim();
	}

	/** @param {any} asset @param {string | null} imagePath */
	async function saveImage(asset, imagePath) {
		const res = await fetch(`/api/assets/${asset.id}`, {
			method: 'PATCH',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ image_path: imagePath })
		});
		const body = await res.json();
		if (!res.ok) throw new Error(body.error || 'บันทึกรูปไม่สำเร็จ');
		assets = assets.map((a) => (a.id === asset.id ? body.asset : a));
	}

	/** @param {any} asset @param {File | undefined | null} file */
	async function upload(asset, file) {
		if (!file) return;
		if (!file.type.startsWith('image/')) {
			error = 'ใช้ได้เฉพาะไฟล์รูปภาพ';
			return;
		}
		error = '';
		uploading[asset.id] = true;
		try {
			const fd = new FormData();
			fd.append('scope', 'image');
			fd.append('file', file);
			const res = await fetch('/api/upload', { method: 'POST', body: fd });
			const body = await res.json();
			if (!res.ok) throw new Error(body.error || 'อัปโหลดไม่สำเร็จ');
			await saveImage(asset, body.image_path);
		} catch (err) {
			error = err instanceof Error ? err.message : 'อัปโหลดไม่สำเร็จ';
		} finally {
			uploading[asset.id] = false;
		}
	}

	/** @param {any} asset */
	async function removeImage(asset) {
		if (!confirm(`เอารูปของ ${displayName(asset)} ออก?`)) return;
		try {
			await saveImage(asset, null);
		} catch (err) {
			error = err instanceof Error ? err.message : 'เอารูปออกไม่สำเร็จ';
		}
	}

	/** @param {string} text @param {string} key */
	async function copy(text, key) {
		if (await copyToClipboard(text)) {
			copiedId = key;
			setTimeout(() => copiedId === key && (copiedId = null), 1400);
		}
	}

	/** Ask the AI to write one character's reference-sheet prompt. @param {any} asset @param {AbortSignal} [signal] */
	async function writeSheet(asset, signal) {
		writing[asset.id] = true;
		error = '';
		try {
			const res = await fetch(`/api/assets/${asset.id}/sheet-prompt`, { method: 'POST', signal });
			const body = await res.json();
			if (!res.ok) {
				if (res.status === 499 || body.code === 'CANCELLED') return false;
				throw new Error(body.error || 'เขียน Prompt ไม่สำเร็จ');
			}
			assets = assets.map((a) => (a.id === asset.id ? body.asset : a));
			if (reading?.id === asset.id) reading = body.asset;
			return true;
		} catch (err) {
			if (err instanceof Error && err.name === 'AbortError') return false;
			error = `${displayName(asset)}: ${err instanceof Error ? err.message : 'เขียน Prompt ไม่สำเร็จ'}`;
			return false;
		} finally {
			writing[asset.id] = false;
		}
	}

	/** Write prompts for every character/outfit that has none, one at a time. */
	async function writeAllSheets() {
		if (batch) return;
		const todo = [...missingSheets];
		if (!todo.length) return;
		const controller = new AbortController();
		sheetAbort = controller;
		batch = { done: 0, total: todo.length };
		try {
			for (const a of todo) {
				if (controller.signal.aborted) break;
				await writeSheet(a, controller.signal);
				if (controller.signal.aborted) break;
				batch.done += 1;
			}
		} finally {
			if (sheetAbort === controller) sheetAbort = null;
			batch = null;
		}
	}

	function stopSheets() {
		sheetAbort?.abort();
	}

	/** @param {DragEvent} e @param {any} asset */
	function onDrop(e, asset) {
		e.preventDefault();
		dragOver = null;
		upload(asset, e.dataTransfer?.files?.[0]);
	}
</script>

<svelte:head><title>รูปอ้างอิง · {project.title}</title></svelte:head>

<div class="flex min-h-0 flex-1 flex-col">

	<div class="min-h-0 flex-1 overflow-y-auto">
		<div class="mx-auto w-full max-w-5xl px-4 py-5">
			<h2 class="text-lg font-semibold text-gh-fg">รูปอ้างอิง</h2>
			<p class="mt-1 max-w-2xl text-xs leading-relaxed text-gh-fg-muted">
				ใส่รูปให้ตัวละครและฉาก เพื่อให้หน้าตาเหมือนกันทุกช็อต ลากรูปจากหน้าจอเครื่อง หรือกดที่กรอบเพื่อเลือกรูป
				ถ้ายังไม่มีรูปตัวละคร ให้ AI เขียน Prompt ชีตตัวละคร (มุมหน้า ข้าง หลัง และหน้าใกล้) แล้วนำไปสร้างรูปในเครื่องมือสร้างภาพ
			</p>
			<p class="mt-3 text-xs text-gh-fg-muted">มีรูปแล้ว {withImage} จาก {assets.length}</p>
			<div class="mt-1 h-1.5 max-w-sm overflow-hidden rounded-full bg-gh-elevated">
				<div class="h-full rounded-full bg-gh-success transition-[width]" style="width: {assets.length ? (withImage / assets.length) * 100 : 0}%"></div>
			</div>

			{#if error}
				<p role="alert" class="mt-3 rounded-md border border-gh-danger/40 bg-gh-danger-emphasis/10 px-3 py-2 text-xs text-gh-danger">{error}</p>
			{/if}

			{#each groups as g (g.title)}
				{#if g.items.length}
					<section class="mt-7">
						<h2 class="text-sm font-semibold text-gh-fg">{g.title} <span class="font-normal text-gh-fg-subtle">({g.items.length})</span></h2>
						<div class="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
							<p class="flex-1 text-[11px] text-gh-fg-subtle">{g.hint}</p>
							{#if g.items.some(isPerson) && (missingSheets.length || batch)}
								{#if batch}
									<div class="flex items-center gap-1.5">
										<span class="gh-btn-accent px-2.5 py-1 text-[11px] opacity-80">
											<Icon name="loader" size={12} class="animate-spin" /> AI กำลังเขียน Prompt ชีต {batch.done}/{batch.total}
										</span>
										<button type="button" class="gh-btn-danger px-2.5 py-1 text-[11px]" onclick={stopSheets}>
											<Icon name="square" size={11} /> หยุด
										</button>
									</div>
								{:else}
									<button type="button" class="gh-btn-accent px-2.5 py-1 text-[11px]" onclick={writeAllSheets}>
										<Icon name="sparkles" size={12} /> เขียน Prompt ชีตให้ทุกตัวละคร ({missingSheets.length})
									</button>
								{/if}
							{/if}
						</div>
						<ul class="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5">
							{#each g.items as a (a.id)}
								<li class="flex flex-col overflow-hidden rounded-lg border border-gh-border-muted bg-gh-canvas">
									{#if a.image_path}
										<div class="group relative aspect-[4/3] bg-gh-subtle">
											<img
												src={a.image_path}
												alt={displayName(a)}
												draggable="true"
												ondragstart={(e) => startAssetImageDrag(e, a)}
												class="h-full w-full cursor-grab object-cover"
												title="ลากรูปนี้ไปวางในเครื่องมือสร้างภาพได้"
											/>
											<div class="absolute inset-x-0 bottom-0 flex gap-1 bg-gradient-to-t from-black/80 to-transparent p-2 pt-6">
												<label class="gh-btn relative flex-1 cursor-pointer px-2 py-1 text-[11px]">
													เปลี่ยนรูป
													<input type="file" accept="image/*" class="sr-only" onchange={(e) => upload(a, e.currentTarget.files?.[0])} />
												</label>
												<button type="button" class="gh-btn px-2 py-1" onclick={() => removeImage(a)} aria-label="เอารูปของ {displayName(a)} ออก">
													<Icon name="trash" size={12} />
												</button>
											</div>
										</div>
									{:else}
										<label
											class="relative flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-1.5 border-b border-dashed p-3 text-center text-[11px] transition-colors {dragOver === a.id
												? 'border-gh-accent bg-gh-accent-emphasis/15 text-gh-fg'
												: 'border-gh-border bg-gh-subtle text-gh-fg-muted hover:text-gh-fg'}"
											ondragover={(e) => {
												e.preventDefault();
												dragOver = a.id;
											}}
											ondragleave={() => (dragOver = null)}
											ondrop={(e) => onDrop(e, a)}
										>
											{#if uploading[a.id]}
												<span class="h-2 w-2 animate-pulse rounded-full bg-gh-done"></span>
												กำลังอัปโหลด...
											{:else}
												<Icon name="plus" size={18} />
												วางรูปที่นี่<br />หรือกดเพื่อเลือกรูป
											{/if}
											<input type="file" accept="image/*" class="sr-only" onchange={(e) => upload(a, e.currentTarget.files?.[0])} />
										</label>
									{/if}
									<div class="flex flex-1 flex-col p-2.5">
										<p class="text-xs font-semibold text-gh-fg">{displayName(a)}</p>
										<p class="mt-0.5 line-clamp-2 flex-1 text-[11px] text-gh-fg-muted" title={a.visual_desc}>{a.visual_desc}</p>
										{#if isPerson(a)}
											<div class="mt-2 flex flex-wrap items-center gap-1">
												{#if writing[a.id]}
													<span class="inline-flex items-center gap-1 text-[11px] text-gh-fg-muted">
														<Icon name="loader" size={12} class="animate-spin text-gh-done" /> AI กำลังเขียน Prompt ชีต...
													</span>
												{:else if a.sheet_prompt}
													<button
														type="button"
														onclick={() => copy(a.sheet_prompt, `sheet-${a.id}`)}
														class="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium {copiedId === `sheet-${a.id}`
															? 'bg-gh-success-btn text-white'
															: 'bg-gh-accent-emphasis/20 text-gh-accent-soft hover:bg-gh-accent-emphasis hover:text-white'}"
													>
														<Icon name={copiedId === `sheet-${a.id}` ? 'check' : 'copy'} size={12} />
														{copiedId === `sheet-${a.id}` ? 'คัดลอกแล้ว' : 'คัดลอก Prompt ชีต'}
													</button>
													<button type="button" class="rounded p-1 text-gh-fg-muted hover:bg-gh-elevated hover:text-gh-fg" onclick={() => (reading = a)} aria-label="อ่าน Prompt ชีตของ {displayName(a)}" title="อ่าน Prompt">
														<Icon name="maximize" size={12} />
													</button>
													<button type="button" class="rounded p-1 text-gh-fg-muted hover:bg-gh-elevated hover:text-gh-fg" onclick={() => writeSheet(a)} aria-label="ให้ AI เขียน Prompt ชีตของ {displayName(a)} ใหม่" title="เขียนใหม่">
														<Icon name="refresh" size={12} />
													</button>
												{:else}
													<button type="button" class="inline-flex items-center gap-1 text-[11px] text-gh-accent hover:underline" onclick={() => writeSheet(a)}>
														<Icon name="sparkles" size={12} /> ให้ AI เขียน Prompt ชีตตัวละคร
													</button>
												{/if}
											</div>
										{:else}
											<button
												type="button"
												onclick={() => copy(a.visual_desc, `desc-${a.id}`)}
												class="mt-2 inline-flex items-center gap-1 self-start text-[11px] {copiedId === `desc-${a.id}` ? 'text-gh-success' : 'text-gh-accent hover:underline'}"
											>
												<Icon name={copiedId === `desc-${a.id}` ? 'check' : 'copy'} size={12} />
												{copiedId === `desc-${a.id}` ? 'คัดลอกแล้ว' : 'คัดลอกคำบรรยาย'}
											</button>
										{/if}
									</div>
								</li>
							{/each}
						</ul>
					</section>
				{/if}
			{/each}

			<p class="mt-8 mb-10 text-[11px] text-gh-fg-subtle">
				อยากเพิ่ม ลบ หรือเปลี่ยนรายละเอียดตัวละคร บอก AI ในแท็บแชตได้เลย เช่น "เพิ่มตัวละครคุณยายของริน"
			</p>
		</div>
	</div>
</div>

<dialog
	bind:this={readDialog}
	onclose={() => (reading = null)}
	onclick={(e) => e.target === readDialog && (reading = null)}
	aria-label="Prompt ชีตตัวละคร"
	class="m-auto w-[min(42rem,92vw)]"
>
	{#if reading}
		<div class="flex items-center gap-2 border-b border-gh-border-muted px-4 py-3">
			<p class="min-w-0 flex-1 truncate text-sm font-semibold text-gh-fg">Prompt ชีตตัวละคร · {displayName(reading)}</p>
			<button type="button" class="gh-btn px-2" onclick={() => (reading = null)} aria-label="ปิด"><Icon name="x" size={14} /></button>
		</div>
		<pre class="max-h-[60vh] overflow-y-auto p-4 font-mono text-xs leading-relaxed whitespace-pre-wrap text-gh-fg-soft">{reading.sheet_prompt}</pre>
		<div class="flex justify-end gap-2 border-t border-gh-border-muted px-4 py-3">
			<button type="button" class="gh-btn" onclick={() => writeSheet(reading)} disabled={writing[reading.id]}>
				<Icon name={writing[reading.id] ? 'loader' : 'refresh'} size={13} class={writing[reading.id] ? 'animate-spin' : ''} /> เขียนใหม่
			</button>
			<button type="button" class="gh-btn-accent" onclick={() => copy(reading.sheet_prompt, `sheet-${reading.id}`)}>
				<Icon name={copiedId === `sheet-${reading.id}` ? 'check' : 'copy'} size={13} />
				{copiedId === `sheet-${reading.id}` ? 'คัดลอกแล้ว' : 'คัดลอก Prompt'}
			</button>
		</div>
	{/if}
</dialog>
