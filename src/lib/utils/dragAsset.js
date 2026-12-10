/**
 * Helpers for dragging reference images directly from AI Drama Studio into Google Flow
 * (supports browser file drop via DownloadURL + URL drop via text/uri-list).
 */

/**
 * Infer image MIME type from a file path extension.
 * @param {string} imagePath
 * @returns {string}
 */
export function inferImageMime(imagePath) {
	const lower = String(imagePath || '').toLowerCase();
	if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
	if (lower.endsWith('.webp')) return 'image/webp';
	if (lower.endsWith('.gif')) return 'image/gif';
	return 'image/png';
}

/**
 * Configure DataTransfer payload when dragging an Asset reference thumbnail/card.
 * @param {DragEvent} event
 * @param {{ tag_name: string, image_path?: string | null }} asset
 */
export function startAssetImageDrag(event, asset) {
	if (!event?.dataTransfer || !asset?.image_path) return;
	const absUrl = new URL(asset.image_path, window.location.origin).href;
	const filename = asset.image_path.split('/').pop() || `${asset.tag_name.replace(/^@/, '')}.png`;
	const mime = inferImageMime(asset.image_path);

	event.dataTransfer.effectAllowed = 'copy';
	event.dataTransfer.setData('text/uri-list', absUrl);
	event.dataTransfer.setData('text/plain', asset.tag_name || absUrl);
	// Chromium/Electron browser-to-browser file drag helper
	event.dataTransfer.setData('DownloadURL', `${mime}:${filename}:${absUrl}`);
}

/**
 * Copy text to clipboard with execCommand fallback for non-HTTPS local origins if needed.
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
	const value = String(text ?? '');
	if (!value) return false;
	try {
		if (navigator?.clipboard?.writeText) {
			await navigator.clipboard.writeText(value);
			return true;
		}
	} catch {
		// Fall back below
	}

	try {
		const textarea = document.createElement('textarea');
		textarea.value = value;
		textarea.style.position = 'fixed';
		textarea.style.opacity = '0';
		document.body.appendChild(textarea);
		textarea.select();
		const ok = document.execCommand('copy');
		textarea.remove();
		return ok;
	} catch {
		return false;
	}
}
