import crypto from 'node:crypto';
import {
	clearOAuthTokens,
	getDb,
	getOrCreateOAuthSession,
	saveOAuthTokens
} from '#lib/server/db.js';

/** @typedef {import('#lib/types.js').StudioDb} StudioDb */

export const OIDC_DISCOVERY_URL = 'https://auth.openai.com/.well-known/openid-configuration';
export const OAUTH_SCOPES =
	'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct';
export const OAUTH_RESOURCE = 'https://api.openai.com/v1';
export const INITIAL_CLIENT_ID = 'dynamic_agent_client';
export const AGENT_NAME_HINT = 'AI Drama Studio';
export const PKCE_COOKIE_NAME = 'oauth_pkce';

const OIDC_CACHE_TTL_MS = 10 * 60 * 1000;

/** @type {{ data: any, fetchedAt: number } | null} */
let oidcCache = null;

/**
 * Error thrown when an OpenAI call is attempted without valid OAuth/API credentials.
 */
export class OAuthRequiredError extends Error {
	/**
	 * @param {string} [message]
	 * @param {number} [status]
	 */
	constructor(
		message = 'กรุณาเชื่อมต่อบัญชี ChatGPT (Continue with ChatGPT) ก่อนใช้งาน AI Engine',
		status = 401
	) {
		super(message);
		this.name = 'OAuthRequiredError';
		this.status = status;
	}
}

/**
 * Clear in-memory OIDC discovery cache (used in tests).
 */
export function clearOidcCache() {
	oidcCache = null;
}

/**
 * Encode a Buffer or Uint8Array as unpadded base64url.
 * @param {Buffer | Uint8Array} buffer
 * @returns {string}
 */
