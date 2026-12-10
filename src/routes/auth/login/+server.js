import { redirect } from '@sveltejs/kit';
import { getOrCreateOAuthSession } from '#lib/server/db.js';
import {
	PKCE_COOKIE_NAME,
	buildAuthorizationUrl,
	discoverOidcConfig,
	generatePkcePair,
	sanitizeReturnTo
} from '#lib/server/oauth.js';

/** @type {import('./$types').RequestHandler} */
export async function GET({ url, cookies }) {
	const returnTo = sanitizeReturnTo(url.searchParams.get('returnTo'));

	let authorizationEndpoint;
	try {
		const oidc = await discoverOidcConfig();
		authorizationEndpoint = oidc.authorization_endpoint;
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Unable to reach OpenAI OIDC';
		redirect(302, `/?auth_error=${encodeURIComponent(message)}`);
	}

	const session = getOrCreateOAuthSession();
	const { state, nonce, codeVerifier, codeChallenge } = generatePkcePair();

	cookies.set(
		PKCE_COOKIE_NAME,
		JSON.stringify({ state, nonce, codeVerifier, returnTo }),
		{
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: url.protocol === 'https:',
			maxAge: 600
		}
	);

	const authUrl = buildAuthorizationUrl({
		authorizationEndpoint,
		clientId: session.client_id,
		hostId: session.host_id,
		redirectUri: `${url.origin}/auth/callback`,
		state,
		nonce,
		codeChallenge
	});

	if (new URL(authUrl).protocol !== 'https:') {
		redirect(302, `/?auth_error=${encodeURIComponent('Invalid authorization endpoint protocol')}`);
	}

	redirect(302, authUrl, { external: true });
}
