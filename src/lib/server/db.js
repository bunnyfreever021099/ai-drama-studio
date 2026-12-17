import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
	estimateSpeechDuration,
	normalizeDurationSeconds
} from '#lib/utils/speechTimer.js';

/**
 * Default database path on disk.
 */
export const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'studio.db');

const DEFAULT_STYLE_PROMPT =
	'Vertical 9:16, 35mm cinematic film, moody dramatic lighting, sharp focus';

const VALID_ASSET_TYPES = new Set(['character', 'outfit', 'location', 'prop']);
const VALID_SHOT_STATUSES = new Set(['pending', 'keyframe_done', 'video_done', 'completed']);

/** @typedef {import('#lib/types.js').StudioDb} StudioDb */
/** @typedef {import('#lib/types.js').Project} Project */
/** @typedef {import('#lib/types.js').Asset} Asset */
/** @typedef {import('#lib/types.js').Episode} Episode */
/** @typedef {import('#lib/types.js').Shot} Shot */

/** @type {StudioDb | null} */
let singletonDb = null;

/**
 * Initialize SQLite schema and required PRAGMAs.
 * @param {string} [dbPath]
 * @returns {StudioDb}
 */
export function createDatabase(dbPath = DEFAULT_DB_PATH) {
	if (dbPath !== ':memory:') {
		fs.mkdirSync(path.dirname(dbPath), { recursive: true });
	}

	const db = new Database(dbPath);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');

	db.exec(`
		-- 1. ChatGPT OAuth single-row session
		CREATE TABLE IF NOT EXISTS oauth_session (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			client_id TEXT NOT NULL DEFAULT 'dynamic_agent_client',
			host_id TEXT NOT NULL,
			access_token TEXT,
			refresh_token TEXT,
			expires_at INTEGER,
			user_email TEXT,
			has_plan_scope INTEGER DEFAULT 0
		);

		-- 2. Projects / Vertical Drama Series
		CREATE TABLE IF NOT EXISTS projects (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			title TEXT NOT NULL,
			aspect_ratio TEXT NOT NULL DEFAULT '9:16',
			global_style_prompt TEXT NOT NULL DEFAULT '${DEFAULT_STYLE_PROMPT}',
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP
		);

		-- 3. Asset Bible (Characters, Outfits, Props, Locations)
		CREATE TABLE IF NOT EXISTS assets (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			project_id INTEGER NOT NULL,
			asset_type TEXT CHECK(asset_type IN ('character', 'outfit', 'location', 'prop')) NOT NULL,
			parent_asset_id INTEGER,
			tag_name TEXT NOT NULL,
			visual_desc TEXT NOT NULL,
			voice_desc TEXT,
			image_path TEXT,
			UNIQUE(project_id, tag_name),
			FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
			FOREIGN KEY (parent_asset_id) REFERENCES assets(id) ON DELETE CASCADE
		);

		-- 4. Episodes
		CREATE TABLE IF NOT EXISTS episodes (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			project_id INTEGER NOT NULL,
			episode_number INTEGER NOT NULL,
			title TEXT,
			raw_script TEXT,
			scene_lighting_override TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
		);

		-- 5. Shots & Generated Prompts
		CREATE TABLE IF NOT EXISTS shots (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			episode_id INTEGER NOT NULL,
			shot_order INTEGER NOT NULL,
			shot_size TEXT NOT NULL,
			used_tags TEXT NOT NULL DEFAULT '[]',
			dialogue TEXT,
			estimated_duration INTEGER DEFAULT 3,
			image_prompt TEXT,
			video_prompt TEXT NOT NULL,
			audio_prompt TEXT,
			is_extend INTEGER DEFAULT 0,
			is_lipsync INTEGER DEFAULT 0,
			status TEXT CHECK(status IN ('pending', 'keyframe_done', 'video_done', 'completed')) DEFAULT 'pending',
			FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
		);

		-- 6. 4-Stage Agent Chat Threads
		CREATE TABLE IF NOT EXISTS agent_threads (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			episode_id INTEGER NOT NULL,
			stage INTEGER CHECK(stage IN (1, 2, 3, 4)) NOT NULL,
			title TEXT NOT NULL,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(episode_id, stage),
			FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
		);

		-- 7. 4-Stage Agent Messages
		CREATE TABLE IF NOT EXISTS agent_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			thread_id INTEGER NOT NULL,
			role TEXT CHECK(role IN ('user', 'assistant')) NOT NULL,
			content TEXT NOT NULL,
			artifact_snapshot TEXT,
			model TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (thread_id) REFERENCES agent_threads(id) ON DELETE CASCADE
		);

		-- 8. 4-Stage Structured JSON Artifacts
		CREATE TABLE IF NOT EXISTS stage_artifacts (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			episode_id INTEGER NOT NULL,
			stage INTEGER CHECK(stage IN (1, 2, 3, 4)) NOT NULL,
			artifact_json TEXT NOT NULL,
			version INTEGER NOT NULL DEFAULT 1,
			updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			UNIQUE(episode_id, stage),
			FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
		);

		-- 9. Unified AI Director Conversation Thread
		CREATE TABLE IF NOT EXISTS director_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			episode_id INTEGER NOT NULL,
			role TEXT CHECK(role IN ('user', 'assistant')) NOT NULL,
			content TEXT NOT NULL,
			action_type TEXT,
			meta_json TEXT,
			model TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
		);

		-- 10. Chat-first Studio conversation (one thread per project)
		CREATE TABLE IF NOT EXISTS project_messages (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			project_id INTEGER NOT NULL,
			role TEXT CHECK(role IN ('user', 'assistant')) NOT NULL,
			content TEXT NOT NULL,
			meta_json TEXT,
			model TEXT,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
		);

		-- 11. Archived chat sessions per project (for /new and /resume)
		CREATE TABLE IF NOT EXISTS project_chat_sessions (
			id INTEGER PRIMARY KEY AUTOINCREMENT,
			project_id INTEGER NOT NULL,
			title TEXT NOT NULL,
			messages_json TEXT NOT NULL,
			message_count INTEGER NOT NULL DEFAULT 0,
			created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
			FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
		);
	`);

	migrateAssetsTableForProps(db);
	migrateIntegerShotDurations(db);
	migrateStoryFoundationColumns(db);

	return db;
}

/**
 * Rebuild legacy `assets` tables lacking `'prop'` in their CHECK constraint without losing rows.
 * Foreign keys must be toggled outside the transaction.
 * @param {StudioDb} db
 */
function migrateAssetsTableForProps(db) {
	const table = db
		.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'")
		.get();
	if (!table?.sql || table.sql.includes("'prop'")) {
		return;
	}

	db.pragma('foreign_keys = OFF');
	try {
		db.transaction(() => {
			db.exec(`
				CREATE TABLE assets_new (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					project_id INTEGER NOT NULL,
					asset_type TEXT CHECK(asset_type IN ('character', 'outfit', 'location', 'prop')) NOT NULL,
					parent_asset_id INTEGER,
					tag_name TEXT NOT NULL,
					visual_desc TEXT NOT NULL,
					voice_desc TEXT,
					image_path TEXT,
					UNIQUE(project_id, tag_name),
					FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
					FOREIGN KEY (parent_asset_id) REFERENCES assets(id) ON DELETE CASCADE
				);
				INSERT INTO assets_new (id, project_id, asset_type, parent_asset_id, tag_name, visual_desc, voice_desc, image_path)
				SELECT id, project_id, asset_type, parent_asset_id, tag_name, visual_desc, voice_desc, image_path FROM assets;
				DROP TABLE assets;
				ALTER TABLE assets_new RENAME TO assets;
			`);
		})();
	} finally {
		db.pragma('foreign_keys = ON');
	}
}

/**
 * Add the columns that hold the Series Showrunner's story foundation (the
 * project's Bible, each episode's outline and Continuity Notes) and each
 * character's reference-sheet prompt.
 * @param {StudioDb} db
 */
function migrateStoryFoundationColumns(db) {
	/** @param {string} table */
	const columns = (table) =>
		new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((/** @type {any} */ c) => c.name));
	if (!columns('projects').has('bible_md')) db.exec('ALTER TABLE projects ADD COLUMN bible_md TEXT');
	if (!columns('assets').has('sheet_prompt')) db.exec('ALTER TABLE assets ADD COLUMN sheet_prompt TEXT');
	const ep = columns('episodes');
	if (!ep.has('outline')) db.exec('ALTER TABLE episodes ADD COLUMN outline TEXT');
	if (!ep.has('continuity_md')) db.exec('ALTER TABLE episodes ADD COLUMN continuity_md TEXT');
	if (!ep.has('storyboard_images_json')) db.exec('ALTER TABLE episodes ADD COLUMN storyboard_images_json TEXT');
}

/**
 * Normalize any legacy fractional or non-positive shot durations to whole integer seconds (>= 1).
 * @param {StudioDb} db
 */
function migrateIntegerShotDurations(db) {
	db.prepare(
		`UPDATE shots
		 SET estimated_duration = MAX(1, CAST(ROUND(COALESCE(estimated_duration, 3)) AS INTEGER))
		 WHERE estimated_duration IS NULL
		    OR estimated_duration != ROUND(estimated_duration)
		    OR estimated_duration < 1`
	).run();
}

/**
 * Get the shared singleton database instance.
 * @returns {StudioDb}
 */
export function getDb() {
	if (!singletonDb) {
		singletonDb = createDatabase(DEFAULT_DB_PATH);
	}
	return singletonDb;
}

/**
 * Ensure asset tag names always start with '@' and have no whitespace.
 * @param {string} rawTag
 * @returns {string}
 */
