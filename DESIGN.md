---
name: AI Drama Studio
description: Local-first GitHub Primer Dark prompt and storyboard studio built for split-screen AI drama production.
colors:
  signal-blue: "#4493f8"
  emphasis-blue: "#1f6feb"
  emphasis-blue-hover: "#388bfd"
  action-green: "#238636"
  action-green-hover: "#2ea043"
  take-green: "#3fb950"
  tally-coral: "#f78166"
  lipsync-violet: "#ab7df8"
  caution-amber: "#d29922"
  alert-crimson: "#f85149"
  alert-crimson-fill: "#da3633"
  obsidian-stage: "#010409"
  slate-canvas: "#0d1117"
  console-panel: "#151b23"
  overlay-deck: "#1f242c"
  control-surface: "#212830"
  control-surface-hover: "#2a313c"
  hairline-muted: "#30363d"
  console-border: "#3d444d"
  console-border-hover: "#8b949e"
  studio-white: "#f0f6fc"
  pure-white: "#ffffff"
  cue-silver: "#9198a1"
  dim-slate: "#6e7681"
typography:
  headline:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans Thai', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.56
    letterSpacing: "0em"
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans Thai', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.43
    letterSpacing: "0em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans Thai', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "0.75rem"
    fontWeight: 400
    lineHeight: 1.625
    letterSpacing: "0em"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans Thai', 'Noto Sans', Helvetica, Arial, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.36
    letterSpacing: "0em"
  micro:
    fontFamily: "ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace"
    fontSize: "0.625rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.02em"
rounded:
  sm: "4px"
  md: "6px"
  lg: "8px"
  full: "9999px"
spacing:
  2xs: "4px"
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "32px"
  2xl: "40px"
components:
  button-primary:
    backgroundColor: "{colors.action-green}"
    textColor: "{colors.pure-white}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-primary-hover:
    backgroundColor: "{colors.action-green-hover}"
    textColor: "{colors.pure-white}"
  button-secondary:
    backgroundColor: "{colors.control-surface}"
    textColor: "{colors.studio-white}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-secondary-hover:
    backgroundColor: "{colors.control-surface-hover}"
    textColor: "{colors.studio-white}"
  button-accent:
    backgroundColor: "{colors.emphasis-blue}"
    textColor: "{colors.pure-white}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 12px"
  button-accent-hover:
    backgroundColor: "{colors.emphasis-blue-hover}"
    textColor: "{colors.pure-white}"
  button-danger:
    backgroundColor: "{colors.control-surface}"
    textColor: "{colors.alert-crimson}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  button-danger-hover:
    backgroundColor: "{colors.alert-crimson-fill}"
    textColor: "{colors.pure-white}"
  input-default:
    backgroundColor: "{colors.slate-canvas}"
    textColor: "{colors.studio-white}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  select-default:
    backgroundColor: "{colors.slate-canvas}"
    textColor: "{colors.studio-white}"
    typography: "{typography.title}"
    rounded: "{rounded.md}"
    padding: "6px 10px"
  card-box:
    backgroundColor: "{colors.console-panel}"
    textColor: "{colors.studio-white}"
    rounded: "{rounded.md}"
    padding: "12px"
  chip-label:
    backgroundColor: "{colors.control-surface}"
    textColor: "{colors.cue-silver}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "2px 8px"
  chip-counter:
    backgroundColor: "{colors.hairline-muted}"
    textColor: "{colors.studio-white}"
    typography: "{typography.label}"
    rounded: "{rounded.full}"
    padding: "2px 6px"
  nav-bar:
    backgroundColor: "{colors.obsidian-stage}"
    textColor: "{colors.studio-white}"
    padding: "10px 16px"
  dialog-modal:
    backgroundColor: "{colors.console-panel}"
    textColor: "{colors.studio-white}"
    rounded: "{rounded.lg}"
    padding: "0px"
---

# Design System: AI Drama Studio

## Overview

**Creative North Star: "The Director's Control Room"**

AI Drama Studio pairs the disciplined legibility of GitHub Primer Dark with the high-tempo rhythm of a live production desk. Built to sit in a half-screen browser window beside Google Flow during 50–100 episode sprints, the interface prioritizes fast scanning, dense signal clarity, and zero visual friction over decorative flourish. Deep cool-slate surfaces keep reference sheets and prompt text crisp under long working sessions, while crisp 1px structural borders organize projects, Asset Bibles, agent threads, and shot tables like calibrated studio racks.

