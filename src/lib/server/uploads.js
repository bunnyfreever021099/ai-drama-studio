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
export const EXT_TO_MIME = {
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.jpeg': 'image/jpeg',
	'.webp': 'image/webp',
	'.gif': 'image/gif'
};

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
 * Validate and persist an uploaded image File/Blob to `static/uploads/`.
 * @param {File} file
 * @param {string} [uploadsDir]
 */
export async function saveUploadedImage(file, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (!file || typeof file.arrayBuffer !== 'function') {
		throw new UploadValidationError('ไม่พบไฟล์รูปภาพในคำขออัปโหลด');
	}

	const mimeType = String(file.type || '').toLowerCase();
	const ext = ALLOWED_MIME_TO_EXT[mimeType];
	if (!ext) {
		throw new UploadValidationError(
			`รองรับเฉพาะไฟล์รูปภาพ PNG, JPG, WEBP หรือ GIF เท่านั้น (ได้รับ ${mimeType || 'unknown'})`
		);
	}

	const size = Number(file.size ?? 0);
	if (size <= 0) {
		throw new UploadValidationError('ไฟล์รูปภาพมีขนาด 0 ไบต์');
	}
	if (size > MAX_UPLOAD_BYTES) {
		throw new UploadValidationError('ขนาดไฟล์รูปภาพต้องไม่เกิน 15 MB');
	}

	const bytes = Buffer.from(await file.arrayBuffer());
	if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
		throw new UploadValidationError('ขนาดไฟล์รูปภาพไม่ถูกต้อง');
	}

	await fs.mkdir(uploadsDir, { recursive: true });
	const filename = `${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
	const targetPath = path.join(uploadsDir, filename);
	await fs.writeFile(targetPath, bytes);

	return {
		image_path: `/uploads/${filename}`,
		filename,
		size: bytes.byteLength,
		mimeType
	};
}

/**
 * Resolve a safe uploaded filename inside uploadsDir, blocking path traversal & non-image files.
 * @param {string} filename
 * @param {string} [uploadsDir]
 * @returns {{ filePath: string, mimeType: string } | null}
 */
export function resolveUploadFile(filename, uploadsDir = DEFAULT_UPLOADS_DIR) {
	if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
		return null;
	}
	const ext = path.extname(filename).toLowerCase();
	const mimeType = EXT_TO_MIME[ext];
	if (!mimeType) {
		return null;
	}

	const resolvedDir = path.resolve(uploadsDir);
	const resolvedFile = path.resolve(resolvedDir, filename);
	if (!resolvedFile.startsWith(resolvedDir + path.sep)) {
		return null;
	}

	return { filePath: resolvedFile, mimeType };
}
