import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_UPLOADS_DIR = path.resolve(process.cwd(), 'static', 'uploads');
export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

/** @type {Record<string, string>} */
export const ALLOWED_MIME_TO_EXT = {
	'image/png': 'png',
	'image/jpeg': 'jpg',
	'image/jpg': 'jpg',
	'image/webp': 'webp',
	'image/gif': 'gif'
};

/** @type {Record<string, string>} */
export const IMAGE_EXT_TO_MIME = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif'
};

/** @type {Record<string, string>} */
export const DOCUMENT_EXT_TO_MIME = {
	'.pdf': 'application/pdf',
	'.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
	'.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
	'.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
};

/** @type {Record<string, string>} */
export const TEXT_EXT_TO_MIME = {
	'.txt': 'text/plain',
	'.md': 'text/markdown',
	'.markdown': 'text/markdown',
	'.csv': 'text/csv',
	'.tsv': 'text/tab-separated-values',
	'.json': 'application/json',
	'.srt': 'application/x-subrip',
	'.vtt': 'text/vtt',
	'.fountain': 'text/plain',
	'.yaml': 'text/yaml',
	'.yml': 'text/yaml',
	'.xml': 'application/xml'
};

/** @type {Record<string, string>} */
export const EXT_TO_MIME = {
	...IMAGE_EXT_TO_MIME,
	...DOCUMENT_EXT_TO_MIME,
	...TEXT_EXT_TO_MIME
};

/** @type {Record<string, string>} */
export const ALLOWED_ATTACHMENT_MIME_TO_EXT = {
	...ALLOWED_MIME_TO_EXT,
	'application/pdf': 'pdf',
	'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
	'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
	'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
	'text/plain': 'txt',
	'text/markdown': 'md',
	'text/x-markdown': 'md',
	'text/csv': 'csv',
	'text/tab-separated-values': 'tsv',
	'application/json': 'json',
	'text/json': 'json',
	'application/x-subrip': 'srt',
	'text/srt': 'srt',
	'text/vtt': 'vtt',
	'text/yaml': 'yaml',
	'application/x-yaml': 'yaml',
	'application/xml': 'xml',
	'text/xml': 'xml'
};

const BLOCKED_MIMES = new Set([
	'text/html',
	'application/xhtml+xml',
	'image/svg+xml',
	'text/javascript',
	'application/javascript',
	'application/x-javascript',
	'application/x-httpd-php',
	'application/x-sh',
	'application/x-msdownload',
	'application/x-executable'
]);

const BLOCKED_EXTS = new Set([
	'.html',
	'.htm',
	'.xhtml',
	'.svg',
	'.js',
	'.mjs',
	'.cjs',
	'.php',
	'.sh',
	'.bat',
	'.cmd',
	'.exe',
	'.dll'
]);

/**
 * @param {string} ext
 * @returns {'image' | 'document' | 'text' | null}
 */
function categoryForExt(ext) {
	if (IMAGE_EXT_TO_MIME[ext]) return 'image';
	if (DOCUMENT_EXT_TO_MIME[ext]) return 'document';
	if (TEXT_EXT_TO_MIME[ext]) return 'text';
	return null;
}

/**
 * Strip path traversal, control chars, and cap length for user-facing display filenames.
 * @param {unknown} rawName
 * @param {string} fallback
 */
export function sanitizeDisplayName(rawName, fallback) {
	const cleaned = path
		.basename(String(rawName ?? ''))
		.replace(/[\u0000-\u001f\u007f]/g, '')
		.trim()
		.slice(0, 160);
	return cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : fallback;
}

export class UploadValidationError extends Error {
	/**
	 * @param {string} message
	 * @param {number} [status]
	 */
	constructor(message, status = 400) {
		super(message);
		this.name = 'UploadValidationError';
		this.status = status;
	}
}

/**
 * Persist validated bytes with a collision-safe randomized filename inside `uploadsDir`.
 * @param {File} file
 * @param {string} ext
 * @param {string} uploadsDir
 * @param {{ emptySizeMsg: string, tooLargeMsg: string, invalidSizeMsg: string }} labels
 */
async function persistUploadedBytes(file, ext, uploadsDir, labels) {
	const size = Number(file.size ?? 0);
	if (size <= 0) {
		throw new UploadValidationError(labels.emptySizeMsg);
	}
	if (size > MAX_UPLOAD_BYTES) {
		throw new UploadValidationError(labels.tooLargeMsg);
	}

	const bytes = Buffer.from(await file.arrayBuffer());
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
		throw new UploadValidationError(labels.invalidSizeMsg);
	}

	await fs.mkdir(uploadsDir, { recursive: true });
	const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
	const targetPath = path.join(uploadsDir, filename);
	await fs.writeFile(targetPath, bytes);
	return { filename, byteLength: bytes.byteLength };
}

/**
 * Validate and persist an uploaded image File/Blob to `static/uploads/`.
 * @param {File} file
 * @param {string} [uploadsDir]
 */