Every visual accent behaves like a console tally light rather than ornament: green commits and signals completion, blue identifies interactive focus and continuity links, coral marks active navigation and pipeline stage, violet isolates outfit and lip-sync cues, and amber flags Veo safety rewrites. The system deliberately rejects neon AI gradients, glowing rainbow borders, frosted glassmorphism clutter, and oversized hero whitespace that wastes precious horizontal room in split-screen workflows.

**Key Characteristics:**
- **Focused, utilitarian, high-signal density:** Compact 12px–14px controls and tight 8px–12px spacing fit shot cards, 3-part prompts, and draggable references without excessive scrolling.
- **GitHub Primer Dark foundation:** Five stepped cool-graphite surfaces (`#010409` through `#212830`) anchored by 1px borders (`#30363d`, `#3d444d`) keep the workspace immediately familiar and low-glare.
- **Console tally color semantics:** Saturated colors appear strictly on state indicators, semantic asset tags, active tabs, and primary actions—never as decorative fills.
- **Bilingual Thai-to-English clarity:** Native system sans paired with Noto Sans Thai separates creator dialogue and controls cleanly from monospaced English AI prompts and `@Tag` identifiers.
- **Split-screen resilience:** Container-query shot workbenches and collapsible panels adapt gracefully from narrow 500px half-screen panes up to full desktop widths.

## Colors

A dark-mode cool-graphite neutral ladder punctuated by calibrated Primer semantic signals that map directly to production roles.

### Primary
- **Signal Blue** (`#4493f8`): Interactive links, focus rings, native `accent-color`, active input borders, `@Character` tags, `Extend` shot badges, and draggable asset tag labels.
- **Emphasis Blue** (`#1f6feb`): Solid accent action buttons (such as launching a 4-shot Contact Sheet or opening an episode studio), active production-mode segmented tabs, and selected shot-grid borders; lifts to **Emphasis Blue Hover** (`#388bfd`) on pointer hover.
- **Action Green** (`#238636`): Primary commit actions (`+ New Project`, `Continue with ChatGPT`, `Generate Shot List`, `ส่งคำสั่ง`, `ส่งต่อ Stage`, and save/copy-grid actions); brightens to **Action Green Hover** (`#2ea043`) on hover.
- **Take Green** (`#3fb950`): Completed shot indicators, episode completion progress bars, active ChatGPT OAuth status pills, `@Location` asset tags, `SQLite Local-First` badge, and success toast notifications.

### Secondary
- **Tally Coral** (`#f78166`): Active location indicator across navigation—strictly reserved for the 2px bottom underline on active top-level project tabs and the active border + `STAGE N` label on the 4-Stage Agent Pipeline stepper.

### Tertiary
- **Lip-Sync Violet** (`#ab7df8`): Dedicated semantic cue for `@Outfit` asset badges, `Lip-Sync` close-up shot toggles/counters, and autonomous AI creation triggers (`AI คิดเรื่องจากไอเดีย`, `AI วางพล็อตเพิ่มตอน`, `AI Autopilot`), allowing instant visual separation from `@Character` (blue), `@Prop` (amber), and `@Location` (green).
- **Caution Amber** (`#d29922` / `#e3b341`): Semantic binding for `@Prop` (key recurring props), policy warnings on `Veo Safe-Rewrite` buttons, `video_done` in-progress status dots, and `No Plan Scope` OAuth warnings.
- **Alert Crimson** (`#f85149`) & **Alert Crimson Fill** (`#da3633`): Destructive delete buttons (resting neutral with crimson text, flipping to solid crimson fill on hover), OAuth/API error banners, and error toasts.

