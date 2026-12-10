<script>
	import DOMPurify from 'dompurify';
	import { Marked } from 'marked';
	import { onMount } from 'svelte';

	/**
	 * Render AI-written Markdown safely. Output is sanitised with DOMPurify, which
	 * needs a browser DOM, so plain text shows first and the browser upgrades it. Clicking a picture calls `onImage` (for the full-size viewer).
	 * @type {{ text: string, onImage?: (src: string) => void }}
	 */
	let { text, onImage } = $props();

	const marked = new Marked({ gfm: true, breaks: true });

	// Sanitising needs the browser DOM: render plain text until mounted.
	let browser = $state(false);
	onMount(() => (browser = true));

	let html = $derived.by(() => {
		if (!browser) return '';
		const clean = DOMPurify.sanitize(/** @type {string} */ (marked.parse(text ?? '', { async: false })));
		// Links open outside the app; pictures get a pointer for the viewer.
		return clean
			.replaceAll('<a ', '<a target="_blank" rel="noopener noreferrer" ')
			.replaceAll('<img ', '<img loading="lazy" ');
	});

	/** @param {MouseEvent} e */
	function onClick(e) {
		const img = /** @type {HTMLElement} */ (e.target).closest('img');
		if (img && onImage) {
			e.preventDefault();
			onImage(/** @type {HTMLImageElement} */ (img).src);
		}
	}
</script>

{#if browser}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="md" onclick={onClick}>{@html html}</div>
{:else}
	<p class="text-sm leading-relaxed whitespace-pre-wrap text-gh-fg">{text}</p>
{/if}