export function normalizeTagName(rawTag) {
	const cleaned = String(rawTag ?? '')
		.trim()
		.replace(/\s+/g, '_');
	if (!cleaned) {
		throw new Error('Tag name cannot be empty');
	}
	const withPrefix = cleaned.startsWith('@') ? cleaned : `@${cleaned}`;
	if (withPrefix.length < 2) {
		throw new Error('Tag name must include at least one character after @');
	}
	return withPrefix;
}

/**
 * Safely parse JSON array stored in shots.used_tags.
 * @param {string | string[] | null | undefined} raw
 * @returns {string[]}
 */
export function parseUsedTags(raw) {
	if (Array.isArray(raw)) {
		return raw.map((item) => String(item).trim()).filter(Boolean);
	}
	if (typeof raw !== 'string' || !raw.trim()) {
		return [];
	}
	try {
		const parsed = JSON.parse(raw);
		if (Array.isArray(parsed)) {
			return parsed.map((item) => String(item).trim()).filter(Boolean);
		}
		return [];
	} catch {
		return [];
	}
}

/**
 * Hydrate a database shot row into an application object.
 * @param {any} row
 * @returns {any}
 */
export function hydrateShot(row) {
	if (!row) return null;
	return {
		...row,
		used_tags: parseUsedTags(row.used_tags),
		is_extend: Boolean(row.is_extend),
		is_lipsync: Boolean(row.is_lipsync),
		estimated_duration: normalizeDurationSeconds(row.estimated_duration, 3)
	};
}

// ============================================================================
// OAuth Session Helpers
// ============================================================================

/**
 * Get the single oauth_session row, creating it with a stable `urn:uuid:...` host_id if missing
 * (and migrating any legacy bare UUID host_id to URN format).
 * @param {StudioDb} [db]
 */
export function getOrCreateOAuthSession(db = getDb()) {
	let row = db.prepare('SELECT * FROM oauth_session WHERE id = 1').get();
	if (!row) {
		const hostId = `urn:uuid:${crypto.randomUUID()}`;
		db.prepare(
			`INSERT INTO oauth_session (id, client_id, host_id, has_plan_scope)
			 VALUES (1, 'dynamic_agent_client', ?, 0)`
		).run(hostId);
		row = db.prepare('SELECT * FROM oauth_session WHERE id = 1').get();
	} else if (row.host_id && !String(row.host_id).startsWith('urn:')) {
		const normalizedHostId = `urn:uuid:${row.host_id}`;
		db.prepare('UPDATE oauth_session SET host_id = ? WHERE id = 1').run(normalizedHostId);
		row = db.prepare('SELECT * FROM oauth_session WHERE id = 1').get();
	}
	return row;
}

/**
 * Persist OAuth tokens and optional metadata to the single oauth_session row.
 * @param {StudioDb} db
 * @param {{
 *   client_id?: string,
 *   access_token?: string | null,
 *   refresh_token?: string | null,
 *   expires_at?: number | null,
 *   user_email?: string | null,
 *   has_plan_scope?: number | boolean
 * }} data
 */
export function saveOAuthTokens(db = getDb(), data = {}) {
	const current = getOrCreateOAuthSession(db);
	const nextClientId = data.client_id ?? current.client_id ?? 'dynamic_agent_client';
	const nextAccessToken =
		data.access_token !== undefined ? data.access_token : current.access_token;
	const nextRefreshToken =
		data.refresh_token !== undefined ? data.refresh_token : current.refresh_token;
	const nextExpiresAt = data.expires_at !== undefined ? data.expires_at : current.expires_at;
	const nextUserEmail = data.user_email !== undefined ? data.user_email : current.user_email;
	const nextHasPlanScope =
		data.has_plan_scope !== undefined
			? data.has_plan_scope
				? 1
				: 0
			: current.has_plan_scope;

	db.prepare(
		`UPDATE oauth_session
		 SET client_id = ?,
		     access_token = ?,
		     refresh_token = ?,
		     expires_at = ?,
		     user_email = ?,
		     has_plan_scope = ?
		 WHERE id = 1`
	).run(
		nextClientId,
		nextAccessToken,
		nextRefreshToken,
		nextExpiresAt,
		nextUserEmail,
		nextHasPlanScope
	);

	return getOrCreateOAuthSession(db);
}

/**
 * Clear access/refresh tokens while retaining persistent host_id and client_id.
 * @param {StudioDb} [db]
 */
export function clearOAuthTokens(db = getDb()) {
	getOrCreateOAuthSession(db);
	db.prepare(
		`UPDATE oauth_session
		 SET access_token = NULL,
		     refresh_token = NULL,
		     expires_at = NULL,
		     user_email = NULL,
		     has_plan_scope = 0
		 WHERE id = 1`
	).run();
	return getOrCreateOAuthSession(db);
}

// ============================================================================
// Projects Helpers
// ============================================================================

/**
 * List all projects with counts and episode summaries.
 * @param {StudioDb} [db]
 * @returns {Project[]}
 */
export function listProjectsWithSummaries(db = getDb()) {
	/** @type {Project[]} */
	const projects = db
		.prepare('SELECT * FROM projects ORDER BY created_at DESC, id DESC')
		.all();

	const assetCountStmt = db.prepare(
		'SELECT COUNT(*) AS count FROM assets WHERE project_id = ?'
	);
	const episodesStmt = db.prepare(
		`SELECT e.id, e.project_id, e.episode_number, e.title, e.created_at,
		        COUNT(s.id) AS shot_count,
		        COALESCE(SUM(CASE WHEN s.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_shot_count
		 FROM episodes e
		 LEFT JOIN shots s ON s.episode_id = e.id
		 WHERE e.project_id = ?
		 GROUP BY e.id
		 ORDER BY e.episode_number ASC, e.id ASC`
	);

	return projects.map((/** @type {Project} */ project) => {
		const assetRow = assetCountStmt.get(project.id);
		const episodes = episodesStmt.all(project.id);
		return {
			...project,
			asset_count: assetRow?.count ?? 0,
			episode_count: episodes.length,
			episodes
		};
	});
}

/**
 * Get a single project by ID.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function getProjectById(db, projectId) {
	return db.prepare('SELECT * FROM projects WHERE id = ?').get(Number(projectId)) ?? null;
}

/**
 * Create a new project.
 * @param {StudioDb} db
 * @param {{ title: string, aspect_ratio?: string, global_style_prompt?: string }} data
 */
export function createProject(db, data) {
	const title = String(data.title ?? '').trim();
	if (!title) {
		throw new Error('Project title is required');
	}
	const aspectRatio = String(data.aspect_ratio ?? '9:16').trim() || '9:16';
	const globalStyle =
		String(data.global_style_prompt ?? '').trim() || DEFAULT_STYLE_PROMPT;

	const info = db
		.prepare(
			`INSERT INTO projects (title, aspect_ratio, global_style_prompt)
			 VALUES (?, ?, ?)`
		)
		.run(title, aspectRatio, globalStyle);

	return getProjectById(db, info.lastInsertRowid);
}

/**
 * Update project details.
 * @param {StudioDb} db
 * @param {number | string} projectId
 * @param {{ title?: string, aspect_ratio?: string, global_style_prompt?: string }} data
 */
export function updateProject(db, projectId, data) {
	const existing = getProjectById(db, projectId);
	if (!existing) return null;

	const title =
		data.title !== undefined ? String(data.title).trim() : existing.title;
	if (!title) {
		throw new Error('Project title is required');
	}
	const aspectRatio =
		data.aspect_ratio !== undefined
			? String(data.aspect_ratio).trim() || '9:16'
			: existing.aspect_ratio;
	const globalStyle =
		data.global_style_prompt !== undefined
			? String(data.global_style_prompt).trim() || DEFAULT_STYLE_PROMPT
			: existing.global_style_prompt;

	db.prepare(
		`UPDATE projects
		 SET title = ?, aspect_ratio = ?, global_style_prompt = ?
		 WHERE id = ?`
	).run(title, aspectRatio, globalStyle, Number(projectId));

	return getProjectById(db, projectId);
}

/**
 * Save the character reference-sheet prompt written for an asset.
 * @param {StudioDb} db
 * @param {number | string} assetId
 * @param {string | null} prompt
 */
export function saveAssetSheetPrompt(db, assetId, prompt) {
	db.prepare('UPDATE assets SET sheet_prompt = ? WHERE id = ?').run(prompt ? String(prompt) : null, Number(assetId));
	return getAssetById(db, assetId);
}

/**
 * Replace or append to a project's Series Bible (Markdown).
 * @param {StudioDb} db
 * @param {number | string} projectId
 * @param {string} markdown
 * @param {{ append?: boolean }} [opts]
 */
export function saveProjectBible(db, projectId, markdown, { append = false } = {}) {
	const text = String(markdown ?? '').trim();
	if (!text) return getProjectById(db, projectId);
	const current = String(getProjectById(db, projectId)?.bible_md ?? '').trim();
	const next = append && current ? `${current}\n\n${text}` : text;
	db.prepare('UPDATE projects SET bible_md = ? WHERE id = ?').run(next, Number(projectId));
	return getProjectById(db, projectId);
}

/**
 * Delete a project (cascades to assets, episodes, and shots).
 * @param {StudioDb} db
 * @param {number | string} projectId
 * @returns {boolean}
 */
export function deleteProject(db, projectId) {
	const info = db.prepare('DELETE FROM projects WHERE id = ?').run(Number(projectId));
	return info.changes > 0;
}

// ============================================================================
// Assets Helpers
// ============================================================================

/**
 * List assets for a project, sorted characters -> outfits -> locations.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function listAssetsByProject(db, projectId) {
	return db
		.prepare(
			`SELECT a.*, p.tag_name AS parent_tag_name
			 FROM assets a
			 LEFT JOIN assets p ON a.parent_asset_id = p.id
			 WHERE a.project_id = ?
			 ORDER BY CASE a.asset_type
			     WHEN 'character' THEN 1
			     WHEN 'outfit' THEN 2
			     WHEN 'prop' THEN 3
			     ELSE 4
			 END, a.id ASC`
		)
		.all(Number(projectId));
}

/**
 * Get a single asset by ID.
 * @param {StudioDb} db
 * @param {number | string} assetId
 */
