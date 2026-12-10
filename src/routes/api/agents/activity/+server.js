import { json } from '@sveltejs/kit';
import { recentAgentActivity } from '#lib/server/mcp.js';

/** Recent MCP tool calls, for the "เชื่อมต่อ AI Agent" page. @type {import('./$types').RequestHandler} */
export function GET() {
	return json({ activity: recentAgentActivity() });
}