export async function saveUploadedImage(file, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (!file || typeof file.arrayBuffer !== 'function') {
		throw new UploadValidationError('ไม่พบไฟล์รูปภาพในคำขออัปโหลด');
	}

	const mimeType = String(file.type || '').split(';')[0].trim().toLowerCase();
	const ext = ALLOWED_MIME_TO_EXT[mimeType];
	if (!ext) {
		throw new UploadValidationError(
			`รองรับเฉพาะไฟล์รูปภาพ PNG, JPG, WEBP หรือ GIF เท่านั้น (ได้รับ ${mimeType || 'unknown'})`
		);
	}

	const { filename, byteLength } = await persistUploadedBytes(file, ext, uploadsDir, {
		emptySizeMsg: 'ไฟล์รูปภาพมีขนาด 0 ไบต์',
		tooLargeMsg: 'ขนาดไฟล์รูปภาพต้องไม่เกิน 15 MB',
		invalidSizeMsg: 'ขนาดไฟล์รูปภาพไม่ถูกต้อง'
	});

	return {
		image_path: `/uploads/${filename}`,
		filename,
		size: byteLength,
		mimeType
	};
}

/**
 * Resolve extension cleanly for general chat attachments (images, documents, text/scripts),
 * preventing executable/HTML/SVG files and MIME/category spoofing.
 * @param {File} file
 * @returns {string}
 */
function resolveAttachmentExt(file) {
	const rawMime = String(file.type || '').split(';')[0].trim().toLowerCase();
	const nameExt = path.extname(String(file.name || '').trim()).toLowerCase();

	if (BLOCKED_MIMES.has(rawMime) || BLOCKED_EXTS.has(nameExt)) {
		throw new UploadValidationError(
			`ไม่รองรับไฟล์ชนิดนี้ (${nameExt || rawMime}) เพื่อความปลอดภัย`
		);
	}

	if (nameExt && EXT_TO_MIME[nameExt]) {
		const extCat = categoryForExt(nameExt);
		const mimeExt = ALLOWED_ATTACHMENT_MIME_TO_EXT[rawMime];
		const mimeCat = mimeExt ? categoryForExt(`.${mimeExt}`) : null;
		const allowedByMime =
			!rawMime ||
			rawMime === 'application/octet-stream' ||
			(rawMime === 'text/plain' && extCat === 'text') ||
			(rawMime === 'application/vnd.ms-excel' && nameExt === '.csv') ||
			(mimeCat !== null &&
				mimeCat === extCat &&
				(extCat !== 'document' || `.${mimeExt}` === nameExt));

		if (!allowedByMime) {
			throw new UploadValidationError(
				`ชนิดไฟล์ (${rawMime}) ไม่ตรงกับนามสกุล ${nameExt}`
			);
		}
		return nameExt.slice(1);
	}

	if (ALLOWED_ATTACHMENT_MIME_TO_EXT[rawMime]) {
		return ALLOWED_ATTACHMENT_MIME_TO_EXT[rawMime];
	}

	throw new UploadValidationError(
		'ไม่รองรับไฟล์ชนิดนี้ รองรับรูปภาพ (PNG, JPG, WEBP, GIF), เอกสาร (PDF, DOCX, PPTX, XLSX) และไฟล์ข้อความ/บท (TXT, MD, CSV, TSV, JSON, SRT, VTT, Fountain, YAML, XML)'
	);
}

/**
 * Validate and persist any supported studio chat attachment (image, document, text/script) to `static/uploads/`.
 * @param {File} file
 * @param {string} [uploadsDir]
 */
export async function saveUploadedFile(file, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (!file || typeof file.arrayBuffer !== 'function') {
		throw new UploadValidationError('ไม่พบไฟล์ในคำขออัปโหลด');
	}

	const ext = resolveAttachmentExt(file);
	const dotExt = `.${ext}`;
	const category = /** @type {'image' | 'document' | 'text'} */ (categoryForExt(dotExt));
	const canonicalMime = EXT_TO_MIME[dotExt];

	const { filename, byteLength } = await persistUploadedBytes(file, ext, uploadsDir, {
		emptySizeMsg: 'ไฟล์มีขนาด 0 ไบต์',
		tooLargeMsg: 'ขนาดไฟล์ต้องไม่เกิน 15 MB',
		invalidSizeMsg: 'ขนาดไฟล์ไม่ถูกต้อง'
	});

	return {
		path: `/uploads/${filename}`,
		image_path: `/uploads/${filename}`,
		filename,
		name: sanitizeDisplayName(file.name, filename),
		size: byteLength,
		mimeType: canonicalMime,
		kind: /** @type {'image' | 'file'} */ (category === 'image' ? 'image' : 'file'),
		category
	};
}

/**
 * Resolve a safe uploaded filename inside uploadsDir, blocking path traversal & unsupported files.
 * @param {string} filename
 * @param {string} [uploadsDir]
 * @returns {{ filePath: string, mimeType: string, ext: string, category: 'image' | 'document' | 'text' } | null}
 */
export function resolveUploadFile(filename, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
		return null;
	}
	const ext = path.extname(filename).toLowerCase();
	const mimeType = EXT_TO_MIME[ext];
	const category = categoryForExt(ext);
	if (!mimeType || !category) {
		return null;
	}

	const resolvedDir = path.resolve(uploadsDir);
	const resolvedFile = path.resolve(resolvedDir, filename);
	if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
		return null;
	}

	return { filePath: resolvedFile, mimeType, ext, category };
}

/**
 * Verify that an `/uploads/...` path points to an allowed image file.
 * @param {unknown} src
 * @param {string} [uploadsDir]
 */
export function isImageUploadPath(src, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (typeof src !== 'string' || !src.startsWith('/uploads/')) return false;
	const resolved = resolveUploadFile(src.slice('/uploads/'.length), uploadsDir);
	return resolved?.category === 'image';
}