export function getAssetById(db, assetId) {
	return (
		db
			.prepare(
				`SELECT a.*, p.tag_name AS parent_tag_name
				 FROM assets a
				 LEFT JOIN assets p ON a.parent_asset_id = p.id
				 WHERE a.id = ?`
			)
			.get(Number(assetId)) ?? null
	);
}

/**
 * Validate parent character reference for outfit assets.
 * @param {StudioDb} db
 * @param {number} projectId
 * @param {string} assetType
 * @param {number | string | null | undefined} parentAssetId
 * @returns {number | null}
 */
function validateParentAssetId(db, projectId, assetType, parentAssetId) {
	if (assetType !== 'outfit' || !parentAssetId) {
		return null;
	}
	const parentIdNum = Number(parentAssetId);
	if (!Number.isInteger(parentIdNum) || parentIdNum <= 0) {
		return null;
	}
	const parent = db
		.prepare('SELECT id, project_id, asset_type FROM assets WHERE id = ?')
		.get(parentIdNum);
	if (!parent || parent.project_id !== Number(projectId) || parent.asset_type !== 'character') {
		throw new Error('Outfit parent must be a character in the same project');
	}
	return parentIdNum;
}

/**
 * Create a new asset in a project.
 * @param {StudioDb} db
 * @param {{
 *   project_id: number | string,
 *   asset_type: 'character' | 'outfit' | 'location' | 'prop',
 *   parent_asset_id?: number | string | null,
 *   tag_name: string,
 *   visual_desc: string,
 *   voice_desc?: string | null,
 *   image_path?: string | null
 * }} data
 */
export function createAsset(db, data) {
	const projectId = Number(data.project_id);
	const assetType = String(data.asset_type ?? '').trim();
	if (!VALID_ASSET_TYPES.has(assetType)) {
		throw new Error(`Invalid asset_type: ${assetType}`);
	}
	const tagName = normalizeTagName(data.tag_name);
	const visualDesc = String(data.visual_desc ?? '').trim();
	if (!visualDesc) {
		throw new Error('Visual description is required');
	}
	const parentAssetId = validateParentAssetId(
		db,
		projectId,
		assetType,
		data.parent_asset_id
	);
	const voiceDesc =
		assetType === 'character' && data.voice_desc
			? String(data.voice_desc).trim()
			: null;
	const imagePath = data.image_path ? String(data.image_path).trim() : null;

	const info = db
		.prepare(
			`INSERT INTO assets (project_id, asset_type, parent_asset_id, tag_name, visual_desc, voice_desc, image_path)
			 VALUES (?, ?, ?, ?, ?, ?, ?)`
		)
		.run(projectId, assetType, parentAssetId, tagName, visualDesc, voiceDesc, imagePath);

	return getAssetById(db, info.lastInsertRowid);
}

/**
 * Update an existing asset.
 * @param {StudioDb} db
 * @param {number | string} assetId
 * @param {any} data
 */
export function updateAsset(db, assetId, data) {
	const existing = getAssetById(db, assetId);
	if (!existing) return null;

	const assetType =
		data.asset_type !== undefined ? String(data.asset_type).trim() : existing.asset_type;
	if (!VALID_ASSET_TYPES.has(assetType)) {
		throw new Error(`Invalid asset_type: ${assetType}`);
	}

	const tagName =
		data.tag_name !== undefined ? normalizeTagName(data.tag_name) : existing.tag_name;
	const visualDesc =
		data.visual_desc !== undefined ? String(data.visual_desc).trim() : existing.visual_desc;
	if (!visualDesc) {
		throw new Error('Visual description is required');
	}

	const rawParentId =
		data.parent_asset_id !== undefined ? data.parent_asset_id : existing.parent_asset_id;
	const parentAssetId = validateParentAssetId(
		db,
		existing.project_id,
		assetType,
		rawParentId
	);

	const voiceDesc =
		assetType === 'character'
			? data.voice_desc !== undefined
				? String(data.voice_desc ?? '').trim() || null
				: existing.voice_desc
			: null;

	const imagePath =
		data.image_path !== undefined
			? String(data.image_path ?? '').trim() || null
			: existing.image_path;

	db.prepare(
		`UPDATE assets
		 SET asset_type = ?, parent_asset_id = ?, tag_name = ?, visual_desc = ?, voice_desc = ?, image_path = ?
		 WHERE id = ?`
	).run(
		assetType,
		parentAssetId,
		tagName,
		visualDesc,
		voiceDesc,
		imagePath,
		Number(assetId)
	);

	return getAssetById(db, assetId);
}

/**
 * Delete an asset by ID.
 * @param {StudioDb} db
 * @param {number | string} assetId
 * @returns {boolean}
 */
export function deleteAsset(db, assetId) {
	const info = db.prepare('DELETE FROM assets WHERE id = ?').run(Number(assetId));
	return info.changes > 0;
}

// ============================================================================
// Episodes Helpers
// ============================================================================

/**
 * List episodes in a project with shot counts.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function listEpisodesByProject(db, projectId) {
	return db
		.prepare(
			`SELECT e.*,
			        COUNT(s.id) AS shot_count,
			        COALESCE(SUM(CASE WHEN s.status = 'completed' THEN 1 ELSE 0 END), 0) AS completed_shot_count
			 FROM episodes e
			 LEFT JOIN shots s ON s.episode_id = e.id
			 WHERE e.project_id = ?
			 GROUP BY e.id
			 ORDER BY e.episode_number ASC, e.id ASC`
		)
		.all(Number(projectId));
}

/**
 * Get a single episode by ID.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 */
export function getEpisodeById(db, episodeId) {
	return db.prepare('SELECT * FROM episodes WHERE id = ?').get(Number(episodeId)) ?? null;
}

/**
 * Create a new episode in a project.
 * @param {StudioDb} db
 * @param {{
 *   project_id: number | string,
 *   episode_number?: number | string | null,
 *   title?: string | null,
 *   raw_script?: string | null,
 *   scene_lighting_override?: string | null
 * }} data
 */
export function createEpisode(db, data) {
	const projectId = Number(data.project_id);
	let episodeNumber = Number(data.episode_number);
	if (!Number.isInteger(episodeNumber) || episodeNumber <= 0) {
		const maxRow = db
			.prepare('SELECT COALESCE(MAX(episode_number), 0) AS max_ep FROM episodes WHERE project_id = ?')
			.get(projectId);
		episodeNumber = (maxRow?.max_ep ?? 0) + 1;
	}

	const title = data.title ? String(data.title).trim() : `ตอนที่ ${episodeNumber}`;
	const rawScript = data.raw_script ? String(data.raw_script) : '';
	const lightingOverride = data.scene_lighting_override
		? String(data.scene_lighting_override).trim()
		: null;

	const info = db
		.prepare(
			`INSERT INTO episodes (project_id, episode_number, title, raw_script, scene_lighting_override)
			 VALUES (?, ?, ?, ?, ?)`
		)
		.run(projectId, episodeNumber, title, rawScript, lightingOverride);

	return getEpisodeById(db, info.lastInsertRowid);
}

/**
 * Update episode metadata or script.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {any} data
 */
export function updateEpisode(db, episodeId, data) {
	const existing = getEpisodeById(db, episodeId);
	if (!existing) return null;

	const episodeNumber =
		data.episode_number !== undefined && Number(data.episode_number) > 0
			? Number(data.episode_number)
			: existing.episode_number;
	const title =
		data.title !== undefined
			? String(data.title ?? '').trim() || `ตอนที่ ${episodeNumber}`
			: existing.title;
	const rawScript =
		data.raw_script !== undefined ? String(data.raw_script ?? '') : existing.raw_script;
	const lightingOverride =
		data.scene_lighting_override !== undefined
			? String(data.scene_lighting_override ?? '').trim() || null
			: existing.scene_lighting_override;
	const outline = data.outline !== undefined ? String(data.outline ?? '') : existing.outline;
	const continuity =
		data.continuity_md !== undefined ? String(data.continuity_md ?? '') : existing.continuity_md;
	const storyboardImagesJson =
		data.storyboard_images !== undefined
			? JSON.stringify(data.storyboard_images ?? {})
			: existing.storyboard_images_json ?? null;

	db.prepare(
		`UPDATE episodes
		 SET episode_number = ?, title = ?, raw_script = ?, scene_lighting_override = ?, outline = ?, continuity_md = ?, storyboard_images_json = ?
		 WHERE id = ?`
	).run(
		episodeNumber,
		title,
		rawScript,
		lightingOverride,
		outline ?? null,
		continuity ?? null,
		storyboardImagesJson,
		Number(episodeId)
	);

	return getEpisodeById(db, episodeId);
}

// ============================================================================
// Shots Helpers
// ============================================================================

/**
 * List hydrated shots for an episode ordered by shot_order ASC.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 */
export function listShotsByEpisode(db, episodeId) {
	const rows = db
		.prepare('SELECT * FROM shots WHERE episode_id = ? ORDER BY shot_order ASC, id ASC')
		.all(Number(episodeId));
	return rows.map(hydrateShot);
}

/**
 * Get a single hydrated shot by ID.
 * @param {StudioDb} db
 * @param {number | string} shotId
 */
export function getShotById(db, shotId) {
	const row = db.prepare('SELECT * FROM shots WHERE id = ?').get(Number(shotId));
	return hydrateShot(row);
}

/**
 * Get the preceding shot in the same episode for continuity context.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {number} shotOrder
 */