export function base64UrlEncode(buffer) {
	return Buffer.from(buffer)
		.toString('base64')
		.replace(/\+/g, '-')
		.replace(/\//g, '_')
		.replace(/=+$/g, '');
}

/**
 * Generate OAuth 2.0 PKCE + state + nonce parameters per spec Section 4.2.
 * @returns {{ state: string, nonce: string, codeVerifier: string, codeChallenge: string }}
 */
export function generatePkcePair() {
	const state = base64UrlEncode(crypto.randomBytes(16));
	const nonce = base64UrlEncode(crypto.randomBytes(16));
	const codeVerifier = base64UrlEncode(crypto.randomBytes(32));
	const challengeHash = crypto.createHash('sha256').update(codeVerifier).digest();
	const codeChallenge = base64UrlEncode(challengeHash);
	return { state, nonce, codeVerifier, codeChallenge };
}

/**
 * Check whether a space-delimited OAuth scope string grants `chatgpt.tokens.use.direct`.
 * @param {string | null | undefined} scopeString
 * @returns {boolean}
 */
export function hasDirectPlanScope(scopeString) {
	if (!scopeString) return false;
	return String(scopeString)
		.split(/\s+/)
		.filter(Boolean)
		.includes('chatgpt.tokens.use.direct');
}

/**
 * Decode JWT payload claims without verifying signature (token came directly over TLS token exchange).
 * @param {string | null | undefined} idToken
 * @returns {string | null}
 */
export function extractEmailFromIdToken(idToken) {
	if (!idToken || typeof idToken !== 'string') return null;
	const parts = idToken.split('.');
	if (parts.length < 2) return null;
	try {
		const normalized = parts[1].replace(/-/g, '+').replace(/_/g, '/');
		const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
		const json = Buffer.from(padded, 'base64').toString('utf8');
		const payload = JSON.parse(json);
		return typeof payload.email === 'string' && payload.email ? payload.email : null;
	} catch {
		return null;
	}
}

/**
 * Sanitize redirect path so open redirects are prevented and stale auth query params are stripped.
 * @param {string | null | undefined} target
 * @returns {string}
 */
export function sanitizeReturnTo(target) {
	if (!target || typeof target !== 'string') return '/';
	const trimmed = target.trim();
	if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
	try {
		const u = new URL(trimmed, 'http://localhost');
		u.searchParams.delete('auth_error');
		u.searchParams.delete('auth');
		return u.pathname + (u.search || '') + (u.hash || '');
	} catch {
		return '/';
	}
}

/**
 * Fetch OpenAI OIDC discovery document with short in-memory caching.
 * @param {typeof fetch} [fetchFn]
 */
export async function discoverOidcConfig(fetchFn = fetch) {
	const now = Date.now();
	if (oidcCache && now - oidcCache.fetchedAt < OIDC_CACHE_TTL_MS) {
		return oidcCache.data;
	}

	const res = await fetchFn(OIDC_DISCOVERY_URL, {
		headers: { accept: 'application/json' }
	});
	if (!res.ok) {
		throw new Error(`OIDC discovery failed with status ${res.status}`);
	}

	const data = await res.json();
	if (!data?.authorization_endpoint || !data?.token_endpoint) {
		throw new Error('OIDC discovery response missing required endpoints');
	}

	oidcCache = { data, fetchedAt: now };
	return data;
}

/**
 * Ensure ext_agent_host_id is formatted as a URN (`urn:uuid:...` or `urn:...`).
 * @param {string} hostId
 * @returns {string}
 */
export function formatAgentHostId(hostId) {
	const cleaned = String(hostId ?? '').trim();
	if (!cleaned) return `urn:uuid:${crypto.randomUUID()}`;
	return cleaned.startsWith('urn:') ? cleaned : `urn:uuid:${cleaned}`;
}

/**
 * Build the ChatGPT OAuth authorization redirect URL.
 * @param {{
 *   authorizationEndpoint: string,
 *   clientId: string,
 *   hostId: string,
 *   redirectUri: string,
 *   state: string,
 *   nonce: string,
 *   codeChallenge: string,
 *   agentNameHint?: string
 * }} params
 * @returns {string}
 */
export function buildAuthorizationUrl({
	authorizationEndpoint,
	clientId,
	hostId,
	redirectUri,
	state,
	nonce,
	codeChallenge,
	agentNameHint
}) {
	const resolvedClientId = clientId || INITIAL_CLIENT_ID;
	const url = new URL(authorizationEndpoint);
	url.searchParams.set('response_type', 'code');
	url.searchParams.set('client_id', resolvedClientId);
	if (resolvedClientId === INITIAL_CLIENT_ID) {
		url.searchParams.set('agent_name_hint', agentNameHint || AGENT_NAME_HINT);
	}
	url.searchParams.set('redirect_uri', redirectUri);
	url.searchParams.set('scope', OAUTH_SCOPES);
	url.searchParams.set('resource', OAUTH_RESOURCE);
	url.searchParams.set('ext_agent_host_id', formatAgentHostId(hostId));
	url.searchParams.set('state', state);
	url.searchParams.set('nonce', nonce);
	url.searchParams.set('code_challenge', codeChallenge);
	url.searchParams.set('code_challenge_method', 'S256');
	return url.toString();
}

/**
 * Exchange authorization code for OAuth tokens at token_endpoint.
 * @param {{
 *   tokenEndpoint: string,
 *   clientId: string,
 *   code: string,
 *   redirectUri: string,
 *   codeVerifier: string,
 *   fetchFn?: typeof fetch
 * }} params
 */
export async function exchangeAuthorizationCode({
	tokenEndpoint,
	clientId,
	code,
	redirectUri,
	codeVerifier,
	fetchFn = fetch
}) {
	const body = new URLSearchParams({
		grant_type: 'authorization_code',
		client_id: clientId,
		code,
		redirect_uri: redirectUri,
		code_verifier: codeVerifier,
		resource: OAUTH_RESOURCE
	});

	const res = await fetchFn(tokenEndpoint, {
		method: 'POST',
		headers: {
			'content-type': 'application/x-www-form-urlencoded',
			accept: 'application/json'
		},
		body: body.toString()
	});

	const payload = await res.json().catch(() => ({}));
	if (!res.ok || !payload.access_token) {
		const detail = payload.error_description || payload.error || `HTTP ${res.status}`;
		console.error('[oauth] token exchange failed', {
			status: res.status,
			error: payload.error,
			error_description: payload.error_description,
			clientId,
			redirectUri
		});
		throw new Error(`Token exchange failed: ${detail}`);
	}

	return payload;
}

/**
 * Refresh the stored OAuth access token using refresh_token and persist updated credentials.
 * @param {{ db?: StudioDb, fetchFn?: typeof fetch }} [options]
 */
export async function refreshAccessToken({ db = getDb(), fetchFn = fetch } = {}) {
	const session = getOrCreateOAuthSession(db);
	if (!session.refresh_token) {
		throw new OAuthRequiredError('Session expired and no refresh token is available. Please sign in again.');
	}

	const oidc = await discoverOidcConfig(fetchFn);
	const body = new URLSearchParams({
		grant_type: 'refresh_token',
		client_id: session.client_id || INITIAL_CLIENT_ID,
		refresh_token: session.refresh_token,
		resource: OAUTH_RESOURCE
	});

	const res = await fetchFn(oidc.token_endpoint, {
		method: 'POST',
		headers: {
			'content-type': 'application/x-www-form-urlencoded',
			accept: 'application/json'
		},
		body: body.toString()
	});

	const payload = await res.json().catch(() => ({}));
	if (!res.ok || !payload.access_token) {
		clearOAuthTokens(db);
		const detail = payload.error_description || payload.error || `HTTP ${res.status}`;
		throw new OAuthRequiredError(`Token refresh failed (${detail}). Please sign in with ChatGPT again.`);
	}

	const nowSeconds = Math.floor(Date.now() / 1000);
	const expiresIn = Number(payload.expires_in) || 3600;
	const hasPlanScope =
		payload.scope !== undefined
			? hasDirectPlanScope(payload.scope)
			: Boolean(session.has_plan_scope);

	const updated = saveOAuthTokens(db, {
		client_id: payload.client_id || session.client_id,
		access_token: payload.access_token,
		refresh_token: payload.refresh_token || session.refresh_token,
		expires_at: nowSeconds + expiresIn,
		user_email: extractEmailFromIdToken(payload.id_token) ?? session.user_email,
		has_plan_scope: hasPlanScope ? 1 : 0
	});

	return updated;
}

/**
 * Obtain a valid Bearer token for OpenAI Responses API calls, auto-refreshing OAuth if <= 60s left.
 * @param {{
 *   db?: StudioDb,
 *   fetchFn?: typeof fetch,
 *   allowEnvApiKeyFallback?: boolean
 * }} [options]
 */
export async function getValidAccessToken({
	db = getDb(),
	fetchFn = fetch,
	allowEnvApiKeyFallback = true
} = {}) {
	let session = getOrCreateOAuthSession(db);
	const nowSeconds = Math.floor(Date.now() / 1000);

	if (session.access_token) {
		if (session.expires_at && Number(session.expires_at) - 60 <= nowSeconds) {
			session = await refreshAccessToken({ db, fetchFn });
		}
		return {
			token: session.access_token,
			source: 'oauth',
			hasPlanScope: Boolean(session.has_plan_scope),
			userEmail: session.user_email ?? null
		};
	}

	if (allowEnvApiKeyFallback && process.env.OPENAI_API_KEY) {
		return {
			token: process.env.OPENAI_API_KEY,
			source: 'env_api_key',
			hasPlanScope: false,
			userEmail: null
		};
	}

	throw new OAuthRequiredError();
}

/**
 * Revoke refresh token at OIDC revocation_endpoint (best-effort) and wipe local tokens.
 * @param {{ db?: StudioDb, fetchFn?: typeof fetch }} [options]
 */
export async function revokeAndClearSession({ db = getDb(), fetchFn = fetch } = {}) {
	const session = getOrCreateOAuthSession(db);

	if (session.refresh_token) {
		try {
			const oidc = await discoverOidcConfig(fetchFn);
			if (oidc.revocation_endpoint) {
				const body = new URLSearchParams({
					token: session.refresh_token,
					token_type_hint: 'refresh_token',
					client_id: session.client_id || INITIAL_CLIENT_ID
				});
				await fetchFn(oidc.revocation_endpoint, {
					method: 'POST',
					headers: { 'content-type': 'application/x-www-form-urlencoded' },
					body: body.toString()
				});
			}
		} catch {
			// Still clear local session even if remote revocation is unreachable
		}
	}

	return clearOAuthTokens(db);
}

/**
 * Safe public-facing auth status for layout/UI (never exposes tokens).
 * @param {StudioDb} [db]
 */
export function getAuthStatus(db = getDb()) {
	const session = getOrCreateOAuthSession(db);
	const hasOAuth = Boolean(session.access_token);
	const usingEnvApiKey = !hasOAuth && Boolean(process.env.OPENAI_API_KEY);
	return {
		connected: hasOAuth,
		userEmail: session.user_email ?? null,
		hasPlanScope: Boolean(session.has_plan_scope),
		expiresAt: session.expires_at ?? null,
		clientId: session.client_id,
		usingEnvApiKey
	};
}

/**
 * Constant-time string comparison for OAuth state verification.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function safeCompareState(a, b) {
	if (!a || !b) return false;
	const bufA = Buffer.from(String(a), 'utf8');
	const bufB = Buffer.from(String(b), 'utf8');
	if (bufA.length !== bufB.length) return false;
	return crypto.timingSafeEqual(bufA, bufB);
}
