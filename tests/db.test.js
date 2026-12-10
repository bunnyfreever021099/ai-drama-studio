import Database from 'better-sqlite3';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import {
	applySeriesBlueprint,
	createDatabase,
	getOrCreateOAuthSession,
	saveOAuthTokens,
	clearOAuthTokens,
	createProject,
	getProjectById,
	listProjectsWithSummaries,
	deleteProject,
	createAsset,
	listAssetsByProject,
	updateAsset,
	deleteAsset,
	createEpisode,
	listEpisodesByProject,
	replaceEpisodeShots,
	createShot,
	listShotsByEpisode,
	updateShot,
	getPreviousShot,
	getEpisodeAgentState,
	seedDemoProject
} from '#lib/server/db.js';

describe('SQLite Database Layer', () => {
	/** @type {import('better-sqlite3').Database} */
	let db;

	beforeEach(() => {
		db = createDatabase(':memory:');
	});

	afterEach(() => {
		db.close();
	});

	it('creates all 5 required tables and enables foreign_keys', () => {
		const tables = db
			.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`)
			.all()
			.map((row) => row.name);

		expect(tables).toContain('oauth_session');
		expect(tables).toContain('projects');
		expect(tables).toContain('assets');
		expect(tables).toContain('episodes');
		expect(tables).toContain('shots');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
	});

	it('enforces single-row oauth_session with urn:uuid host_id and preserves host_id/client_id on logout', () => {
		const initial = getOrCreateOAuthSession(db);
		expect(initial.id).toBe(1);
		expect(initial.client_id).toBe('dynamic_agent_client');
		expect(initial.host_id).toMatch(/^urn:uuid:/);

		// Legacy bare UUID row should auto-migrate to urn:uuid:
		db.prepare(`UPDATE oauth_session SET host_id = 'legacy-bare-uuid' WHERE id = 1`).run();
		const migrated = getOrCreateOAuthSession(db);
		expect(migrated.host_id).toBe('urn:uuid:legacy-bare-uuid');

		expect(() => {
			db.prepare(`INSERT INTO oauth_session (id, host_id) VALUES (2, 'bad')`).run();
		}).toThrow();

		const saved = saveOAuthTokens(db, {
			client_id: 'dyn_client_123',
			access_token: 'tok_abc',
			refresh_token: 'ref_xyz',
			expires_at: 9999999999,
			user_email: 'director@example.com',
			has_plan_scope: 1
		});
		expect(saved.client_id).toBe('dyn_client_123');
		expect(saved.user_email).toBe('director@example.com');
		expect(saved.has_plan_scope).toBe(1);

		const cleared = clearOAuthTokens(db);
		expect(cleared.host_id).toBe(migrated.host_id);
		expect(cleared.client_id).toBe('dyn_client_123');
		expect(cleared.access_token).toBeNull();
		expect(cleared.refresh_token).toBeNull();
		expect(cleared.has_plan_scope).toBe(0);
	});

	it('enforces UNIQUE(project_id, tag_name) and cascades deletes across projects, characters, episodes, and shots', () => {
		const project = createProject(db, { title: 'Test Drama' });
		const kin = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: 'Kin',
			visual_desc: 'Sharp jawline Thai lead',
			voice_desc: 'Deep baritone'
		});
		expect(kin.tag_name).toBe('@Kin');

		const kinSuit = createAsset(db, {
			project_id: project.id,
			asset_type: 'outfit',
			parent_asset_id: kin.id,
			tag_name: '@Kin:Suit',
			visual_desc: 'Charcoal wool suit'
		});
		expect(kinSuit.parent_asset_id).toBe(kin.id);

		expect(() =>
			createAsset(db, {
				project_id: project.id,
				asset_type: 'location',
				tag_name: '@Kin',
				visual_desc: 'Duplicate tag'
			})
		).toThrow();

		// Deleting character cascades to its child outfit
		deleteAsset(db, kin.id);
		expect(listAssetsByProject(db, project.id)).toHaveLength(0);

		const ep = createEpisode(db, { project_id: project.id, title: 'EP1' });
		expect(ep.episode_number).toBe(1);

		const shots = replaceEpisodeShots(db, ep.id, [
			{
				shot_order: 1,
				shot_size: 'Close-Up',
				used_tags: ['@Kin:Suit'],
				dialogue: 'สวัสดี',
				estimated_duration: 2.2,
				image_prompt: 'Close up',
				video_prompt: 'Slow push in',
				audio_prompt: 'Tense',
				is_extend: false,
				is_lipsync: true
			},
			{
				shot_order: 2,
				shot_size: 'Medium Shot',
				used_tags: ['@Kin:Suit'],
				dialogue: 'ไปเถอะ',
				estimated_duration: 2.0,
				image_prompt: 'Should be cleared by extend',
				video_prompt: 'Extend motion',
				audio_prompt: 'Calm',
				is_extend: true,
				is_lipsync: false
			}
		]);

		expect(shots).toHaveLength(2);
		expect(shots[0].is_lipsync).toBe(true);
		expect(shots[1].is_extend).toBe(true);
		expect(shots[1].image_prompt).toBe('');

		const prev = getPreviousShot(db, ep.id, 2);
		expect(prev?.shot_order).toBe(1);

		const updated = updateShot(db, shots[0].id, { status: 'completed' });
		expect(updated.status).toBe('completed');

		const summaries = listProjectsWithSummaries(db);
		expect(summaries[0].episodes[0].shot_count).toBe(2);
		expect(summaries[0].episodes[0].completed_shot_count).toBe(1);

		// Deleting project cascades everything
		expect(deleteProject(db, project.id)).toBe(true);
		expect(getProjectById(db, project.id)).toBeNull();
		expect(listEpisodesByProject(db, project.id)).toHaveLength(0);
		expect(listShotsByEpisode(db, ep.id)).toHaveLength(0);
	});

	it('updates asset type from outfit to location cleanly', () => {
		const project = createProject(db, { title: 'Update Asset Test' });
		const char = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Ploy',
			visual_desc: 'Female lead',
			voice_desc: 'Alto'
		});
		const outfit = createAsset(db, {
			project_id: project.id,
			asset_type: 'outfit',
			parent_asset_id: char.id,
			tag_name: '@Ploy:Gown',
			visual_desc: 'Red silk evening gown'
		});

		const updated = updateAsset(db, outfit.id, {
			asset_type: 'location',
			tag_name: '@BG_Ballroom',
			visual_desc: 'Grand chandelier ballroom'
		});

		expect(updated.asset_type).toBe('location');
		expect(updated.parent_asset_id).toBeNull();
		expect(updated.voice_desc).toBeNull();
		expect(updated.tag_name).toBe('@BG_Ballroom');
	});

	it('seeds explicit demo project with prop asset and whole-integer shot durations', () => {
		const { project, episode } = seedDemoProject(db);
		expect(project.title).toContain('Demo');
		const assets = listAssetsByProject(db, project.id);
		const shots = listShotsByEpisode(db, episode.id);
		expect(assets.some((a) => a.asset_type === 'prop')).toBe(true);
		expect(shots.length).toBeGreaterThanOrEqual(4);
		expect(shots.every((s) => Number.isInteger(s.estimated_duration))).toBe(true);
	});

	it('supports prop assets, asset ordering, and whole-integer shot durations', () => {
		const project = createProject(db, { title: 'Props & Timing Test' });
		const ep = createEpisode(db, { project_id: project.id, title: 'EP 1' });

		createAsset(db, {
			project_id: project.id,
			asset_type: 'location',
			tag_name: '@BG_Lobby',
			visual_desc: 'Marble hotel lobby'
		});
		createAsset(db, {
			project_id: project.id,
			asset_type: 'prop',
			tag_name: '@Prop_GoldKey',
			visual_desc: 'Antique brass skeleton key'
		});
		const lead = createAsset(db, {
			project_id: project.id,
			asset_type: 'character',
			tag_name: '@Arthit',
			visual_desc: 'Thai detective'
		});
		createAsset(db, {
			project_id: project.id,
			asset_type: 'outfit',
			parent_asset_id: lead.id,
			tag_name: '@Arthit:Coat',
			visual_desc: 'Dark trench coat'
		});

		const orderedTypes = listAssetsByProject(db, project.id).map((a) => a.asset_type);
		expect(orderedTypes).toEqual(['character', 'outfit', 'prop', 'location']);

		const shot = createShot(db, {
			episode_id: ep.id,
			shot_size: 'Close-Up',
			used_tags: ['@Prop_GoldKey'],
			estimated_duration: 2.6,
			video_prompt: 'Focus pull onto brass key'
		});
		expect(shot.estimated_duration).toBe(3);

		const patched = updateShot(db, shot.id, { estimated_duration: 4.2 });
		expect(patched.estimated_duration).toBe(4);
	});

	it('migrates legacy 3-type assets table to support prop with zero data loss or FK violations', () => {
		const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ads-migrate-'));
		const dbFile = path.join(tmpDir, 'legacy.db');

		try {
			const legacy = new Database(dbFile);
			legacy.exec(`
				CREATE TABLE projects (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					title TEXT NOT NULL,
					aspect_ratio TEXT NOT NULL DEFAULT '9:16',
					global_style_prompt TEXT NOT NULL DEFAULT '9:16 cinema',
					created_at DATETIME DEFAULT CURRENT_TIMESTAMP
				);
				CREATE TABLE assets (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					project_id INTEGER NOT NULL,
					asset_type TEXT CHECK(asset_type IN ('character', 'outfit', 'location')) NOT NULL,
					parent_asset_id INTEGER,
					tag_name TEXT NOT NULL,
					visual_desc TEXT NOT NULL,
					voice_desc TEXT,
					image_path TEXT,
					UNIQUE(project_id, tag_name),
					FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
					FOREIGN KEY (parent_asset_id) REFERENCES assets(id) ON DELETE CASCADE
				);
				CREATE TABLE episodes (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					project_id INTEGER NOT NULL,
					episode_number INTEGER NOT NULL,
					title TEXT,
					raw_script TEXT,
					scene_lighting_override TEXT,
					created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
					FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
				);
				CREATE TABLE shots (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					episode_id INTEGER NOT NULL,
					shot_order INTEGER NOT NULL,
					shot_size TEXT NOT NULL,
					used_tags TEXT NOT NULL DEFAULT '[]',
					dialogue TEXT,
					estimated_duration REAL DEFAULT 3.0,
					image_prompt TEXT,
					video_prompt TEXT NOT NULL,
					audio_prompt TEXT,
					is_extend INTEGER DEFAULT 0,
					is_lipsync INTEGER DEFAULT 0,
					status TEXT CHECK(status IN ('pending', 'keyframe_done', 'video_done', 'completed')) DEFAULT 'pending',
					FOREIGN KEY (episode_id) REFERENCES episodes(id) ON DELETE CASCADE
				);
			`);
			legacy
				.prepare(`INSERT INTO projects (id, title) VALUES (1, 'Legacy Drama')`)
				.run();
			legacy
				.prepare(
					`INSERT INTO assets (id, project_id, asset_type, tag_name, visual_desc, image_path) VALUES (10, 1, 'character', '@LegacyLead', 'Lead', '/uploads/lead.png')`
				)
				.run();
			legacy
				.prepare(`INSERT INTO episodes (id, project_id, episode_number, title) VALUES (20, 1, 1, 'EP1')`)
				.run();
			legacy
				.prepare(
					`INSERT INTO shots (id, episode_id, shot_order, shot_size, estimated_duration, video_prompt) VALUES (30, 20, 1, 'Close-Up', 2.5, 'Motion')`
				)
				.run();
			legacy.close();

			const migrated = createDatabase(dbFile);
			try {
				expect(migrated.pragma('foreign_key_check')).toEqual([]);
				expect(migrated.pragma('foreign_keys', { simple: true })).toBe(1);

				const existingAssets = listAssetsByProject(migrated, 1);
				expect(existingAssets).toHaveLength(1);
				expect(existingAssets[0].tag_name).toBe('@LegacyLead');
				expect(existingAssets[0].image_path).toBe('/uploads/lead.png');

				const shots = listShotsByEpisode(migrated, 20);
				expect(shots[0].estimated_duration).toBe(3);

				const newProp = createAsset(migrated, {
					project_id: 1,
					asset_type: 'prop',
					tag_name: '@Prop_Contract',
					visual_desc: 'Signed heirloom contract'
				});
				expect(newProp.asset_type).toBe('prop');
				expect(migrated.pragma('foreign_key_check')).toEqual([]);
			} finally {
				migrated.close();
			}
		} finally {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		}
	});

	it('applies SeriesBlueprint for new projects and continuation episodes while preserving images', () => {
		const initial = applySeriesBlueprint(db, {
			project_title: 'เงาพินัยกรรม',
			logline: 'ทายาทความจำเสื่อมกลับมาทวงสมบัติ',
			aspect_ratio: '9:16',
			global_style_prompt: 'Vertical 9:16, neo-noir',
			assets: [
				{
					asset_type: 'character',
					tag_name: '@Narin',
					parent_tag: '',
					visual_desc: 'Thai heroine, sharp eyes',
					voice_desc: 'Calm alto'
				},
				{
					asset_type: 'outfit',
					tag_name: '@Narin:BlackCoat',
					parent_tag: '@Narin',
					visual_desc: 'Long black trench coat',
					voice_desc: ''
				},
				{
					asset_type: 'prop',
					tag_name: '@Prop_WaxSeal',
					parent_tag: '',
					visual_desc: 'Crimson wax-sealed envelope',
					voice_desc: ''
				},
				{
					asset_type: 'location',
					tag_name: '@BG_Manor',
					parent_tag: '',
					visual_desc: 'Candlelit wooden study',
					voice_desc: ''
				}
			],
			episodes: [
				{
					episode_number: 1,
					title: 'จดหมายปิดผนึก',
					plot_summary: 'เปิดซองพินัยกรรม',
					raw_script: 'นริน: เปิดอ่านสิ!',
					scene_lighting_override: 'Candlelight'
				},
				{
					episode_number: 2,
					title: 'พยานหายตัว',
					plot_summary: 'เจอเบาะแสใหม่',
					raw_script: 'นริน: เขาหายไปไหน',
					scene_lighting_override: 'Moonlight'
				}
			]
		});

		expect(initial.project.title).toBe('เงาพินัยกรรม');
		expect(initial.assets).toHaveLength(4);
		expect(initial.episodes).toHaveLength(2);

		const narinAsset = initial.assets.find((a) => a.tag_name === '@Narin');
		const outfitAsset = initial.assets.find((a) => a.tag_name === '@Narin:BlackCoat');
		expect(outfitAsset?.parent_asset_id).toBe(narinAsset?.id);

		// Simulate user uploading a reference image to @Narin before continuing
		updateAsset(db, narinAsset.id, { image_path: '/uploads/narin_sheet.png' });

		// Verify Stage 1 was pre-seeded
		const ep1Stages = getEpisodeAgentState(db, initial.episodes[0].id);
		expect(ep1Stages.find((s) => s.stage === 1)?.artifact?.episode_script).toBe('นริน: เปิดอ่านสิ!');

		// Continue existing series with EP 3 and a new prop
		const continued = applySeriesBlueprint(
			db,
			{
				project_title: 'Ignored on existing',
				logline: 'EP 3 escalation',
				aspect_ratio: '9:16',
				global_style_prompt: 'Ignored',
				assets: [
					{
						asset_type: 'character',
						tag_name: '@Narin',
						parent_tag: '',
						visual_desc: 'Thai heroine, updated scar detail',
						voice_desc: 'Calm alto'
					},
					{
						asset_type: 'prop',
						tag_name: '@Prop_VoiceRecorder',
						parent_tag: '',
						visual_desc: 'Matte silver microcassette recorder',
						voice_desc: ''
					}
				],
				episodes: [
					{
						episode_number: 1,
						title: 'หลักฐานเสียง',
						plot_summary: 'เปิดเทปลับกลางห้อง',
						raw_script: 'นริน: ฟังนี่ให้ดี',
						scene_lighting_override: ''
					}
				]
			},
			initial.project.id
		);

		expect(continued.project.title).toBe('เงาพินัยกรรม');
		expect(continued.episodes[0].episode_number).toBe(3);
		const reloadedNarin = continued.assets.find((a) => a.tag_name === '@Narin');
		expect(reloadedNarin?.image_path).toBe('/uploads/narin_sheet.png');
		expect(continued.assets.some((a) => a.tag_name === '@Prop_VoiceRecorder')).toBe(true);
	});
});
