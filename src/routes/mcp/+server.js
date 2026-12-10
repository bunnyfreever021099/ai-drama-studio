import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/server';
import { createStudioMcpServer } from '#lib/server/mcp.js';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** @param {string} value */
function isLocal(value) {
	try {
		return LOCAL_HOSTS.has(new URL(value.includes('://') ? value : `http://${value}`).hostname);
	} catch {
		return false;
	}
}

/**
 * Refuse anything that is not a local agent: requests must be addressed to
 * localhost (blocks DNS-rebinding), must not come from a web page on another
 * site, and must carry the token when STUDIO_MCP_TOKEN is set.
 * @param {Request} request
 */
function refuse(request) {
	const host = request.headers.get('host') ?? '';
	const origin = request.headers.get('origin');
	if (!isLocal(host)) return 'MCP is only available on localhost';
	if (origin && !isLocal(origin)) return 'Cross-site requests are not allowed';
	const token = process.env.STUDIO_MCP_TOKEN;
	if (token && request.headers.get('authorization') !== `Bearer ${token}`) return 'Missing or wrong token';
	return null;
}

/**
 * MCP endpoint (Streamable HTTP, stateless): a fresh server per request,
 * sharing the app's database and background AI jobs.
 * @param {{ request: Request }} event
 */
async function handle({ request }) {
	const reason = refuse(request);
	if (reason) {
		return new Response(JSON.stringify({ jsonrpc: '2.0', error: { code: -32000, message: reason }, id: null }), {
			status: 403,
			headers: { 'content-type': 'application/json' }
		});
	}
	// e.g. "claude-code/2.1.0 (...)" -> "claude-code"
	const agent = (request.headers.get('user-agent') ?? '').split(/[\s/]/)[0] || 'agent';
	const server = createStudioMcpServer({ agent });
	const transport = new WebStandardStreamableHTTPServerTransport({
		sessionIdGenerator: undefined,
		enableJsonResponse: true
	});
	await server.connect(transport);
	return transport.handleRequest(request);
}

export const GET = handle;
export const POST = handle;
export const DELETE = handle;