export function getPreviousShot(db, episodeId, shotOrder) {
	const row = db
		.prepare(
			`SELECT * FROM shots
			 WHERE episode_id = ? AND shot_order < ?
			 ORDER BY shot_order DESC, id DESC
			 LIMIT 1`
		)
		.get(Number(episodeId), Number(shotOrder));
	return hydrateShot(row);
}

/**
 * Replace all shots of an episode inside a single SQLite transaction.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {Array<any>} shots
 */
export function replaceEpisodeShots(db, episodeId, shots) {
	const epId = Number(episodeId);
	const deleteStmt = db.prepare('DELETE FROM shots WHERE episode_id = ?');
	const insertStmt = db.prepare(
		`INSERT INTO shots (
			episode_id, shot_order, shot_size, used_tags, dialogue,
			estimated_duration, image_prompt, video_prompt, audio_prompt,
			is_extend, is_lipsync, status
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
	);

	const runTx = db.transaction((/** @type {Array<any>} */ items) => {
		deleteStmt.run(epId);
		items.forEach((/** @type {any} */ shot, /** @type {number} */ index) => {
			const shotOrder = Number.isInteger(shot.shot_order) ? shot.shot_order : index + 1;
			const usedTagsJson = JSON.stringify(parseUsedTags(shot.used_tags));
			const isExtend = shot.is_extend ? 1 : 0;
			const isLipsync = shot.is_lipsync ? 1 : 0;
			const status = VALID_SHOT_STATUSES.has(shot.status) ? shot.status : 'pending';
			const imagePrompt = isExtend ? '' : String(shot.image_prompt ?? '');
			const videoPrompt = String(shot.video_prompt ?? '').trim() || 'Subtle cinematic camera push-in';
			const duration = normalizeDurationSeconds(shot.estimated_duration, 3);

			insertStmt.run(
				epId,
				shotOrder,
				String(shot.shot_size ?? 'Medium Shot').trim() || 'Medium Shot',
				usedTagsJson,
				String(shot.dialogue ?? ''),
				duration,
				imagePrompt,
				videoPrompt,
				String(shot.audio_prompt ?? ''),
				isExtend,
				isLipsync,
				status
			);
		});
	});

	runTx(shots);
	return listShotsByEpisode(db, epId);
}

/**
 * Create a single shot inside an episode.
 * @param {StudioDb} db
 * @param {any} data
 */
export function createShot(db, data) {
	const episodeId = Number(data.episode_id);
	let shotOrder = Number(data.shot_order);
	if (!Number.isInteger(shotOrder) || shotOrder <= 0) {
		const maxRow = db
			.prepare('SELECT COALESCE(MAX(shot_order), 0) AS max_order FROM shots WHERE episode_id = ?')
			.get(episodeId);
		shotOrder = (maxRow?.max_order ?? 0) + 1;
	}

	const isExtend = data.is_extend ? 1 : 0;
	const isLipsync = data.is_lipsync ? 1 : 0;
	const status = VALID_SHOT_STATUSES.has(data.status) ? data.status : 'pending';
	const usedTagsJson = JSON.stringify(parseUsedTags(data.used_tags));
	const duration = normalizeDurationSeconds(data.estimated_duration, 3);

	const info = db
		.prepare(
			`INSERT INTO shots (
				episode_id, shot_order, shot_size, used_tags, dialogue,
				estimated_duration, image_prompt, video_prompt, audio_prompt,
				is_extend, is_lipsync, status
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
		)
		.run(
			episodeId,
			shotOrder,
			String(data.shot_size ?? 'Medium Shot').trim() || 'Medium Shot',
			usedTagsJson,
			String(data.dialogue ?? ''),
			duration,
			isExtend ? '' : String(data.image_prompt ?? ''),
			String(data.video_prompt ?? '').trim() || 'Static frame with subtle breathing motion',
			String(data.audio_prompt ?? ''),
			isExtend,
			isLipsync,
			status
		);

	return getShotById(db, info.lastInsertRowid);
}

/**
 * Update specific fields on a shot.
 * @param {StudioDb} db
 * @param {number | string} shotId
 * @param {any} data
 */
export function updateShot(db, shotId, data) {
	const existing = getShotById(db, shotId);
	if (!existing) return null;

	const shotOrder =
		data.shot_order !== undefined && Number(data.shot_order) > 0
			? Number(data.shot_order)
			: existing.shot_order;
	const shotSize =
		data.shot_size !== undefined
			? String(data.shot_size ?? '').trim() || existing.shot_size
			: existing.shot_size;
	const usedTags =
		data.used_tags !== undefined
			? JSON.stringify(parseUsedTags(data.used_tags))
			: JSON.stringify(existing.used_tags);
	const dialogue =
		data.dialogue !== undefined ? String(data.dialogue ?? '') : existing.dialogue;
	const estimatedDuration =
		data.estimated_duration !== undefined && Number(data.estimated_duration) > 0
			? normalizeDurationSeconds(data.estimated_duration, existing.estimated_duration)
			: normalizeDurationSeconds(existing.estimated_duration, 3);
	const isExtend =
		data.is_extend !== undefined ? (data.is_extend ? 1 : 0) : existing.is_extend ? 1 : 0;
	const isLipsync =
		data.is_lipsync !== undefined ? (data.is_lipsync ? 1 : 0) : existing.is_lipsync ? 1 : 0;
	const imagePrompt =
		data.image_prompt !== undefined
			? String(data.image_prompt ?? '')
			: existing.image_prompt;
	const videoPrompt =
		data.video_prompt !== undefined
			? String(data.video_prompt ?? '').trim() || existing.video_prompt
			: existing.video_prompt;
	const audioPrompt =
		data.audio_prompt !== undefined
			? String(data.audio_prompt ?? '')
			: existing.audio_prompt;

	let status = existing.status;
	if (data.status !== undefined) {
		if (!VALID_SHOT_STATUSES.has(data.status)) {
			throw new Error(`Invalid shot status: ${data.status}`);
		}
		status = data.status;
	}

	db.prepare(
		`UPDATE shots
		 SET shot_order = ?, shot_size = ?, used_tags = ?, dialogue = ?,
		     estimated_duration = ?, image_prompt = ?, video_prompt = ?,
		     audio_prompt = ?, is_extend = ?, is_lipsync = ?, status = ?
		 WHERE id = ?`
	).run(
		shotOrder,
		shotSize,
		usedTags,
		dialogue,
		estimatedDuration,
		imagePrompt,
		videoPrompt,
		audioPrompt,
		isExtend,
		isLipsync,
		status,
		Number(shotId)
	);

	return getShotById(db, shotId);
}

/**
 * Delete a single shot by ID.
 * @param {StudioDb} db
 * @param {number | string} shotId
 * @returns {boolean}
 */
export function deleteShot(db, shotId) {
	const info = db.prepare('DELETE FROM shots WHERE id = ?').run(Number(shotId));
	return info.changes > 0;
}

// ============================================================================
// 4-Stage Agent Threads, Messages & Artifacts Helpers
// ============================================================================

const DEFAULT_STAGE_TITLES = {
	1: 'Stage 1: Showrunner & Worldbuilder',
	2: 'Stage 2: Acting Coach & Script Supervisor',
	3: 'Stage 3: Cinematographer / DoP',
	4: 'Stage 4: AI Prompt Engineer'
};

/**
 * Safely parse JSON text stored in stage_artifacts or agent_messages.
 * @param {string | null | undefined} raw
 * @returns {any | null}
 */
function safeParseJson(raw) {
	if (typeof raw !== 'string' || !raw.trim()) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
}

/**
 * Validate stage number (1..4).
 * @param {number | string} stage
 * @returns {import('#lib/types.js').AgentStage}
 */
function normalizeStage(stage) {
	const n = Number(stage);
	if (n !== 1 && n !== 2 && n !== 3 && n !== 4) {
		throw new Error(`Invalid agent stage: ${stage} (must be 1, 2, 3, or 4)`);
	}
	return /** @type {import('#lib/types.js').AgentStage} */ (n);
}

/**
 * Get or create the single chat thread for an (episode_id, stage) pair.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {number | string} stage
 * @param {string} [title]
 * @returns {import('#lib/types.js').AgentThread}
 */
export function getOrCreateAgentThread(db, episodeId, stage, title) {
	const epId = Number(episodeId);
	const st = normalizeStage(stage);
	let row = db
		.prepare('SELECT * FROM agent_threads WHERE episode_id = ? AND stage = ?')
		.get(epId, st);

	if (!row) {
		const threadTitle =
			String(title ?? '').trim() || DEFAULT_STAGE_TITLES[st] || `Stage ${st}`;
		db.prepare(
			`INSERT INTO agent_threads (episode_id, stage, title)
			 VALUES (?, ?, ?)`
		).run(epId, st, threadTitle);
		row = db
			.prepare('SELECT * FROM agent_threads WHERE episode_id = ? AND stage = ?')
			.get(epId, st);
	}

	return row;
}

/**
 * List chronological chat messages inside an agent thread.
 * @param {StudioDb} db
 * @param {number | string} threadId
 * @param {number} [limit]
 * @returns {import('#lib/types.js').AgentMessage[]}
 */
export function listAgentMessages(db, threadId, limit = 100) {
	const rows = db
		.prepare(
			`SELECT * FROM agent_messages
			 WHERE thread_id = ?
			 ORDER BY id ASC
			 LIMIT ?`
		)
		.all(Number(threadId), limit);

	return rows.map((/** @type {any} */ row) => ({
		...row,
		artifact_snapshot: safeParseJson(row.artifact_snapshot)
	}));
}

/**
 * Append a message to an agent thread and touch updated_at.
 * @param {StudioDb} db
 * @param {{
 *   thread_id: number,
 *   role: 'user' | 'assistant',
 *   content: string,
 *   artifact_snapshot?: any,
 *   model?: string | null
 * }} data
 * @returns {import('#lib/types.js').AgentMessage}
 */
export function appendAgentMessage(db, data) {
	const threadId = Number(data.thread_id);
	const role = data.role === 'assistant' ? 'assistant' : 'user';
	const content = String(data.content ?? '').trim();
	const snapshot =
		data.artifact_snapshot !== undefined && data.artifact_snapshot !== null
			? JSON.stringify(data.artifact_snapshot)
			: null;
	const model = data.model ? String(data.model) : null;

	const info = db
		.prepare(
			`INSERT INTO agent_messages (thread_id, role, content, artifact_snapshot, model)
			 VALUES (?, ?, ?, ?, ?)`
		)
		.run(threadId, role, content, snapshot, model);

	db.prepare('UPDATE agent_threads SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
		threadId
	);

	const row = db.prepare('SELECT * FROM agent_messages WHERE id = ?').get(info.lastInsertRowid);
	return {
		...row,
		artifact_snapshot: safeParseJson(row.artifact_snapshot)
	};
}

/**
 * Fetch the latest structured artifact for a given episode + stage.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {number | string} stage
 * @returns {import('#lib/types.js').StageArtifact | null}
 */
export function getStageArtifact(db, episodeId, stage) {
	const st = normalizeStage(stage);
	const row = db
		.prepare('SELECT * FROM stage_artifacts WHERE episode_id = ? AND stage = ?')
		.get(Number(episodeId), st);
	if (!row) return null;
	return {
		id: row.id,
		episode_id: row.episode_id,
		stage: row.stage,
		artifact: safeParseJson(row.artifact_json),
		version: row.version,
		updated_at: row.updated_at
	};
}

/**
 * Fetch all stage artifacts for an episode ordered by stage 1..4.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @returns {import('#lib/types.js').StageArtifact[]}
 */
export function listStageArtifactsByEpisode(db, episodeId) {
	const rows = db
		.prepare('SELECT * FROM stage_artifacts WHERE episode_id = ? ORDER BY stage ASC')
		.all(Number(episodeId));
	return rows.map((/** @type {any} */ row) => ({
		id: row.id,
		episode_id: row.episode_id,
		stage: row.stage,
		artifact: safeParseJson(row.artifact_json),
		version: row.version,
		updated_at: row.updated_at
	}));
}

/**
 * Insert or update the structured JSON artifact for (episode_id, stage), incrementing version on update.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {number | string} stage
 * @param {any} artifact
 * @returns {import('#lib/types.js').StageArtifact}
 */
export function upsertStageArtifact(db, episodeId, stage, artifact) {
	const epId = Number(episodeId);
	const st = normalizeStage(stage);
	const artifactJson = JSON.stringify(artifact ?? {});

	db.prepare(
		`INSERT INTO stage_artifacts (episode_id, stage, artifact_json, version, updated_at)
		 VALUES (?, ?, ?, 1, CURRENT_TIMESTAMP)
		 ON CONFLICT(episode_id, stage) DO UPDATE SET
		     artifact_json = excluded.artifact_json,
		     version = stage_artifacts.version + 1,
		     updated_at = CURRENT_TIMESTAMP`
	).run(epId, st, artifactJson);

	return /** @type {import('#lib/types.js').StageArtifact} */ (
		getStageArtifact(db, epId, st)
	);
}

/**
 * Return the full 4-stage state (threads, messages, artifacts) for an episode.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @returns {import('#lib/types.js').StageState[]}
 */
export function getEpisodeAgentState(db, episodeId) {
	const epId = Number(episodeId);
	const artifacts = listStageArtifactsByEpisode(db, epId);
	const artifactByStage = new Map(artifacts.map((a) => [a.stage, a]));

	return /** @type {import('#lib/types.js').AgentStage[]} */ ([1, 2, 3, 4]).map((st) => {
		const thread = getOrCreateAgentThread(db, epId, st);
		const messages = listAgentMessages(db, thread.id);
		const stageArtifact = artifactByStage.get(st) ?? null;

		return {
			stage: st,
			thread,
			messages,
			artifact: stageArtifact?.artifact ?? null,
			version: stageArtifact?.version ?? 0,
			updated_at: stageArtifact?.updated_at ?? null
		};
	});
}

/**
 * List conversation history for the Unified AI Director on an episode.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {number} [limit=100]
 * @returns {import('#lib/types.js').DirectorMessage[]}
 */
export function listDirectorMessages(db, episodeId, limit = 100) {
	const rows = db
		.prepare(
			`SELECT * FROM director_messages
			 WHERE episode_id = ?
			 ORDER BY id ASC
			 LIMIT ?`
		)
		.all(Number(episodeId), limit);

	return rows.map((/** @type {any} */ row) => ({
		id: row.id,
		episode_id: row.episode_id,
		role: row.role,
		content: row.content,
		action_type: row.action_type ?? null,
		meta: safeParseJson(row.meta_json),
		model: row.model ?? null,
		created_at: row.created_at
	}));
}

/**
 * Append a turn to the Unified AI Director conversation thread.
 * @param {StudioDb} db
 * @param {{
 *   episode_id: number | string,
 *   role: 'user' | 'assistant',
 *   content: string,
 *   action_type?: string | null,
 *   meta?: any | null,
 *   model?: string | null
 * }} data
 * @returns {import('#lib/types.js').DirectorMessage}
 */
export function appendDirectorMessage(db, data) {
	const epId = Number(data.episode_id);
	const metaJson = data.meta ? JSON.stringify(data.meta) : null;
	const info = db
		.prepare(
			`INSERT INTO director_messages (episode_id, role, content, action_type, meta_json, model)
			 VALUES (?, ?, ?, ?, ?, ?)`
		)
		.run(
			epId,
			data.role,
			String(data.content ?? ''),
			data.action_type ?? null,
			metaJson,
			data.model ?? null
		);

	const row = db
		.prepare('SELECT * FROM director_messages WHERE id = ?')
		.get(info.lastInsertRowid);
	return {
		id: row.id,
		episode_id: row.episode_id,
		role: row.role,
		content: row.content,
		action_type: row.action_type ?? null,
		meta: safeParseJson(row.meta_json),
		model: row.model ?? null,
		created_at: row.created_at
	};
}

/**
 * @param {any} row
 * @returns {import('#lib/types.js').ProjectMessage}
 */
function hydrateProjectMessage(row) {
	return {
		id: row.id,
		project_id: row.project_id,
		role: row.role,
		content: row.content,
		meta: safeParseJson(row.meta_json),
		model: row.model ?? null,
		created_at: row.created_at
	};
}

/**
 * List the chat-first Studio conversation for a project.
 * @param {StudioDb} db
 * @param {number | string} projectId
 * @param {number} [limit=200]
 */
export function listProjectMessages(db, projectId, limit = 200) {
	return db
		.prepare(
			`SELECT * FROM (
				SELECT * FROM project_messages WHERE project_id = ? ORDER BY id DESC LIMIT ?
			 ) ORDER BY id ASC`
		)
		.all(Number(projectId), limit)
		.map(hydrateProjectMessage);
}

/**
 * Append a turn to a project's Studio conversation.
 * @param {StudioDb} db
 * @param {{ project_id: number | string, role: 'user' | 'assistant', content: string, meta?: any, model?: string | null }} data
 */
export function appendProjectMessage(db, data) {
	const info = db
		.prepare(
			`INSERT INTO project_messages (project_id, role, content, meta_json, model)
			 VALUES (?, ?, ?, ?, ?)`
		)
		.run(
			Number(data.project_id),
			data.role,
			String(data.content ?? ''),
			data.meta ? JSON.stringify(data.meta) : null,
			data.model ?? null
		);
	return hydrateProjectMessage(
		db.prepare('SELECT * FROM project_messages WHERE id = ?').get(info.lastInsertRowid)
	);
}

/**
 * Clear all chat messages for a story without deleting its Bible, episodes, shots, or assets.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function clearProjectMessages(db, projectId) {
	db.prepare('DELETE FROM project_messages WHERE project_id = ?').run(Number(projectId));
}

/**
 * Archive the current chat messages of a project into `project_chat_sessions` and clear the active thread.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function archiveProjectChatSession(db, projectId) {
	const id = Number(projectId);
	const current = listProjectMessages(db, id, 500);
	if (!current.length) return null;

	const firstUser = current.find((/** @type {any} */ m) => m.role === 'user');
	const rawTitle = String(firstUser?.content ?? current[0]?.content ?? '').replace(/\s+/g, ' ').trim();
	const title = rawTitle ? (rawTitle.length > 60 ? `${rawTitle.slice(0, 60)}…` : rawTitle) : 'แชตเดิม';

	const tx = db.transaction(() => {
		const info = db
			.prepare(
				`INSERT INTO project_chat_sessions (project_id, title, messages_json, message_count)
				 VALUES (?, ?, ?, ?)`
			)
			.run(
				id,
				title,
				JSON.stringify(
					current.map((/** @type {any} */ m) => ({
						role: m.role,
						content: m.content,
						meta: m.meta ?? null,
						model: m.model ?? null,
						created_at: m.created_at ?? null
					}))
				),
				current.length
			);
		db.prepare('DELETE FROM project_messages WHERE project_id = ?').run(id);
		return db.prepare('SELECT id, project_id, title, message_count, created_at FROM project_chat_sessions WHERE id = ?').get(info.lastInsertRowid);
	});
	return tx();
}

