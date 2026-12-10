# AI Drama Studio

Local-first studio for short AI drama series (Thai-first, vertical 9:16 by default). You chat with an AI Director: give it an idea and it writes the story, cast, scripts and every shot's image / video / audio prompts; then you ask for changes in plain language. SvelteKit (Svelte 5) + SQLite (`./data/studio.db`), signed in with your ChatGPT account (or `OPENAI_API_KEY`).

## Using it

Open the app and everything happens in one frame: your stories on the left, three tabs for the open story.

- **แชต** — talk to the AI Director. Work runs in the background on the server, so you can switch tabs or close the page; a progress card shows the episode and step it is on.
- **ตอนและช็อต** — one row per shot with copy buttons for the image, video and audio prompts, a status you move along as you generate (ยังไม่ทำ → ได้ภาพแล้ว → ได้วิดีโอแล้ว → เสร็จแล้ว), "ให้ AI แก้" for small fixes, and subtitle (.srt) / voice-script downloads.
- **รูปอ้างอิง** — attach a picture to each character, outfit, set and prop so they look the same in every shot; drag pictures straight into your image tool.

## MCP server for AI agents

The app is also an [MCP](https://modelcontextprotocol.io) server, so an AI agent (Claude Code, Claude Desktop, Cursor, …) can read and add to your stories. It runs inside the app at `http://localhost:5173/mcp` (Streamable HTTP), sharing the same database and background AI jobs, so the app must be running.

Add it to Claude Code:

```bash
claude mcp add --transport http ai-drama-studio http://localhost:5173/mcp
```

Other clients that take a JSON config:

```json
{ "mcpServers": { "ai-drama-studio": { "type": "http", "url": "http://localhost:5173/mcp" } } }
```

Tools:

| Read | Add | Edit |
|---|---|---|
| `list_stories`, `get_story`, `get_episode`, `get_chat`, `get_ai_status` | `ask_director`, `create_story`, `add_episode`, `add_cast_or_set`, `add_shot` | `update_episode`, `update_cast_or_set`, `update_shot` |

- `ask_director` is the same as typing in the app chat: without `story_id` it turns an idea into a whole new story; with one it changes that story. It returns at once; poll `get_ai_status`. It uses your ChatGPT account.
- There are no delete tools; deleting stays a human action.
- Access: only requests addressed to `localhost` are accepted and requests from other websites are refused. To also require a token, start the app with `STUDIO_MCP_TOKEN=some-secret` and add `--header "Authorization: Bearer some-secret"` when registering the server.

## Development

```bash
npm install
npm run dev
```

```bash
npm test
npm run check
npm run build
```

Optional environment variables:

- `OPENAI_MODEL` — model for every AI call (default `gpt-6.2-sol`)
- `OPENAI_API_KEY` — used when you are not signed in with ChatGPT
- `STUDIO_MCP_TOKEN` — require this bearer token on `/mcp`

## Code map

- `src/routes/studio/` — the app: shell layout (story list), `[id]/+layout` (story header, tabs, AI job polling), chat, `episodes/[episodeId]`, `pictures`
- `src/routes/mcp/` — MCP endpoint; tools live in `src/lib/server/mcp.js`
- `src/lib/server/studio.js` — one AI Director chat turn; `jobs.js` runs turns in the background; `director.js` applies the Director's plan; `agents.js` runs the 4 production stages (script → acting → camera → prompts) from `src/lib/skills/`
- `src/lib/server/db.js` — SQLite schema and queries; `openai.js` — Responses API calls (streamed, as the ChatGPT backend requires)
- `src/lib/labels.js` — user-facing words and colours for AI stages and shot statuses
