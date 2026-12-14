import { describe, expect, it, afterEach } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
	UploadValidationError,
	isImageUploadPath,
	resolveUploadFile,
	saveUploadedFile,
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
		expect(resolveUploadFile('brief.pdf')).toMatchObject({
			mimeType: 'application/pdf',
			ext: '.pdf',
			category: 'document'
		});
		expect(resolveUploadFile('notes.md')).toMatchObject({
			mimeType: 'text/markdown',
			ext: '.md',
			category: 'text'
		});
	});

	it('saveUploadedFile accepts documents and text/script files while keeping metadata & blocking unsafe types', async () => {
		tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'studio-upload-test-'));

		const pdf = new File([new Uint8Array([0x25, 0x50, 0x44, 0x46])], 'story-bible.pdf', {
			type: 'application/pdf'
		});
		const docx = new File(['PK'], 'outline.docx', {
			type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
		});
		const pptx = new File(['PK'], 'pitch.pptx', {
			type: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
		});
		const xlsx = new File(['PK'], 'schedule.xlsx', {
			type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
		});
		const txt = new File(['ฉากที่ 1'], 'draft.txt', { type: 'text/plain' });
		const mdNoMime = new File(['# Plot'], 'characters.md', { type: '' });
		const csvExcelMime = new File(['ep,title\n1,Pilot'], 'episodes.csv', {
			type: 'application/vnd.ms-excel'
		});
		const srt = new File(['1\n00:00:00,000 --> 00:00:02,000\nสวัสดี'], 'subs.srt', {
			type: 'application/octet-stream'
		});
		const jsonFile = new File(['{"arc":1}'], 'arc.json', { type: 'application/json' });

		const savedPdf = await saveUploadedFile(pdf, tempDir);
		expect(savedPdf).toMatchObject({
			name: 'story-bible.pdf',
			mimeType: 'application/pdf',
			kind: 'file',
			category: 'document'
		});
		expect(savedPdf.path).toMatch(/^\/uploads\/\d+-[a-f0-9]+\.pdf$/);

		expect((await saveUploadedFile(docx, tempDir)).category).toBe('document');
		expect((await saveUploadedFile(pptx, tempDir)).category).toBe('document');
		expect((await saveUploadedFile(xlsx, tempDir)).category).toBe('document');
		expect((await saveUploadedFile(txt, tempDir)).category).toBe('text');
		expect(await saveUploadedFile(mdNoMime, tempDir)).toMatchObject({
			name: 'characters.md',
			mimeType: 'text/markdown',
			kind: 'file',
			category: 'text'
		});
		expect(await saveUploadedFile(csvExcelMime, tempDir)).toMatchObject({
			mimeType: 'text/csv',
			category: 'text'
		});
		expect(await saveUploadedFile(srt, tempDir)).toMatchObject({
			mimeType: 'application/x-subrip',
			category: 'text'
		});
		expect(await saveUploadedFile(jsonFile, tempDir)).toMatchObject({
			mimeType: 'application/json',
			category: 'text'
		});

		const evilHtml = new File(['<script>alert(1)</script>'], 'page.html', { type: 'text/html' });
		const evilSvg = new File(['<svg></svg>'], 'pic.svg', { type: 'image/svg+xml' });
		const evilJs = new File(['alert(1)'], 'run.js', { type: 'application/javascript' });
		const spoofedPdf = new File(['fake'], 'fake.pdf', { type: 'image/png' });

		await expect(saveUploadedFile(evilHtml, tempDir)).rejects.toThrow(UploadValidationError);
		await expect(saveUploadedFile(evilSvg, tempDir)).rejects.toThrow(UploadValidationError);
		await expect(saveUploadedFile(evilJs, tempDir)).rejects.toThrow(UploadValidationError);
		await expect(saveUploadedFile(spoofedPdf, tempDir)).rejects.toThrow(UploadValidationError);

		expect(isImageUploadPath('/uploads/a.png')).toBe(true);
		expect(isImageUploadPath(savedPdf.path)).toBe(false);
		expect(isImageUploadPath('/uploads/../../etc/passwd')).toBe(false);
	});
});
