import { redirect } from '@sveltejs/kit';
import { getOrCreateOAuthSession, saveOAuthTokens } from '#lib/server/db.js';
import {
	PKCE_COOKIE_NAME,
	discoverOidcConfig,
	exchangeAuthorizationCode,
	extractEmailFromIdToken,
	hasDirectPlanScope,
	safeCompareState,
	sanitizeReturnTo
} from '#lib/server/oauth.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url, cookies }) {
	const oauthError = url.searchParams.get('error');
	if (oauthError) {
		const desc = url.searchParams.get('error_description') || oauthError;
		cookies.delete(PKCE_COOKIE_NAME, { path: '/' });
		redirect(302, `/?auth_error=${encodeURIComponent(desc)}`);
	}

	const rawCookie = cookies.get(PKCE_COOKIE_NAME);
	cookies.delete(PKCE_COOKIE_NAME, { path: '/' });

	if (!rawCookie) {
		redirect(302, '/?auth_error=' + encodeURIComponent('OAuth session cookie missing or expired'));
	}

	let pkceState;
	try {
		pkceState = JSON.parse(rawCookie);
	} catch {
		redirect(302, '/?auth_error=' + encodeURIComponent('Invalid OAuth state cookie'));
	}

	const state = url.searchParams.get('state') || '';
	const code = url.searchParams.get('code') || '';
	const returnTo = sanitizeReturnTo(pkceState.returnTo);

	if (!safeCompareState(state, pkceState.state)) {
		redirect(302, '/?auth_error=' + encodeURIComponent('OAuth state mismatch'));
	}
	if (!code) {
		redirect(302, '/?auth_error=' + encodeURIComponent('Authorization code missing'));
	}

	const session = getOrCreateOAuthSession();
	const clientId = url.searchParams.get('client_id') || session.client_id;

	try {
		const oidc = await discoverOidcConfig();
		const tokens = await exchangeAuthorizationCode({
			tokenEndpoint: oidc.token_endpoint,
			clientId,
			code,
			redirectUri: `${url.origin}/auth/callback`,
			codeVerifier: pkceState.codeVerifier
		});

		let userEmail = extractEmailFromIdToken(tokens.id_token);
		if (!userEmail && oidc.userinfo_endpoint) {
			try {
				const userRes = await fetch(oidc.userinfo_endpoint, {
					headers: { authorization: `Bearer ${tokens.access_token}` }
				});
				if (userRes.ok) {
					const userJson = await userRes.json();
					if (typeof userJson?.email === 'string') {
						userEmail = userJson.email;
					}
				}
			} catch {
				// Optional userinfo lookup
			}
		}

		const nowSeconds = Math.floor(Date.now() / 1000);
		const expiresIn = Number(tokens.expires_in) || 3600;
		const hasPlanScope = hasDirectPlanScope(tokens.scope);

		saveOAuthTokens(undefined, {
			client_id: tokens.client_id || clientId,
			access_token: tokens.access_token,
			refresh_token: tokens.refresh_token ?? session.refresh_token ?? null,
			expires_at: nowSeconds + expiresIn,
			user_email: userEmail,
			has_plan_scope: hasPlanScope ? 1 : 0
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'OAuth token exchange failed';
		redirect(302, `/?auth_error=${encodeURIComponent(message)}`);
	}

	const separator = returnTo.includes('?') ? '&' : '?';
	redirect(302, `${returnTo}${separator}auth=connected`);
}
