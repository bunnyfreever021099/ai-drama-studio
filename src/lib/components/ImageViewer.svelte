<script>
	import Icon from '#lib/components/Icon.svelte';

	/**
	 * Full-size picture viewer. Opens when `src` is set; Esc, the close button or a
	 * click on the dark backdrop closes it.
	 * @type {{ src: string | null, onClose: () => void }}
	 */
	let { src, onClose } = $props();

	/** @type {HTMLDialogElement | null} */
	let dialog = $state(null);

	$effect(() => {
		if (!dialog) return;
		if (src && !dialog.open) dialog.showModal();
		if (!src && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	onclose={onClose}
	onclick={(e) => e.target === dialog && onClose()}
	aria-label="ดูรูปขนาดเต็ม"
	class="m-auto max-h-[92vh] max-w-[92vw] overflow-visible p-0 backdrop:bg-black/80"
	style="background: transparent; border: 0; box-shadow: none"
>
	{#if src}
		<img {src} alt="" class="max-h-[92vh] max-w-[92vw] rounded-lg object-contain" />
		<div class="absolute -top-2 -right-2 flex gap-1">
			<a href={src} target="_blank" rel="noopener" class="gh-btn px-2" aria-label="เปิดรูปในแท็บใหม่">
				<Icon name="maximize" size={14} />
			</a>
			<button type="button" class="gh-btn px-2" onclick={onClose} aria-label="ปิด">
				<Icon name="x" size={14} />
			</button>
		</div>
	{/if}
</dialog>