/**
 * List archived chat sessions for a project, newest first.
 * @param {StudioDb} db
 * @param {number | string} projectId
 */
export function listProjectChatSessions(db, projectId) {
	return db
		.prepare(
			`SELECT id, project_id, title, message_count, created_at
			 FROM project_chat_sessions
			 WHERE project_id = ?
			 ORDER BY id DESC`
		)
		.all(Number(projectId));
}

/**
 * Switch back to an archived chat session, archiving the current active session first if non-empty.
 * @param {StudioDb} db
 * @param {number | string} projectId
 * @param {number | string} sessionId
 */
export function resumeProjectChatSession(db, projectId, sessionId) {
	const pid = Number(projectId);
	const sid = Number(sessionId);
	const target = /** @type {any} */ (
		db.prepare('SELECT * FROM project_chat_sessions WHERE id = ? AND project_id = ?').get(sid, pid)
	);
	if (!target) return null;

	const restored = safeParseJson(target.messages_json);
	if (!Array.isArray(restored)) return null;

	const tx = db.transaction(() => {
		archiveProjectChatSession(db, pid);
		db.prepare('DELETE FROM project_chat_sessions WHERE id = ? AND project_id = ?').run(sid, pid);
		const insert = db.prepare(
			`INSERT INTO project_messages (project_id, role, content, meta_json, model, created_at)
			 VALUES (?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`
		);
		for (const m of restored) {
			insert.run(
				pid,
				m.role === 'assistant' ? 'assistant' : 'user',
				String(m.content ?? ''),
				m.meta ? JSON.stringify(m.meta) : null,
				m.model ?? null,
				m.created_at ?? null
			);
		}
		return { id: sid, title: target.title, message_count: restored.length };
	});
	return tx();
}