### Neutral
- **Obsidian Stage** (`#010409`): Deepest recessed chrome—sticky top navigation bar, 16:10 reference image viewports, combined 2x2 prompt `<pre>` terminal blocks, and modal backdrop base.
- **Slate Canvas** (`#0d1117`): Root application background, form inputs and selects, nested 3-part prompt wells inside shot rows, dialogue boxes, chat scroll well, and scrollbar track.
- **Console Panel** (`#151b23`): Primary elevated container surface for boxed panels, headers, shot cards, native `<dialog>` surfaces, toast notifications, and inactive pipeline stage cards.
- **Overlay Deck** (`#1f242c`): Active pipeline stage card background and subtle 40%-opacity hover tint on project and episode list rows.
- **Control Surface** (`#212830`) & **Control Surface Hover** (`#2a313c`): Default neutral button background, pill labels, and navigation link hover background.
- **Hairline Muted** (`#30363d`): Subtle internal dividers between list rows, nested prompt cell borders, counter pill backgrounds, and progress bar tracks.
- **Console Border** (`#3d444d`) & **Console Border Hover** (`#8b949e`): Primary 1px structural framing on boxes, inputs, buttons, and headers, stepping up to `#6e7681` on card hover and `#8b949e` on button hover.
- **Studio White** (`#f0f6fc`) & **Pure White** (`#ffffff`): Primary high-contrast foreground text and icons (`#f0f6fc`), with pure white reserved for text atop solid green, blue, and crimson emphasis buttons.
- **Cue Silver** (`#9198a1`): Secondary body copy, helper text, inactive tab labels, audio cues, and metadata.
- **Dim Slate** (`#6e7681`): Placeholders, breadcrumb slashes, disabled/off toggle pills, pending status dots, and empty-media guidance.

### Named Rules
**The Darkroom Signal Rule.** Saturated colors exist only as status tallies, semantic asset types, active location cues, or primary actions—never as decorative card backgrounds or gradient washes. Keep ≥85% of every viewport in the cool-graphite neutral stack so reference imagery and status signals read immediately.

**The Semantic Tag Lock Rule.** Asset and shot categories keep fixed color bindings everywhere in the studio: Signal Blue for `@Character` and `Extend`, Lip-Sync Violet for `@Outfit` and `Lip-Sync`, Caution Amber for `@Prop`, `Veo Safe-Rewrite`, and `Video Done`, Take Green for `@Location` and `Completed`, and Tally Coral exclusively for the user's current tab or pipeline stage.

## Typography

**Body Font:** System Sans stack (`-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans Thai', 'Noto Sans', Helvetica, Arial, sans-serif`)
**Label/Mono Font:** System Monospace stack (`ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, 'Liberation Mono', monospace`)

**Character:** Compact, utilitarian, and strictly bilingual—zero oversized marketing display fonts. Native OS sans with Noto Sans Thai keeps Thai scripts and controls crisp at small studio sizes, while monospace cleanly walls off machine-facing identifiers and English AI prompts.

### Hierarchy
- **Headline** (`600`, `1.125rem` / `18px` desktop, `1rem` / `16px` mobile, `1.56` line-height): Dashboard studio title and top-level project repository links.
- **Title** (`600`, `0.875rem` / `14px`, `1.43` line-height): Box headers, modal titles, episode row titles, and base form input text before compact overrides.
- **Body** (`400`–`500`, `0.75rem` / `12px`, `1.625` line-height for scripts/dialogue): Primary working copy across cards, agent chat bubbles, Thai dialogue boxes, buttons, and studio forms.
- **Mono** (`400`–`700`, `0.75rem` / `12px` down to `0.6875rem` / `11px`, `1.625` line-height): `@Tag` names, `#01` shot numbers, `EP N` markers, whole-second `3s` speech durations, model IDs (`gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6-luna`), Global Style strings, and all three AI prompt columns (Image, Video, Audio).
- **Label** (`500`–`600`, `0.6875rem` / `11px`, `1.36` line-height): Pill tags, counter badges, shot flag toggles, quick-prompt chips, and prompt cell sub-headers.
- **Micro** (`600`, `0.625rem` / `10px`, `1.3` line-height, `0.02em` letter-spacing, uppercase where noted): Inline metadata chips (`Plan Direct`, `No Plan Scope`, `DIALOGUE`, `Drag -> Flow`, stage version pills).

### Named Rules
**The Mono-Is-Machine Rule.** Anything copied into an AI model, dragged as an asset identifier, or parsed numerically (`@Tag`, `#01`, `3s`, `9:16`, model slug, Global Style, and Image/Video/Audio prompts) is set in monospace. Human-facing Thai UI labels, descriptions, and spoken dialogue stay in the proportional sans stack.

## Layout

Management pages (Dashboard, Project Episodes, Asset Bible) sit inside a centered `1440px` max-width shell with tight outer margins (`12px` mobile, `20px` from `640px` upward) and compact vertical stacking (`12px`–`16px` between major sections). Dashboard opens with an inline **AI ผู้กำกับ** pitch composer directly above the 2-column (`xl`) project grid (pairing story premise input, model picker, and instant full-series generation without extra drawers); Project Episodes pairs an inline **AI ผู้กำกับคิดตอนต่อ** bar above the episode list beside a sticky Global Style + 4-category Asset Summary sidebar (`Characters`, `Outfits`, `Props`, `Locations`); Asset Bible gives 100% width to a 1–4 column card gallery with 4-type filter tabs and opens creation/editing inside a `448px` right slide-over drawer.

