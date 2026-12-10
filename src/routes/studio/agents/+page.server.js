import { MCP_TOOL_GUIDE, recentAgentActivity } from '#lib/server/mcp.js';

/** @type {import('./$types').PageServerLoad} */
export async function load({ url }) {
	return {
		mcpUrl: `${url.origin}/mcp`,
		tokenRequired: Boolean(process.env.STUDIO_MCP_TOKEN),
		tools: MCP_TOOL_GUIDE,
		activity: recentAgentActivity()
	};
}