/**
 * Merge extra fields into a chat message's meta (e.g. the AI's step timeline).
 * @param {StudioDb} db
 * @param {number | string} messageId
 * @param {Record<string, any>} patch
 */
export function mergeProjectMessageMeta(db, messageId, patch) {
	const row = db.prepare('SELECT meta_json FROM project_messages WHERE id = ?').get(Number(messageId));
	if (!row) return null;
	const meta = { ...(safeParseJson(row.meta_json) ?? {}), ...patch };
	db.prepare('UPDATE project_messages SET meta_json = ? WHERE id = ?').run(JSON.stringify(meta), Number(messageId));
	return meta;
}

/**
 * Sync a Stage 1 Showrunner artifact into projects.global_style_prompt, episodes.raw_script,
 * and upserted project Asset Bible rows (preserving existing image_path & linking outfits).
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {any} artifact
 */
/**
 * Resolve asset_type with clean inference fallback from tag naming conventions.
 * @param {string | undefined} rawType
 * @param {string} tagName
 * @returns {'character' | 'outfit' | 'location' | 'prop'}
 */
function resolveAssetType(rawType, tagName) {
	if (rawType && VALID_ASSET_TYPES.has(rawType)) {
		return /** @type {'character' | 'outfit' | 'location' | 'prop'} */ (rawType);
	}
	if (tagName.startsWith('@BG_')) return 'location';
	if (tagName.startsWith('@Prop_')) return 'prop';
	if (tagName.includes(':')) return 'outfit';
	return 'character';
}

/**
 * Upsert incoming Asset Bible items into a project while preserving existing images.
 * Handles ordering so parent characters exist before outfits link to them.
 * @param {StudioDb} db
 * @param {number} projectId
 * @param {Array<any>} incomingAssets
 * @returns {Asset[]}
 */
export function upsertProjectAssets(db, projectId, incomingAssets) {
	const existingAssets = listAssetsByProject(db, projectId);
	const byTag = new Map(
		existingAssets.map((/** @type {Asset} */ a) => [a.tag_name.toLowerCase(), a])
	);

	// Pass 1: characters, props & locations first so outfits can resolve parent character IDs
	const sortedIncoming = [...(incomingAssets ?? [])].sort((a, b) => {
		const rank = (/** @type {any} */ x) => (x?.asset_type === 'outfit' ? 1 : 0);
		return rank(a) - rank(b);
	});

	for (const item of sortedIncoming) {
		if (!item?.tag_name || !item?.visual_desc) continue;
		const tagName = normalizeTagName(item.tag_name);
		const assetType = resolveAssetType(item.asset_type, tagName);

		let parentAssetId = null;
		if (assetType === 'outfit') {
			const explicitParent = item.parent_tag ? normalizeTagName(item.parent_tag) : '';
			const inferredParent = tagName.includes(':') ? tagName.split(':')[0] : '';
			const baseTag = explicitParent || inferredParent;
			if (baseTag) {
				const parent = byTag.get(baseTag.toLowerCase());
				if (parent && parent.asset_type === 'character') {
					parentAssetId = parent.id;
				}
			}
		}

		const existing = byTag.get(tagName.toLowerCase());
		if (existing) {
			const updated = updateAsset(db, existing.id, {
				asset_type: assetType,
				parent_asset_id: parentAssetId ?? existing.parent_asset_id,
				tag_name: tagName,
				visual_desc: String(item.visual_desc).trim(),
				voice_desc:
					assetType === 'character'
						? String(item.voice_desc ?? '').trim() || existing.voice_desc
						: null,
				image_path: existing.image_path // Always preserve uploaded Character Sheet image!
			});
			if (updated) byTag.set(tagName.toLowerCase(), updated);
		} else {
			const created = createAsset(db, {
				project_id: projectId,
				asset_type: assetType,
				parent_asset_id: parentAssetId,
				tag_name: tagName,
				visual_desc: String(item.visual_desc).trim(),
				voice_desc:
					assetType === 'character'
						? String(item.voice_desc ?? '').trim() || null
						: null,
				image_path: null
			});
			byTag.set(tagName.toLowerCase(), created);
		}
	}

	return listAssetsByProject(db, projectId);
}

/**
 * Apply Stage 1 Showrunner artifact back to `projects`, `assets`, and `episodes`.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {any} artifact
 */
export function applyStage1Artifact(db, episodeId, artifact) {
	const epId = Number(episodeId);
	const episode = getEpisodeById(db, epId);
	if (!episode) {
		throw new Error('Episode not found');
	}
	const project = getProjectById(db, episode.project_id);
	if (!project) {
		throw new Error('Project not found');
	}

	const syncTx = db.transaction(() => {
		let updatedProject = project;
		if (typeof artifact?.global_style === 'string' && artifact.global_style.trim()) {
			updatedProject = updateProject(db, project.id, {
				global_style_prompt: artifact.global_style.trim()
			});
		}

		let updatedEpisode = episode;
		if (typeof artifact?.episode_script === 'string' && artifact.episode_script.trim()) {
			updatedEpisode = updateEpisode(db, epId, {
				raw_script: artifact.episode_script
			});
		}

		const incomingAssets = Array.isArray(artifact?.assets) ? artifact.assets : [];
		const syncedAssets = upsertProjectAssets(db, project.id, incomingAssets);

		return {
			project: updatedProject,
			episode: updatedEpisode,
			assets: syncedAssets
		};
	});

	return syncTx();
}

/**
 * Sync Stage 4 Prompt Engineer `final_shots` into the `shots` table,
 * enriching `shot_size` from Stage 3 `camera_plan` if available.
 * @param {StudioDb} db
 * @param {number | string} episodeId
 * @param {any} artifact
 * @param {any | null} [stage3Artifact]
 * @returns {Shot[]}
 */
export function applyStage4Artifact(db, episodeId, artifact, stage3Artifact = null) {
	const epId = Number(episodeId);
	const rawShots = Array.isArray(artifact?.final_shots) ? artifact.final_shots : [];
	if (rawShots.length === 0) {
		return [];
	}

	const stage3 = stage3Artifact ?? getStageArtifact(db, epId, 3)?.artifact ?? null;
	const cameraPlan = Array.isArray(stage3?.camera_plan) ? stage3.camera_plan : [];
	const cameraByOrder = new Map(
		cameraPlan.map((/** @type {any} */ cam) => [Number(cam.shot_order), cam])
	);

	const normalized = rawShots.map((/** @type {any} */ shot, /** @type {number} */ idx) => {
		const shotOrder = Number.isInteger(shot.shot_order) ? shot.shot_order : idx + 1;
		const cam = cameraByOrder.get(shotOrder);
		const isExtend = idx === 0 ? false : Boolean(shot.is_extend);
		const dialogue = String(shot.dialogue ?? '');

		return {
			shot_order: shotOrder,
			shot_size:
				String(shot.shot_size || cam?.shot_size || 'Medium Shot').trim() || 'Medium Shot',
			used_tags: parseUsedTags(shot.used_tags),
			dialogue,
			estimated_duration: normalizeDurationSeconds(
				shot.estimated_duration,
				estimateSpeechDuration(dialogue)
			),
			image_prompt: isExtend ? '' : String(shot.image_prompt ?? ''),
			video_prompt: String(shot.video_prompt ?? '').trim() || 'Subtle cinematic movement',
			audio_prompt: String(shot.audio_prompt ?? ''),
			is_extend: isExtend,
			is_lipsync: Boolean(shot.is_lipsync),
			status: 'pending'
		};
	});

	return replaceEpisodeShots(db, epId, normalized);
}

/**
 * Persist an entire Story Architect blueprint (new project or continuation episodes),
 * upserting Assets (`character`, `outfit`, `prop`, `location`) and creating Episodes with
 * pre-seeded Stage 1 Showrunner artifacts.
 *
 * @param {StudioDb} db
 * @param {import('#lib/types.js').SeriesBlueprint} blueprint
 * @param {number | string | null} [existingProjectId=null]
 */