The Episode Studio runs as a full-viewport **Director Console App Shell** (`100dvh` on `lg+`) topped by a single `48px` Obsidian Stage header bar (housing brand breadcrumb, inline Episode Switcher, inline Project tabs on `md+`, and compact OAuth badge) followed by a slim `44px` Studio Bar displaying **3 creator-first primary tabs** (`ช็อต & Prompt`, `บทละคร`, `ตัวละคร & พร็อพ`) with a quiet `เบื้องหลัง 4 ขั้น` inspector toggle, `Reference (N)` drag strip toggle, and Chat Rail controls. Across all primary tabs, the workspace pairs directly with a docked **resizable (`280px`–`760px`, default `410px`), left/right swappable, and full-screen-capable Unified AI ผู้กำกับ Chat rail** (with a native `<button>` splitter handle on `lg+` and a compact `งาน / AI ผู้กำกับ` switcher on `<lg`), enabling users to pitch or tweak any part of an episode while inspecting shots, script, or cast side-by-side.

To stay usable when docked in a narrow half-screen browser beside Google Flow, shot cards rely on CSS Container Queries rather than viewport breakpoints alone: the reference drag strip and dialogue bar stack vertically below `448px` (`@md`) and align horizontally above it, while the 3-part prompt workbench switches from a single column to a 3-column grid at `512px` (`@lg`).

### Named Rules
**The Split-Screen First Rule.** Every studio workflow must remain fully operable in a 600px-wide half-screen window without horizontal page overflow. Prefer single-row collapsible drawers, narrow-screen pane toggles, wrapping toolbars, and container queries over fixed multi-column chrome.

## Elevation & Depth

Surfaces are **flat by default**, expressing hierarchy through a 5-step tonal dark-surface stack paired with crisp 1px hairline borders rather than ambient drop shadows. Looking deeper into a workspace moves downward in luminance (from Console Panel `#151b23` into recessed Slate Canvas `#0d1117` wells and Obsidian Stage `#010409` media/code frames), while interactive controls step slightly upward to Control Surface `#212830`. Structural shadows appear exclusively on elements that physically float above scrolling content or enter the browser's top layer.

### Shadow Vocabulary
- **Sticky Production Toolbar** (`box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1)`): Subtle separation beneath the pinned Shot List metrics/export bar when shots scroll under it.
- **Floating Status Toast** (`box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1), 0 4px 6px -4px rgba(0, 0, 0, 0.1)`): Lifts bottom-right confirmation and error toasts clear of underlying panels (`z-index: 40`).
- **Top-Layer Native Modal** (`box-shadow: 0 16px 48px rgba(1, 4, 9, 0.75)`): Anchors native `<dialog:modal>` windows (New Project, 2x2 Contact Sheet) above a `rgba(1, 4, 9, 0.75)` backdrop with `backdrop-filter: blur(2px)`.

### Named Rules
**The Flat-By-Default Rule.** Cards, shot rows, buttons, and inputs carry zero box-shadow at rest or on hover. Depth comes from stepped cool-graphite fills and 1px border contrast; shadows are reserved strictly for pinned bars, floating toasts, and top-layer modals.

## Shapes

The studio uses crisp, tight developer-tool geometry with four purposeful radius tiers: `4px` on micro thumbnails, draggable asset chips, inline badges, and inner segmented-tab buttons; `6px` as the universal standard across boxed containers, buttons, inputs, selects, shot cards, alerts, and toasts; `8px` exclusively on native `<dialog>` modals; and full pills (`9999px`) for status badges, counter pills, OAuth indicators, interactive shot flags, quick-prompt chips, and episode progress tracks.

Every container is closed by a crisp 1px solid border (`#3d444d` outer frame, `#30363d` inner cell or row divider). Reference image stages enforce a uniform `16:10` aspect ratio with `overflow: hidden` and a restrained `1.02x` hover zoom (`200ms`). Dashed 1px borders carry explicit functional meaning—signaling dropzones, empty artifact/shot states, silent action beats, and inline `+ New EP` triggers.

