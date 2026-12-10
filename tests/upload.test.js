import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	UploadValidationError,
	resolveUploadFile,
	saveUploadedImage
} from '#lib/server/uploads.js';

describe('Image Upload Validation & Serving Safety', () => {
	/** @type {string | null} */
	let tempDir = null;

	afterEach(async () => {
		if (tempDir) {
			await fs.rm(tempDir, { recursive: true, force: true });
			tempDir = null;
		}
	});

	it('rejects non-image MIME types like text/html and image/svg+xml', async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-upload-test-'));
		const htmlFile = new File(['<script>alert(1)</script>'], 'evil.html', {
			type: 'text/html'
		});
		const svgFile = new File(['<svg></svg>'], 'vector.svg', {
			type: 'image/svg+xml'
		});

		await expect(saveUploadedImage(htmlFile, tempDir)).rejects.toThrow(UploadValidationError);
		await expect(saveUploadedImage(svgFile, tempDir)).rejects.toThrow(UploadValidationError);
	});

	it('saves valid PNG bytes and resolves safe filenames cleanly', async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-upload-test-'));
		const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
		const pngFile = new File([pngHeader], 'sheet.png', { type: 'image/png' });

		const saved = await saveUploadedImage(pngFile, tempDir);
		expect(saved.image_path).toMatch(/^\/uploads\/\d+-[a-f0-9]+\.png$/);
		expect(saved.size).toBe(8);

		const resolved = resolveUploadFile(saved.filename, tempDir);
		expect(resolved).not.toBeNull();
		expect(resolved?.mimeType).toBe('image/png');

		const diskBytes = await fs.readFile(resolved.filePath);
		expect(Buffer.compare(diskBytes, Buffer.from(pngHeader))).toBe(0);
	});

	it('blocks path traversal and non-image extensions in resolveUploadFile', () => {
		expect(resolveUploadFile('../etc/passwd')).toBeNull();
		expect(resolveUploadFile('..\\secret.png')).toBeNull();
		expect(resolveUploadFile('nested/test.png')).toBeNull();
		expect(resolveUploadFile('script.html')).toBeNull();
		expect(resolveUploadFile('valid-sheet_1.webp')?.mimeType).toBe('image/webp');
	});
});