export function applySeriesBlueprint(db, blueprint, existingProjectId = null) {
	const applyTx = db.transaction(() => {
		let project = null;
		if (existingProjectId !== null && existingProjectId !== undefined && existingProjectId !== '') {
			project = getProjectById(db, existingProjectId);
			if (!project) {
				throw new Error('Project not found');
			}
		} else {
			project = createProject(db, {
				title: String(blueprint?.project_title ?? '').trim() || 'ซีรีส์ใหม่จาก Story Architect',
				aspect_ratio: String(blueprint?.aspect_ratio ?? '9:16').trim() || '9:16',
				global_style_prompt:
					String(blueprint?.global_style_prompt ?? '').trim() || DEFAULT_STYLE_PROMPT
			});
		}

		const incomingAssets = Array.isArray(blueprint?.assets) ? blueprint.assets : [];
		const assets = upsertProjectAssets(db, project.id, incomingAssets);

		const existingEpisodes = listEpisodesByProject(db, project.id);
		let maxEpNum = existingEpisodes.reduce(
			(/** @type {number} */ max, /** @type {Episode} */ ep) =>
				Math.max(max, Number(ep.episode_number) || 0),
			0
		);

		const stage1Assets = assets.map((/** @type {Asset} */ a) => ({
			tag_name: a.tag_name,
			asset_type: a.asset_type,
			visual_desc: a.visual_desc,
			voice_desc: a.voice_desc ?? ''
		}));

		const incomingEpisodes = Array.isArray(blueprint?.episodes) ? blueprint.episodes : [];
		/** @type {Episode[]} */
		const createdEpisodes = [];
		let continuityUsed = false;
		if (blueprint?.bible_markdown) {
			project = saveProjectBible(db, project.id, blueprint.bible_markdown, { append: true });
		}

		incomingEpisodes.forEach((ep, idx) => {
			const candidateNum = Number(ep?.episode_number);
			const episodeNumber =
				!existingProjectId && Number.isInteger(candidateNum) && candidateNum > maxEpNum
					? candidateNum
					: maxEpNum + 1;
			maxEpNum = episodeNumber;

			const epTitle = String(ep?.title ?? '').trim() || `ตอนที่ ${episodeNumber}`;
			const rawScript = String(ep?.raw_script ?? '').trim();
			const lighting = String(ep?.scene_lighting_override ?? '').trim() || null;

			let createdEp = createEpisode(db, {
				project_id: project.id,
				episode_number: episodeNumber,
				title: epTitle,
				raw_script: rawScript,
				scene_lighting_override: lighting
			});
			// Showrunner foundation: every episode gets its outline; the episode whose
			// full script was written also gets its Continuity Notes.
			const outline = String(ep?.outline ?? ep?.plot_summary ?? '').trim();
			const continuity =
				rawScript && !continuityUsed ? String(blueprint?.continuity_markdown ?? '').trim() : '';
			if (continuity) continuityUsed = true;
			if (outline || continuity) {
				createdEp = updateEpisode(db, createdEp.id, { outline, continuity_md: continuity });
			}

			const stage1Artifact = {
				global_style: project.global_style_prompt,
				assets: stage1Assets,
				episode_script: createdEp.raw_script
			};
			upsertStageArtifact(db, createdEp.id, 1, stage1Artifact);

			const t1 = getOrCreateAgentThread(db, createdEp.id, 1);
			const summaryNote = outline ? `\nสรุปพล็อต: ${outline}` : '';
			appendAgentMessage(db, {
				thread_id: t1.id,
				role: 'assistant',
				content: `Story Architect วางโครงเรื่อง EP ${createdEp.episode_number}: "${createdEp.title}" พร้อม Asset Bible (${assets.length} รายการ) เรียบร้อยแล้ว${summaryNote}`,
				artifact_snapshot: stage1Artifact
			});

			appendDirectorMessage(db, {
				episode_id: createdEp.id,
				role: 'assistant',
				content: `เตรียมโครงเรื่องและบท EP ${createdEp.episode_number}: "${createdEp.title}" พร้อมตัวละคร พร็อพ และฉาก (${assets.length} รายการ) เรียบร้อยแล้ว\n\nอยากให้เริ่มสร้างช็อตทั้งหมดเลย หรือปรับแก้จุดไหนพิมพ์บอกได้เลยครับ`,
				action_type: 'chat_only',
				meta: {
					steps: [
						`ออกแบบบท EP ${createdEp.episode_number}`,
						`เตรียม Asset ${assets.length} รายการ`
					]
				}
			});

			createdEpisodes.push(createdEp);
		});

		return {
			project,
			assets,
			episodes: createdEpisodes
		};
	});

	return applyTx();
}

// ============================================================================
// Optional Explicit Demo Project Seeder
// ============================================================================

/**
 * Create a realistic starter Melolo-style vertical drama project when explicitly requested.
 * @param {StudioDb} [db]
 */
