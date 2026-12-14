/**
 * Shared JSDoc Type Definitions for AI Drama Studio.
 */

/**
 * @typedef {{
 *   pragma: (source: string, options?: any) => any,
 *   exec: (source: string) => any,
 *   prepare: (source: string) => any,
 *   transaction: <F extends (...args: any[]) => any>(fn: F) => F,
 *   close: () => void
 * }} StudioDb
 *
 * @typedef {{
 *   connected: boolean,
 *   userEmail: string | null,
 *   hasPlanScope: boolean,
 *   expiresAt: number | null,
 *   clientId: string,
 *   usingEnvApiKey: boolean
 * }} AuthStatus
 *
 * @typedef {'character' | 'outfit' | 'location' | 'prop'} AssetType
 *
 * @typedef {{
 *   id: number,
 *   project_id: number,
 *   asset_type: AssetType,
 *   parent_asset_id: number | null,
 *   parent_tag_name?: string | null,
 *   tag_name: string,
 *   visual_desc: string,
 *   voice_desc?: string | null,
 *   image_path?: string | null,
 *   sheet_prompt?: string | null
 * }} Asset
 *
 * @typedef {{
 *   id: number,
 *   project_id: number,
 *   episode_number: number,
 *   title?: string | null,
 *   raw_script?: string | null,
 *   scene_lighting_override?: string | null,
 *   outline?: string | null,
 *   continuity_md?: string | null,
 *   created_at?: string,
 *   shot_count?: number,
 *   completed_shot_count?: number
 * }} Episode
 *
 * @typedef {{
 *   id: number,
 *   title: string,
 *   aspect_ratio: string,
 *   global_style_prompt: string,
 *   bible_md?: string | null,
 *   created_at?: string,
 *   asset_count?: number,
 *   episode_count?: number,
 *   episodes?: Episode[]
 * }} Project
 *
 * @typedef {'pending' | 'keyframe_done' | 'video_done' | 'completed'} ShotStatus
 *
 * @typedef {{
 *   id: number,
 *   episode_id: number,
 *   shot_order: number,
 *   shot_size: string,
 *   used_tags: string[],
 *   dialogue: string,
 *   estimated_duration: number,
 *   image_prompt: string,
 *   video_prompt: string,
 *   audio_prompt: string,
 *   is_extend: boolean,
 *   is_lipsync: boolean,
 *   status: ShotStatus
 * }} Shot
 *
 * @typedef {{
 *   grid_prompt: string,
 *   panel_notes: {
 *     top_left: string,
 *     top_right: string,
 *     bottom_left: string,
 *     bottom_right: string
 *   },
 *   negative_guidance?: string,
 *   consistency_checklist?: string[],
 *   shots?: Shot[],
 *   referenceAssets?: Asset[],
 *   model?: string
 * }} GridResult
 *
 * @typedef {1 | 2 | 3 | 4} AgentStage
 *
 * @typedef {{
 *   id: number,
 *   episode_id: number,
 *   stage: AgentStage,
 *   title: string,
 *   created_at?: string,
 *   updated_at?: string
 * }} AgentThread
 *
 * @typedef {{
 *   id: number,
 *   thread_id: number,
 *   role: 'user' | 'assistant',
 *   content: string,
 *   artifact_snapshot?: any,
 *   model?: string | null,
 *   created_at?: string
 * }} AgentMessage
 *
 * @typedef {{
 *   id: number,
 *   episode_id: number,
 *   stage: AgentStage,
 *   artifact: any,
 *   version: number,
 *   updated_at?: string
 * }} StageArtifact
 *
 * @typedef {{
 *   stage: AgentStage,
 *   thread: AgentThread,
 *   messages: AgentMessage[],
 *   artifact: any | null,
 *   version: number,
 *   updated_at: string | null
 * }} StageState
 *
 * @typedef {{
 *   stage: AgentStage,
 *   key: string,
 *   name: string,
 *   roleTitle: string,
 *   subtitle: string,
 *   skillFile: string,
 *   quickPrompts: string[],
 *   handoffPrompt: string
 * }} StageMeta
 *
 * @typedef {{
 *   episode_number: number,
 *   title: string,
 *   outline?: string,
 *   plot_summary?: string,
 *   raw_script: string,
 *   scene_lighting_override: string
 * }} SeriesEpisodeBlueprint
 *
 * @typedef {{
 *   project_title: string,
 *   logline: string,
 *   aspect_ratio: string,
 *   global_style_prompt: string,
 *   assets: Array<{
 *     asset_type: AssetType,
 *     tag_name: string,
 *     parent_tag: string,
 *     visual_desc: string,
 *     voice_desc: string
 *   }>,
 *   episodes: SeriesEpisodeBlueprint[],
 *   bible_markdown?: string,
 *   continuity_markdown?: string
 * }} SeriesBlueprint
 *
 * @typedef {'chat_only' | 'full_episode_production' | 'update_assets_and_script' | 'edit_shots' | 'create_next_episode'} DirectorAction
 *
 * @typedef {{
 *   id: number,
 *   episode_id: number,
 *   role: 'user' | 'assistant',
 *   content: string,
 *   action_type?: string | null,
 *   meta?: {
 *     steps?: string[],
 *     editedShotOrders?: number[],
 *     createdEpisode?: { projectId: number, id: number, episodeNumber: number, title: string } | null
 *   } | null,
 *   model?: string | null,
 *   created_at?: string
 * }} DirectorMessage
 */

export {};

/**
 * @typedef {{
 *   id: number,
 *   project_id: number,
 *   role: 'user' | 'assistant',
 *   content: string,
 *   meta: any | null,
 *   model: string | null,
 *   created_at: string
 * }} ProjectMessage
 *
 * @typedef {{
 *   src: string,
 *   name: string,
 *   mimeType?: string,
 *   size?: number,
 *   kind?: 'image' | 'file'
 * }} ChatAttachment
 */