### Named Rules
**The Dashed-Means-Empty Rule.** Reserve dashed 1px borders strictly for interactive dropzones, inline creation triggers, and empty/silent placeholders. Completed cards, active panels, and populated prompt cells always use solid 1px hairlines.

## Components

Every component is **crisp and utilitarian**: immediate hover contrast, unambiguous 2px keyboard focus rings, zero decorative motion, crisp inline Octicon-inspired vector `<Icon>` glyphs (zero Unicode emojis), and compact padding calibrated for repeated copying and drag-and-drop cycles.

### Buttons
- **Shape:** Gently rounded rectangle (`6px` radius), inline-flex with `6px` icon/label gap, `12px` medium-to-semibold text, `150ms` color transition, and a 2px offset focus-visible ring matching the button's semantic hue. Disabled controls drop to `50%` opacity with `not-allowed` cursor.
- **Primary:** Solid Action Green (`#238636`) with subtle 40% Take Green border (`rgba(63, 185, 80, 0.4)`), pure white semibold text, `6px 12px` padding. Hover shifts to `#2ea043`; focus-visible ring uses `#3fb950`. Used for committing work, OAuth login, generating shots, and advancing stages.
- **Secondary:** Control Surface (`#212830`) with 1px `#3d444d` border, Studio White text, `6px 12px` padding. Hover shifts to `#2a313c` with `#8b949e` border; focus-visible ring uses `#4493f8`. Default for copy, export, edit, and utility triggers.
- **Accent:** Emphasis Blue (`#1f6feb`) with 40% Signal Blue border (`rgba(68, 147, 248, 0.4)`), pure white semibold text, `6px 12px` padding. Hover shifts to `#388bfd`. Reserved for active batch/studio actions (launching 4-shot Contact Sheet, opening Studio, submitting AI custom edit).
- **Danger:** Control Surface (`#212830`) at rest with 40% Alert Crimson border and `#f85149` text (`6px 10px` padding); flips on hover to solid `#da3633` fill, `#f85149` border, and pure white text so destructive actions stay quiet until intentional pointer contact.

### Chips
- **Style:** Full pills (`9999px` radius) in `11px` medium text. Standard metadata labels use `#212830` fill, 1px `#3d444d` border, `#9198a1` text, and `2px 8px` padding; numeric counters use borderless `#30363d` fill, `#f0f6fc` text, `20px` min-width, and `2px 6px` padding.
- **State:** Interactive flag chips (`Extend` with `<Icon name="fast-forward" />`, `Lip-Sync` with `<Icon name="mic" />`) rest recessed on `#0d1117` with muted `#6e7681` text and ignite to translucent semantic tints (`rgba(31, 111, 235, 0.2)` / `#4493f8` or `rgba(171, 125, 248, 0.2)` / `#ab7df8`) when toggled on. Asset filter tabs and quick-prompt chips brighten border to `#4493f8` on hover/selection.

### Cards / Containers
- **Corner Style:** Universal `6px` radius.
- **Background:** Console Panel (`#151b23`) outer container housing recessed Slate Canvas (`#0d1117`) inner wells for prompts, dialogue, and chat threads; Obsidian Stage (`#010409`) for media and `<pre>` code output.
- **Shadow Strategy:** Completely flat at rest per The Flat-By-Default Rule.
- **Border:** 1px `#3d444d` outer perimeter, stepping to `#6e7681` on interactive card hover (`AssetCard`, inactive stage cards), `#1f6feb` + 1px ring when a shot is selected for 2x2 Contact Sheet, and `#f78166` when a pipeline stage card is active. Internal dividers use 1px `#30363d`.
- **Internal Padding:** `10px 12px` on structured box headers, `12px` on studio cards and panels, `16px` on dashboard hero and project list items.

### Inputs / Fields
- **Style:** Recessed Slate Canvas (`#0d1117`) fill, 1px `#3d444d` border, `6px` radius, `6px 10px` padding, `#f0f6fc` text, and `#6e7681` placeholder (`14px` default, `12px` in dense studio toolbars).
- **Focus:** Border shifts to `#4493f8` paired with a 2px `rgba(68, 147, 248, 0.4)` focus outline.
- **Error / Disabled:** Validation errors surface in inline `6px` crimson-tinted alert boxes (`rgba(218, 54, 51, 0.15)` fill, `rgba(248, 81, 73, 0.5)` border, `#f85149` text); disabled inputs dim cleanly alongside busy agent states.