export function seedDemoProject(db = getDb()) {
	const seedTx = db.transaction(() => {
		const project = createProject(db, {
			title: 'ลับหลังม่านเวลา (Demo)',
			aspect_ratio: '9:16',
			global_style_prompt:
				'Vertical 9:16, 35mm anamorphic cinema drama, moody amber-teal chiaroscuro lighting, shallow depth of field, sharp skin texture'
		});

		const kin = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Kin',
			visual_desc:
				'Thai male lead, late 20s, sharp jawline, intense dark eyes, neat comma hairstyle, subtle scar near left eyebrow',
			voice_desc:
				'Deep calm baritone, restrained cold authority, measured pacing with crisp diction'
		});

		const kinSuit = createAsset(db, {
			project_id: project.id,
			asset_type: 'outfit',
			parent_asset_id: kin.id,
			tag_name: '@Kin:Suit',
			visual_desc:
				'Tailored charcoal three-piece wool suit, black silk shirt with top button undone, vintage gold chronograph watch on left wrist'
		});

		const ploy = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Ploy',
			visual_desc:
				'Thai female lead, mid 20s, expressive almond eyes, soft wavy dark chestnut hair, delicate pearl earrings, determined expression',
			voice_desc:
				'Clear emotional alto, trembling vulnerability shifting into sharp defiance'
		});

		const watchStore = createAsset(db, {
			project_id: project.id,
			asset_type: 'location',
			tag_name: '@BG_WatchStore',
			visual_desc:
				'Luxury vintage watch boutique at night, dark walnut display cabinets, warm brass spotlights, rain-streaked glass storefront reflecting neon street lights'
		});

		const velvetBox = createAsset(db, {
			project_id: project.id,
			asset_type: 'prop',
			tag_name: '@Prop_VelvetWatchBox',
			visual_desc:
				'Matte black velvet watch box with brushed gold clasp and engraved monogram, subtle damp smudge along the front edge'
		});

		const episode = createEpisode(db, {
			project_id: project.id,
			episode_number: 1,
			title: 'นาฬิกาที่หายไป',
			raw_script: [
				'ฉาก: ร้านนาฬิกาหรูตอนกลางคืน ฝนตกนอกกระจก',
				'[Opening Hook] คินวางกล่องกำมะหยี่สีดำลงบนเคาน์เตอร์กระจกอย่างใจเย็น',
				'คิน: นาฬิกาเรือนนี้... เธอขโมยมันไปจากห้องทำงานฉันใช่ไหม',
				'พลอยกำมือแน่น พยายามกลั้นน้ำตา ก่อนเงยหน้าสบตาคิน',
				'พลอย: ถ้าฉันบอกว่าฉันไม่ได้เอาไป คุณจะเชื่อไหมล่ะ!',
				'คินก้าวเข้ามาใกล้จนเหลือระยะไม่ถึงคืบ ไฟส้มสะท้อนแววตาเย็นชา',
				'คิน: งั้นอธิบายมาสิ... ว่าทำไมลายนิ้วมือเธอถึงอยู่บนกล่องนี้'
			].join('\n'),
			scene_lighting_override:
				'Rainy midnight boutique interior, warm 3200K showcase rim light vs cool 5600K window rain reflections'
		});

		replaceEpisodeShots(db, episode.id, [
			{
				shot_order: 1,
				shot_size: 'Close-Up',
				used_tags: [kinSuit.tag_name, velvetBox.tag_name, watchStore.tag_name],
				is_extend: false,
				is_lipsync: false,
				dialogue: '',
				estimated_duration: 2,
				image_prompt:
					'Vertical 9:16, 35mm anamorphic cinema drama, Close-Up of @Kin:Suit placing @Prop_VelvetWatchBox onto a glass display counter inside @BG_WatchStore, warm brass rim lighting on vintage gold chronograph wrist, rain droplets visible on dark storefront window behind, shallow depth of field',
				video_prompt:
					'Slow deliberate downward push-in camera onto the velvet box as steady hands release it smoothly on the glass counter, subtle reflections shimmering across rain-streaked glass',
				audio_prompt: '[SFX] Heavy rain pattering on storefront glass, soft velvet thud on glass counter, tense low cello drone'
			},
			{
				shot_order: 2,
				shot_size: 'Medium Close-Up',
				used_tags: [kinSuit.tag_name, watchStore.tag_name],
				is_extend: false,
				is_lipsync: true,
				dialogue: 'คิน: นาฬิกาเรือนนี้... เธอขโมยมันไปจากห้องทำงานฉันใช่ไหม',
				estimated_duration: 3,
				image_prompt:
					'Vertical 9:16, 35mm anamorphic cinema drama, Medium Close-Up of Thai male lead @Kin:Suit standing behind display counter in @BG_WatchStore, sharp jawline lit by warm amber brass lamp, cold composed gaze directed off-camera toward listener, dark walnut shelves blurred in background',
				video_prompt:
					'Subtle micro dolly-in toward his eyes as he tilts his chin slightly down, calm controlled breathing and natural lip movement while maintaining piercing eye contact',
				audio_prompt: '[Deep calm baritone, icy suspicion] measured delivery with slight pause after first clause'
			},
			{
				shot_order: 3,
				shot_size: 'Close-Up',
				used_tags: [ploy.tag_name, watchStore.tag_name],
				is_extend: false,
				is_lipsync: true,
				dialogue: 'พลอย: ถ้าฉันบอกว่าฉันไม่ได้เอาไป คุณจะเชื่อไหมล่ะ!',
				estimated_duration: 3,
				image_prompt:
					'Vertical 9:16, 35mm anamorphic cinema drama, emotional Close-Up of @Ploy inside @BG_WatchStore, cool rainy blue fill light on one cheek and warm amber reflection in glistening eyes, wavy chestnut hair framing determined face, pearl earrings catching soft glint',
				video_prompt:
					'Gentle handheld tremor camera holding tight on her face as she lifts her chin defiantly and blinks back emotion',
				audio_prompt: '[Emotional alto, defiant yet hurt] voice cracks slightly before rising sharply at the end'
			},
			{
				shot_order: 4,
				shot_size: 'Over-the-Shoulder',
				used_tags: [kinSuit.tag_name, ploy.tag_name, velvetBox.tag_name, watchStore.tag_name],
				is_extend: true,
				is_lipsync: false,
				dialogue: 'คิน: งั้นอธิบายมาสิ... ว่าทำไมลายนิ้วมือเธอถึงอยู่บนกล่องนี้',
				estimated_duration: 4,
				image_prompt: '',
				video_prompt:
					'Smooth continuous camera rack-focus shift past @Ploy shoulder as @Kin:Suit leans slowly forward over @Prop_VelvetWatchBox into warm amber shadow, tension peaking right before cut to black',
				audio_prompt: '[Cold whispered intensity] sharp orchestral sting on final syllable, rain ambience fading under heartbeat pulse'
			}
		]);

		// Seed starter 4-Stage Agent Artifacts & Messages for Demo EP 1
		const demoStage1 = {
			global_style: project.global_style_prompt,
			assets: [
				{
					tag_name: '@Kin',
					asset_type: 'character',
					visual_desc: kin.visual_desc,
					voice_desc: kin.voice_desc
				},
				{
					tag_name: '@Kin:Suit',
					asset_type: 'outfit',
					visual_desc: `${kin.visual_desc}, wearing ${kinSuit.visual_desc}`,
					voice_desc: kin.voice_desc
				},
				{
					tag_name: '@Ploy',
					asset_type: 'character',
					visual_desc: ploy.visual_desc,
					voice_desc: ploy.voice_desc
				},
				{
					tag_name: '@Prop_VelvetWatchBox',
					asset_type: 'prop',
					visual_desc: velvetBox.visual_desc,
					voice_desc: ''
				},
				{
					tag_name: '@BG_WatchStore',
					asset_type: 'location',
					visual_desc: watchStore.visual_desc,
					voice_desc: ''
				}
			],
			episode_script: episode.raw_script
		};

		const demoStage2 = {
			beats: [
				{
					shot_order: 1,
					used_tags: ['@Kin:Suit', '@Prop_VelvetWatchBox', '@BG_WatchStore'],
					dialogue: '',
					estimated_duration: 2,
					is_lipsync: false,
					acting_direction: {
						facial_expression: 'Off-camera calm authority',
						body_action: 'Slowly places a black velvet watch box onto the glass display counter'
					},
					continuity_state:
						'Kin stands on screen-left behind counter (velvet box now on center glass); Ploy stands on screen-right.'
				},
				{
					shot_order: 2,
					used_tags: ['@Kin:Suit', '@BG_WatchStore'],
					dialogue: 'คิน: นาฬิกาเรือนนี้... เธอขโมยมันไปจากห้องทำงานฉันใช่ไหม',
					estimated_duration: 3,
					is_lipsync: true,
					acting_direction: {
						facial_expression: 'Narrowed dark eyes, clenched jaw, cold unblinking stare',
						body_action: 'Rests fingertips lightly on the velvet box, leaning slightly forward'
					},
					continuity_state:
						'Kin remains on screen-left with fingertips on the box; Ploy faces him on screen-right.'
				},
				{
					shot_order: 3,
					used_tags: ['@Ploy', '@BG_WatchStore'],
					dialogue: 'พลอย: ถ้าฉันบอกว่าฉันไม่ได้เอาไป คุณจะเชื่อไหมล่ะ!',
					estimated_duration: 3,
					is_lipsync: true,
					acting_direction: {
						facial_expression: 'Glistening eyes, trembling lower lip turning into sharp defiance',
						body_action: 'Clenches fists at her sides and lifts her chin to meet his gaze'
					},
					continuity_state:
						'Ploy stays on screen-right facing left toward Kin; fists clenched below frame.'
				},
				{
					shot_order: 4,
					used_tags: ['@Kin:Suit', '@Ploy', '@Prop_VelvetWatchBox', '@BG_WatchStore'],
					dialogue: 'คิน: งั้นอธิบายมาสิ... ว่าทำไมลายนิ้วมือเธอถึงอยู่บนกล่องนี้',
					estimated_duration: 4,
					is_lipsync: false,
					acting_direction: {
						facial_expression: 'Ice-cold half-smirk, unblinking scrutiny',
						body_action: 'Steps closer into warm amber shadow until inches from Ploy'
					},
					continuity_state:
						'Over-the-shoulder past Ploy (screen-right foreground) onto Kin (screen-left); velvet box remains between them.'
				}
			]
		};

		const demoStage3 = {
			camera_plan: [
				{
					shot_order: 1,
					shot_size: 'Close-Up',
					camera_angle: 'High-angle 35-degree macro on glass counter',
					camera_movement: 'Slow deliberate downward push-in onto velvet box',
					lighting_note: 'Warm 3200K brass showcase rim light against cool rain reflections',
					is_extend: false
				},
				{
					shot_order: 2,
					shot_size: 'Medium Close-Up',
					camera_angle: 'Slight low angle favoring Kin',
					camera_movement: 'Subtle micro dolly-in toward eyes',
					lighting_note: 'Amber key light carving jawline; cool cyan fill on background cabinets',
					is_extend: false
				},
				{
					shot_order: 3,
					shot_size: 'Close-Up',
					camera_angle: 'Eye-level tight vertical framing on Ploy',
					camera_movement: 'Gentle handheld tension tremor',
					lighting_note: 'Cool rainy window fill on left cheek, warm showcase glint in eyes',
					is_extend: false
				},
				{
					shot_order: 4,
					shot_size: 'Over-the-Shoulder',
					camera_angle: 'Over Ploy shoulder looking toward Kin',
					camera_movement: 'Smooth continuous rack-focus push-in',
					lighting_note: 'Deep chiaroscuro amber-teal contrast peaking at cut to black',
					is_extend: true
				}
			]
		};

		const seededShots = listShotsByEpisode(db, episode.id);
		const demoStage4 = {
			final_shots: seededShots.map((/** @type {Shot} */ s) => ({
				shot_order: s.shot_order,
				used_tags: s.used_tags,
				is_extend: s.is_extend,
				is_lipsync: s.is_lipsync,
				estimated_duration: s.estimated_duration,
				dialogue: s.dialogue,
				image_prompt: s.image_prompt,
				video_prompt: s.video_prompt,
				audio_prompt: s.audio_prompt
			}))
		};

		upsertStageArtifact(db, episode.id, 1, demoStage1);
		upsertStageArtifact(db, episode.id, 2, demoStage2);
		upsertStageArtifact(db, episode.id, 3, demoStage3);
		upsertStageArtifact(db, episode.id, 4, demoStage4);

		const t1 = getOrCreateAgentThread(db, episode.id, 1);
		appendAgentMessage(db, {
			thread_id: t1.id,
			role: 'assistant',
			content:
				'วางโครงเรื่อง ตัวละคร (@Kin, @Kin:Suit, @Ploy) ฉาก @BG_WatchStore และบทเปิดตอน EP 1 เรียบร้อยแล้ว สามารถสั่งแก้ในแชตหรือส่งต่อไป Stage 2 ได้เลยครับ',
			artifact_snapshot: demoStage1
		});
		const t2 = getOrCreateAgentThread(db, episode.id, 2);
		appendAgentMessage(db, {
			thread_id: t2.id,
			role: 'assistant',
			content:
				'ซอยบทเป็น 4 บีตพร้อม Micro-Acting, Continuity State และมาร์ก Lip-Sync 2 ช็อตสำคัญเรียบร้อยครับ',
			artifact_snapshot: demoStage2
		});
		const t3 = getOrCreateAgentThread(db, episode.id, 3);
		appendAgentMessage(db, {
			thread_id: t3.id,
			role: 'assistant',
			content:
				'วางมุมกล้องแนวตั้ง 9:16 ครบ 4 ช็อต พร้อมตั้งค่า Shot #4 เป็น Extend ต่อเฟรมและเลี่ยงเฟรมเสี่ยงบล็อกแล้วครับ',
			artifact_snapshot: demoStage3
		});
		const t4 = getOrCreateAgentThread(db, episode.id, 4);
		appendAgentMessage(db, {
			thread_id: t4.id,
			role: 'assistant',
			content:
				'ประกอบ Prompt ทั้ง 3 ช่อง (Omni 1.2, Veo, Audio/SFX) ครบทั้ง 4 ช็อตและซิงค์ลงตารางผลิตด้านขวาแล้วครับ',
			artifact_snapshot: demoStage4
		});

		appendDirectorMessage(db, {
			episode_id: episode.id,
			role: 'assistant',
			content:
				'สวัสดีครับ! ฉันเตรียมบท ตัวละคร (@Kin, @Ploy) พร็อพ @Prop_VelvetWatchBox ฉาก @BG_WatchStore และช็อตพร้อม Prompt ไว้ให้ครบ 4 ช็อตแล้ว\n\nอยากให้เพิ่มช็อตดราม่า ปรับอารมณ์ตัวละคร หรือคิด EP 2 ต่อจากตอนจบ พิมพ์คุยได้เลยครับ',
			action_type: 'chat_only',
			meta: {
				steps: ['เตรียม Asset 5 รายการ', 'สร้าง 4 ช็อตพร้อม Prompt 3 ช่อง']
			}
		});

		return { project, episode };
	});

	return seedTx();
}
