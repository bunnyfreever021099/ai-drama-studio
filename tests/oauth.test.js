import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { createDatabase, getOrCreateOAuthSession, saveOAuthTokens } from '#lib/server/db.js';
import {
	AGENT_NAME_HINT,
	INITIAL_CLIENT_ID,
	OAUTH_RESOURCE,
	OAUTH_SCOPES,
	base64UrlEncode,
	buildAuthorizationUrl,
	clearOidcCache,
	exchangeAuthorizationCode,
	extractEmailFromIdToken,
	generatePkcePair,
	getAuthStatus,
	getValidAccessToken,
	hasDirectPlanScope,
	revokeAndClearSession,
	safeCompareState,
	sanitizeReturnTo
} from '#lib/server/oauth.js';

function makeFakeJwt(payload) {
	const header = base64UrlEncode(Buffer.from(JSON.stringify({ alg: 'none' })));
	const body = base64UrlEncode(Buffer.from(JSON.stringify(payload)));
	return `${header}.${body}.sig`;
}

describe('ChatGPT OAuth 2.0 + PKCE', () => {
	/** @type {import('better-sqlite3').Database} */
	let db;

	beforeEach(() => {
		db = createDatabase(':memory:');
		clearOidcCache();
	});

	afterEach(() => {
		db.close();
		clearOidcCache();
	});

	it('generates valid S256 PKCE codeChallenge from codeVerifier', () => {
		const { state, nonce, codeVerifier, codeChallenge } = generatePkcePair();
		expect(state.length).toBeGreaterThan(15);
		expect(nonce.length).toBeGreaterThan(15);
		const expected = base64UrlEncode(crypto.createHash('sha256').update(codeVerifier).digest());
		expect(codeChallenge).toBe(expected);
	});

	it('builds authorization URL with all required spec parameters and dynamic registration hints', () => {
		const pkce = generatePkcePair();
		const authUrl = new URL(
			buildAuthorizationUrl({
				authorizationEndpoint: 'https://auth.openai.com/api/accounts/authorize',
				clientId: INITIAL_CLIENT_ID,
				hostId: 'host-uuid-1234',
				redirectUri: 'http://localhost:5173/auth/callback',
				state: pkce.state,
				nonce: pkce.nonce,
				codeChallenge: pkce.codeChallenge
			})
		);

		expect(authUrl.searchParams.get('response_type')).toBe('code');
		expect(authUrl.searchParams.get('client_id')).toBe('dynamic_agent_client');
		expect(authUrl.searchParams.get('agent_name_hint')).toBe(AGENT_NAME_HINT);
		expect(authUrl.searchParams.get('redirect_uri')).toBe('http://localhost:5173/auth/callback');
		expect(authUrl.searchParams.get('scope')).toBe(OAUTH_SCOPES);
		expect(authUrl.searchParams.get('resource')).toBe(OAUTH_RESOURCE);
		expect(authUrl.searchParams.get('ext_agent_host_id')).toBe('urn:uuid:host-uuid-1234');
		expect(authUrl.searchParams.get('state')).toBe(pkce.state);
		expect(authUrl.searchParams.get('nonce')).toBe(pkce.nonce);
		expect(authUrl.searchParams.get('code_challenge')).toBe(pkce.codeChallenge);
		expect(authUrl.searchParams.get('code_challenge_method')).toBe('S256');

		const issuedUrl = new URL(
			buildAuthorizationUrl({
				authorizationEndpoint: 'https://auth.openai.com/api/accounts/authorize',
				clientId: 'oaiapp_existing123',
				hostId: 'urn:uuid:11111111-2222-3333-4444-555555555555',
				redirectUri: 'http://localhost:5173/auth/callback',
				state: pkce.state,
				nonce: pkce.nonce,
				codeChallenge: pkce.codeChallenge
			})
		);
		expect(issuedUrl.searchParams.get('client_id')).toBe('oaiapp_existing123');
		expect(issuedUrl.searchParams.get('agent_name_hint')).toBeNull();
		expect(issuedUrl.searchParams.get('ext_agent_host_id')).toBe(
			'urn:uuid:11111111-2222-3333-4444-555555555555'
		);
	});

	it('validates scopes, JWT email extraction, safe state & returnTo checks', () => {
		expect(hasDirectPlanScope('openid profile chatgpt.tokens.use.direct')).toBe(true);
		expect(hasDirectPlanScope('openid profile')).toBe(false);
		expect(hasDirectPlanScope('chatgpt.tokens.use.direct.extra')).toBe(false);

		const jwt = makeFakeJwt({ email: 'creator@drama.studio' });
		expect(extractEmailFromIdToken(jwt)).toBe('creator@drama.studio');
		expect(extractEmailFromIdToken('invalid')).toBeNull();

		expect(safeCompareState('abc', 'abc')).toBe(true);
		expect(safeCompareState('abc', 'abd')).toBe(false);
		expect(sanitizeReturnTo('/projects/1/episodes/2')).toBe('/projects/1/episodes/2');
		expect(sanitizeReturnTo('/?auth_error=Token%20failed')).toBe('/');
		expect(sanitizeReturnTo('/projects/1?auth=connected&tab=shots')).toBe('/projects/1?tab=shots');
		expect(sanitizeReturnTo('//evil.com')).toBe('/');
		expect(sanitizeReturnTo('https://evil.com')).toBe('/');
	});

	it('exchanges authorization code using form-urlencoded POST with RFC 8707 resource', async () => {
		let capturedUrl = '';
		let capturedBody = '';
		const mockFetch = async (url, init) => {
			capturedUrl = url;
			capturedBody = init.body;
			return new Response(
				JSON.stringify({
					access_token: 'new_access',
					refresh_token: 'new_refresh',
					expires_in: 3600,
					scope: OAUTH_SCOPES
				}),
				{ status: 200, headers: { 'content-type': 'application/json' } }
			);
		};

		const tokens = await exchangeAuthorizationCode({
			tokenEndpoint: 'https://auth.openai.com/oauth/token',
			clientId: 'dyn_client_99',
			code: 'auth_code_xyz',
			redirectUri: 'http://localhost:5173/auth/callback',
			codeVerifier: 'verifier_123',
			fetchFn: mockFetch
		});

		expect(capturedUrl).toBe('https://auth.openai.com/oauth/token');
		const params = new URLSearchParams(capturedBody);
		expect(params.get('grant_type')).toBe('authorization_code');
		expect(params.get('client_id')).toBe('dyn_client_99');
		expect(params.get('code')).toBe('auth_code_xyz');
		expect(params.get('code_verifier')).toBe('verifier_123');
		expect(params.get('resource')).toBe(OAUTH_RESOURCE);
		expect(tokens.access_token).toBe('new_access');
	});

	it('auto-refreshes token when expires_at - 60 <= now and preserves unrotated refresh_token', async () => {
		const now = Math.floor(Date.now() / 1000);
		saveOAuthTokens(db, {
			client_id: 'dyn_client_1',
			access_token: 'stale_access',
			refresh_token: 'sticky_refresh',
			expires_at: now + 30, // within 60s window
			user_email: 'user@test.com',
			has_plan_scope: 1
		});

		let calls = 0;
		let refreshBody = '';
		const mockFetch = async (url, init) => {
			calls += 1;
			if (url.includes('openid-configuration')) {
				return new Response(
					JSON.stringify({
						authorization_endpoint: 'https://auth.openai.com/authorize',
						token_endpoint: 'https://auth.openai.com/token',
						revocation_endpoint: 'https://auth.openai.com/revoke'
					}),
					{ status: 200 }
				);
			}
			refreshBody = init.body;
			return new Response(
				JSON.stringify({
					access_token: 'fresh_access',
					expires_in: 7200,
					scope: OAUTH_SCOPES
				}),
				{ status: 200 }
			);
		};

		const result = await getValidAccessToken({
			db,
			fetchFn: mockFetch,
			allowEnvApiKeyFallback: false
		});
		expect(result.token).toBe('fresh_access');
		expect(result.hasPlanScope).toBe(true);
		expect(calls).toBe(2);
		expect(new URLSearchParams(refreshBody).get('resource')).toBe(OAUTH_RESOURCE);

		const session = getOrCreateOAuthSession(db);
		expect(session.access_token).toBe('fresh_access');
		expect(session.refresh_token).toBe('sticky_refresh');

		// Subsequent call within valid lifetime should not hit token_endpoint again
		const second = await getValidAccessToken({
			db,
			fetchFn: async () => {
				throw new Error('Should not refresh fresh token');
			},
			allowEnvApiKeyFallback: false
		});
		expect(second.token).toBe('fresh_access');
	});

	it('revokes refresh token on logout and wipes tokens while keeping auth status clean', async () => {
		saveOAuthTokens(db, {
			client_id: 'dyn_client_1',
			access_token: 'tok',
			refresh_token: 'ref',
			expires_at: Math.floor(Date.now() / 1000) + 3600,
			user_email: 'user@test.com',
			has_plan_scope: 1
		});

		expect(getAuthStatus(db)).toEqual({
			connected: true,
			userEmail: 'user@test.com',
			hasPlanScope: true,
			expiresAt: expect.any(Number),
			clientId: 'dyn_client_1',
			usingEnvApiKey: false
		});

		let revokedToken = null;
		const mockFetch = async (url, init) => {
			if (url.includes('openid-configuration')) {
				return new Response(
					JSON.stringify({
						authorization_endpoint: 'https://auth.openai.com/authorize',
						token_endpoint: 'https://auth.openai.com/token',
						revocation_endpoint: 'https://auth.openai.com/revoke'
					}),
					{ status: 200 }
				);
			}
			const params = new URLSearchParams(init.body);
			revokedToken = params.get('token');
			return new Response('', { status: 200 });
		};

		await revokeAndClearSession({ db, fetchFn: mockFetch });
		expect(revokedToken).toBe('ref');

		const statusAfter = getAuthStatus(db);
		expect(statusAfter.connected).toBe(false);
		expect(statusAfter.userEmail).toBeNull();
		expect(statusAfter.clientId).toBe('dyn_client_1');
	});
});
