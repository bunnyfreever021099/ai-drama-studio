# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Primary users:** Solo creators and small production teams producing 50–100 episode AI drama series locally (`Local-First`), currently centered on Thai-language 9:16 vertical micro-dramas (Melolo style).
- **Planned expansion audiences & formats:** Creators producing multi-format AI series (such as 16:9 long-form dramas, anime, and commercials) and future multi-user / cloud-synced studio teams.

## Product Purpose

AI Drama Studio solves the core continuity and speed bottlenecks of multi-episode AI drama production — character face drift, costume changes between shots, lighting discontinuities, and repetitive manual prompt writing. It replaces ad-hoc single-image prompting with a repeatable **Batch & Asset-Locking** studio that turns episode scripts into structured shot lists, keyframe/video/audio prompts, 2x2 contact sheets, subtitles, and dubbing scripts in one workspace.

Success means a creator can take an episode script from breakdown to generation-ready prompts and post-production exports in roughly 20–30 minutes while keeping characters, outfits, props, and lighting consistent across episodes.

## Positioning

A local-first, asset-locked AI drama production studio combining:
- A hierarchical **Asset Bible** (`@Character`, `@Character:Outfit`, `@Location`) with reference sheets and drag-to-browser handoff.
- A dual-mode AI breakdown engine — both an interactive **4-Stage Agent Pipeline** (Showrunner, Acting Coach, Cinematographer, Prompt Engineer) and a single-pass **Quick Shot List** generator — running on the creator's own **ChatGPT Plus/Pro** subscription via OAuth 2.0 + PKCE (`chatgpt.tokens.use.direct`) without requiring separate API billing.
- Production-specific accelerators built for Thai-to-English AI drama workflows: Thai syllable-based speech duration estimation, 2x2 Contact Sheet prompt batching, `Extend` / `Lip-Sync` shot tagging, Veo Safe-Rewrite for policy-blocked action shots, and direct `.srt` + character-grouped voice script export.

## Operating Context

- **Primary production ritual:** Split-screen desktop workflow with AI Drama Studio on the left half of the screen and external generation tools on the right half — primarily **Google Flow** (**Omni 1.2** for keyframes, **Veo / Scenebuilder** for video generation and `Extend` continuation), plus external AI voice synthesis (e.g., ElevenLabs) and final assembly in **CapCut** with exported `.srt` subtitles.
- **Runtime environment:** Local web application (`localhost`) backed by offline SQLite (`./data/studio.db`) and local uploaded reference assets (`./static/uploads/`).
- **Planned evolution:** Wrapping the web application as a desktop app (Electron or Tauri) while retaining Web Design Language; expanding beyond 9:16 vertical dramas into multi-format productions; adding direct in-app image/video/audio generation API integrations to reduce tab-switching; and eventually supporting multi-user / cloud-synced collaboration.

## Capabilities and Constraints

- **Confirmed implemented capabilities:**
  - Multi-project and multi-episode management with per-project global style prompts and per-episode lighting overrides.
  - Hierarchical Asset Bible (`character`, `outfit`, `location`) with local reference image upload and drag-and-drop into external browser tabs.
  - ChatGPT OAuth 2.0 + PKCE + Dynamic Client Registration (`chatgpt.tokens.use.direct`) with automatic token refresh and logout revocation, plus optional `OPENAI_API_KEY` environment fallback.
  - OpenAI Responses API integration (`store: false`) with strict JSON Schema Structured Outputs.
  - Interactive 4-Stage Agent Pipeline (`01-showrunner`, `02-acting-coach`, `03-cinematographer`, `04-prompt-engineer`) with persisted conversation threads and one-click artifact application into the studio database, alongside single-pass Quick Shot List generation.
  - Shot table management with `is_extend`, `is_lipsync`, production status tracking (`pending`, `keyframe_done`, `video_done`, `completed`), per-shot custom AI edits, Veo Safe-Rewrite, and 4-shot 2x2 Contact Sheet prompt generation.
  - Thai speech duration calculation from dialogue syllable counts and export of `.srt` subtitles and character-grouped voice scripts.