### Navigation
- **Top Chrome:** Single slim `48px` sticky Obsidian Stage (`#010409`) bar with 1px `#3d444d` bottom border, unifying the brand icon, repository breadcrumb (`AI Drama Studio / Project`), inline Episode Switcher `<select>`, inline `Episodes` / `Asset Bible` tabs with 2px Tally Coral (`#f78166`) active underline on `md+` (dropping to a compact `34px` sub-bar on `<md`), and compact ChatGPT OAuth status pill + action trigger.
- **Studio Pipeline Bar:** Slim `44px` Console Panel (`#151b23`) tab strip uniting `1. Showrunner`, `2. Acting`, `3. Camera`, `4. Prompts` (with Take Green / Dim Slate artifact indicator dots), and `Shot Board [N]` (with 2px Tally Coral active underline), paired with contextual `Reference (N)` tray toggle, Chat rail / narrow-pane switcher, and `Script & Generate` drawer button.

### Shot Row Workbench
The signature studio component: a container-query card (`12px` body padding) combining a 2-group header strip (grid-selection checkbox + monospace `#01` badge, shot size pill, whole-second `3s` duration pill, clickable `Extend` and `Lip-Sync` vector-icon toggles on left; live status dot + select, `Veo Safe-Rewrite`, `AI Edit`, manual edit, vertical divider, and quiet delete on right), a semantic draggable reference thumbnail strip beside the Signal-Blue-badged Thai dialogue box, and a 3-column (`@lg` >=512px) recessed prompt grid (**1. Image · Omni 1.2**, **2. Video · Veo**, **3. Audio / Voice**) with distinct cell mini-headers and 1-click Copy buttons that turn Take Green (`Copied` with check icon) for 1.8 seconds.

### Contact Sheet Modal
Native top-layer `<dialog:modal>` (`8px` radius, `min(94vw, 736px)` width, `88dvh` max-height) with a sticky box header, a 2x2 quadrant preview grid mapping all four selected shots, draggable reference asset chips for Google Flow, a recessed `#010409` monospace `<pre>` prompt block with one-click primary copy, optional negative guidance, and a Take Green consistency checklist.

### Named Rules
**The One-Click Utility Rule.** Every recurring transfer step between AI Drama Studio and external tools (copying `@Tag`, copying Image/Video/Audio/Grid prompts, toggling Extend/Lip-Sync, dragging reference images) must execute in a single click or drag directly from its resting card—never hidden inside a nested submenu.

## Do's and Don'ts

### Do:
- **Do** anchor every new screen on the 5-step Primer Dark neutral ladder (`#010409`, `#0d1117`, `#151b23`, `#1f242c`, `#212830`) with crisp 1px borders (`#30363d` / `#3d444d`).
- **Do** preserve fixed semantic colors across every view: `#4493f8` for `@Character`/`Extend`/focus, `#ab7df8` for `@Outfit`/`Lip-Sync`, `#d29922`/`#e3b341` for `@Prop`/`Veo Safe-Rewrite`/`Video Done`, `#3fb950` for `@Location`/`Completed`, and `#f78166` exclusively for active tabs and pipeline stages.
- **Do** use crisp inline SVG icons (`Icon.svelte`) rather than Unicode emojis or symbol glyphs across all studio chrome.
- **Do** set all machine identifiers, timings, tags, and English AI prompts in the monospace stack while keeping Thai UI copy and dialogue in the system sans + Noto Sans Thai stack.
- **Do** test every interactive workflow at a narrow half-screen width (~600px) using container queries and wrapping toolbars so split-screen production alongside Google Flow never triggers horizontal scrolling.
- **Do** keep cards, inputs, and buttons completely flat at rest and reserve shadows strictly for sticky bars, floating toasts, and top-layer `<dialog>` modals.

### Don't:
- **Don't** introduce neon AI glows, rainbow gradients, translucent glassmorphism panels, or ambient drop shadows on resting studio cards.
- **Don't** expand padding, hero banners, or oversized display typography in studio screens at the expense of visible shot rows and 3-part prompt cells in split-screen mode.
- **Don't** swap semantic tag colors (for example, using violet for locations or coral for primary buttons) or use Tally Coral (`#f78166`) outside active navigation and stage indicators.
- **Don't** use dashed borders on populated cards or primary buttons—reserve dashed strokes strictly for dropzones, inline creation triggers, and empty/silent states.
- **Don't** hide copy buttons, draggable reference strips, or status toggles behind hover-only popovers or nested menus during shot production.