- **Durable constraints:**
  - Local-First SQLite (`./data/studio.db`) and local file storage (`./static/uploads/`) remain the offline and privacy foundation.
  - ChatGPT Plus/Pro OAuth 2.0 + PKCE remains the primary AI access path without forcing users to obtain separate paid API keys.
  - Split-screen ergonomics (drag-to-browser reference images and 1-click prompt copying) must remain fast and unobstructed.
  - Bilingual split: Thai-first studio UI, scripts, and speech timing paired with English prompts for image, video, and audio models.
  - OpenAI Responses API requests use `store: false`.
- **Domain terminology:** `Asset Bible`, `@Tag` / `@Character:Outfit` / `@BG_*`, `Shot List`, `Keyframe` (Omni 1.2), `Extend` (`is_extend`), `Lip-Sync` (`is_lipsync`), `Contact Sheet` (2x2 grid), `Veo Safe-Rewrite`, `4-Stage Agent Pipeline` (`Showrunner`, `Acting Coach`, `Cinematographer`, `Prompt Engineer`).
- **Explicitly undecided product facts:**
  - Desktop wrapper technology choice (Electron vs Tauri).
  - Architecture, authentication, and synchronization design for future multi-user / cloud-synced collaboration.
  - Target providers, key/billing model, and job queue architecture for future direct in-app image, video, and audio generation integrations.
  - Distribution, licensing, and monetization model.

## Brand Commitments

- **Product name:** **AI Drama Studio** (intentionally broadened from the original "AI Vertical Drama Prompt Studio" working spec to accommodate multi-format and feature expansion).
- **Binding UI framework commitment:** **GitHub Primer Dark** design system is the binding primary aesthetic and interface foundation across the product.
- **Language & voice:** Thai-first creator interface paired with clear, safety-conscious English cinematic prompting.

## Evidence on Hand

- Technical architecture & workflow specification: `docs/ai_vertical_drama_prompt_studio_technical_spec_guide.md`
- 4-Stage Agent skills prompt specification: `docs/ai_drama_studio_4_agent_skills_prompts.md`
- Implemented agent skill prompt files: `src/lib/skills/01-showrunner.md`, `src/lib/skills/02-acting-coach.md`, `src/lib/skills/03-cinematographer.md`, `src/lib/skills/04-prompt-engineer.md`
- Project documentation and local run guide: `README.md`
- Fictional seeded demo drama project for local testing/onboarding: `seedDemoProject` in `src/lib/server/db.js`
- Automated unit test suite covering database, OAuth, Thai speech timer, exporters, and prompt/agent helpers: `tests/`
- **Absences (do not fabricate):** No customer testimonials, user case studies, external adoption metrics, cloud production deployment claims, press quotes, or pricing/plan tiers exist.

## Product Principles

1. **Asset-Locked Continuity First:** Anchor character faces, outfits, props, and locations to a single reusable Asset Bible so multi-episode consistency is enforced structurally rather than re-typed from memory.
2. **Local-First & Zero Extra Billing Friction:** Keep studio data offline on the creator's machine by default and unlock AI workflows through an existing ChatGPT subscription before requiring separate API keys.
3. **Built for Split-Screen Speed:** Optimize every recurring studio step — dragging references, copying 3-part prompts, batching 2x2 grids, safe-rewriting blocked shots, and exporting voices/subtitles — for rapid side-by-side production, while staying extensible toward native in-app generation.
4. **Bilingual Precision, Expandable Scope:** Respect Thai storytelling rhythm and syllable timing on the creator side while producing precise English cinema prompts, keeping workflows and data models adaptable as the product expands from 9:16 vertical dramas into multi-format, desktop-wrapped, and collaborative studio production.

## Accessibility & Inclusion

- Thai-first interface (`lang="th"`) that cleanly handles mixed Thai scripts/dialogue and English technical prompts without truncation or cramped breakage, including in narrow split-screen browser windows.
- Keyboard-accessible controls, native modal `<dialog>` focus behavior, and keyboard-scrollable studio panes to support prolonged repetitive production sessions.
- No formal external regulatory compliance certification target has been set yet (open decision if public or enterprise distribution is added later).
