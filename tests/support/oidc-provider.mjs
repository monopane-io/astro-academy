/**
 * A small OpenID provider for tests: discovery, an authorize page with a
 * form to choose who signs in, a token endpoint (authorization code with
 * PKCE, client_secret_basic, each code used once), the JWKS and userinfo.
 * ID tokens are signed with RS256 under a key made at start.
 *
 * Given `handoffSecret`, it also plays a customer's product for the signed
 * hand-off (AUTH_MODE=jwt): /product-login asks who to sign in as, then
 * sends the browser to the academy's /auth/jwt with an HS256 token, back to
 * the address in `return_to`.
 *
 * `createProvider(options).handle(request)` answers a Request, for unit tests
 * that hand it to the site as its fetch. `node tests/support/oidc-provider.mjs`
 * serves it over http for the browser test (OIDC_TEST_PORT, default 9400;
 * SSO_JWT_SECRET for /product-login).
 *
 * Options that break it on purpose, for the tests of what the site refuses:
 * `idToken` (claims to change in the next ID token), `signWithStrangerKey`,
 * `omitEmailFromIdToken`, `emailVerified`.
 */

import { fileURLToPath } from "node:url";

const encoder = new TextEncoder();
const b64url = (bytes) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes)))
		.replace(/\+/g, "-")
		.replace(/\//g, "_")
		.replace(/=+$/, "");
const json = (value) => b64url(encoder.encode(JSON.stringify(value)));

async function rsaKey() {
	return crypto.subtle.generateKey(
		{
			name: "RSASSA-PKCS1-v1_5",
			modulusLength: 2048,
			publicExponent: new Uint8Array([1, 0, 1]),
			hash: "SHA-256",
		},
		true,
		["sign", "verify"],
	);
}

export async function createProvider(options = {}) {
	const issuer = options.issuer ?? "http://127.0.0.1:9400";
	const clientId = options.clientId ?? "academy";
	const clientSecret = options.clientSecret ?? "academy-client-secret";
	const redirectUris = options.redirectUris ?? null; // null: any
	const keyPair = await rsaKey();
	const stranger = await rsaKey();
	const kid = "test-key-1";
	const { kty, n, e } = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
	const publicJwk = { kty, n, e, kid, use: "sig", alg: "RS256" };

	/** code -> what it was issued for; deleted when used. */
	const codes = new Map();
	/** access token -> claims for userinfo. */
	const accessTokens = new Map();
	const settings = {
		emailVerified: options.emailVerified ?? true,
		omitEmailFromIdToken: options.omitEmailFromIdToken ?? false,
		signWithStrangerKey: false,
		idToken: {},
		discoveryIssuer: issuer,
	};

	async function signIdToken(claims) {
		const header = { alg: "RS256", typ: "JWT", kid };
		const head = `${json(header)}.${json(claims)}`;
		const key = settings.signWithStrangerKey ? stranger.privateKey : keyPair.privateKey;
		const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, encoder.encode(head));
		return `${head}.${b64url(signature)}`;
	}

	function page(body, status = 200) {
		return new Response(
			`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Test provider</title></head><body>${body}</body></html>`,
			{
				status,
				headers: { "Content-Type": "text/html; charset=utf-8" },
			},
		);
	}

	const htmlEscape = (value) => String(value).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

	async function authorize(request, url) {
		const params =
			request.method === "POST" ? new URLSearchParams(await request.text()) : url.searchParams;
		const redirectUri = params.get("redirect_uri") ?? "";
		if (params.get("client_id") !== clientId) return page("Unknown client", 400);
		if (redirectUris && !redirectUris.includes(redirectUri))
			return page("Unknown redirect_uri", 400);
		if (params.get("response_type") !== "code") return page("response_type must be code", 400);
		if (params.get("code_challenge_method") !== "S256" || !params.get("code_challenge")) {
			return page("PKCE S256 is required", 400);
		}
		if (request.method === "GET") {
			const hidden = [...params]
				.map(([k, v]) => `<input type="hidden" name="${htmlEscape(k)}" value="${htmlEscape(v)}">`)
				.join("");
			return page(`<h1>Test provider</h1><form method="post">${hidden}
<label>Subject <input name="sub" value="oidc-user-1"></label>
<label>Name <input name="name" value="Olive Dee"></label>
<label>Email <input name="email" value="olive@example.com"></label>
<label>Plan <input name="plan" value="team"></label>
<button type="submit">Continue</button></form>`);
		}
		const code = b64url(crypto.getRandomValues(new Uint8Array(24)));
		codes.set(code, {
			redirectUri,
			challenge: params.get("code_challenge"),
			nonce: params.get("nonce"),
			sub: params.get("sub") || "oidc-user-1",
			name: params.get("name") || "Olive Dee",
			email: params.get("email") || "olive@example.com",
			plan: params.get("plan") || undefined,
		});
		const back = new URL(redirectUri);
		back.searchParams.set("code", code);
		back.searchParams.set("state", params.get("state") ?? "");
		return new Response(null, { status: 302, headers: { Location: back.href } });
	}

	async function token(request) {
		const auth = request.headers.get("Authorization") ?? "";
		const [id, secret] = atob(auth.replace(/^Basic /, ""))
			.split(":")
			.map((part) => decodeURIComponent(part));
		if (id !== clientId || secret !== clientSecret) {
			return Response.json({ error: "invalid_client" }, { status: 401 });
		}
		const body = new URLSearchParams(await request.text());
		const grant = codes.get(body.get("code") ?? "");
		// Used once: gone before anything else is checked.
		codes.delete(body.get("code") ?? "");
		if (!grant || body.get("grant_type") !== "authorization_code") {
			return Response.json({ error: "invalid_grant" }, { status: 400 });
		}
		if (body.get("redirect_uri") !== grant.redirectUri) {
			return Response.json({ error: "invalid_grant" }, { status: 400 });
		}
		const digest = await crypto.subtle.digest(
			"SHA-256",
			encoder.encode(body.get("code_verifier") ?? ""),
		);
		if (b64url(digest) !== grant.challenge) {
			return Response.json({ error: "invalid_grant", error_description: "PKCE" }, { status: 400 });
		}
		const now = Math.floor(Date.now() / 1000);
		const profile = {
			sub: grant.sub,
			name: grant.name,
			email: grant.email,
			email_verified: settings.emailVerified,
			...(grant.plan ? { plan: grant.plan } : {}),
		};
		const all = {
			iss: issuer,
			aud: clientId,
			iat: now,
			exp: now + 300,
			nonce: grant.nonce,
			...profile,
			...settings.idToken,
		};
		const left = settings.omitEmailFromIdToken ? ["email", "email_verified"] : [];
		const claims = Object.fromEntries(
			Object.entries(all).filter(([k, v]) => v !== undefined && !left.includes(k)),
		);
		const accessToken = b64url(crypto.getRandomValues(new Uint8Array(24)));
		accessTokens.set(accessToken, profile);
		return Response.json({
			access_token: accessToken,
			token_type: "Bearer",
			expires_in: 300,
			id_token: await signIdToken(claims),
		});
	}

	async function productLogin(request, url) {
		if (!options.handoffSecret) return new Response("Not found", { status: 404 });
		if (request.method === "GET") {
			const returnTo = url.searchParams.get("return_to") ?? "";
			return page(`<h1>Test product</h1><form method="post">
<input type="hidden" name="return_to" value="${htmlEscape(returnTo)}">
<label>Subject <input name="sub" value="product-user-1"></label>
<label>Name <input name="name" value="Jay Doe"></label>
<label>Email <input name="email" value="jay@example.com"></label>
<label>Plan <input name="plan" value="pro"></label>
<button type="submit">Go to the academy</button></form>`);
		}
		const form = new URLSearchParams(await request.text());
		const returnTo = new URL(form.get("return_to") ?? "");
		const now = Math.floor(Date.now() / 1000);
		const claims = {
			sub: form.get("sub"),
			name: form.get("name"),
			email: form.get("email"),
			plan: form.get("plan"),
			iat: now,
			exp: now + 120,
			jti: crypto.randomUUID(),
		};
		const head = `${json({ alg: "HS256", typ: "JWT" })}.${json(claims)}`;
		const key = await crypto.subtle.importKey(
			"raw",
			encoder.encode(options.handoffSecret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(head));
		const back = new URL("/auth/jwt", returnTo.origin);
		back.searchParams.set("token", `${head}.${b64url(signature)}`);
		back.searchParams.set("next", returnTo.href);
		return new Response(null, { status: 302, headers: { Location: back.href } });
	}

	async function handle(request) {
		const url = new URL(request.url);
		switch (url.pathname) {
			case "/product-login":
				return productLogin(request, url);
			case "/.well-known/openid-configuration":
				return Response.json({
					issuer: settings.discoveryIssuer,
					authorization_endpoint: `${issuer}/authorize`,
					token_endpoint: `${issuer}/token`,
					jwks_uri: `${issuer}/jwks`,
					userinfo_endpoint: `${issuer}/userinfo`,
					response_types_supported: ["code"],
					id_token_signing_alg_values_supported: ["RS256"],
					token_endpoint_auth_methods_supported: ["client_secret_basic"],
					code_challenge_methods_supported: ["S256"],
				});
			case "/jwks":
				return Response.json({ keys: [publicJwk] });
			case "/authorize":
				return authorize(request, url);
			case "/token":
				return request.method === "POST" ? token(request) : new Response(null, { status: 405 });
			case "/userinfo": {
				const profile = accessTokens.get(
					(request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""),
				);
				return profile
					? Response.json(profile)
					: Response.json({ error: "invalid_token" }, { status: 401 });
			}
			default:
				return new Response("Not found", { status: 404 });
		}
	}

	return {
		issuer,
		clientId,
		clientSecret,
		settings,
		handle,
		/** A fetch that answers this provider's addresses and nothing else. */
		fetch: async (input, init) => {
			const request = new Request(input, init);
			if (!request.url.startsWith(issuer)) throw new TypeError(`no route to ${request.url}`);
			return handle(request);
		},
		/** Sign anything, to test what the site makes of it. */
		signIdToken,
	};
}

// Run directly: serve over http for the browser test.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const { createServer } = await import("node:http");
	const port = Number(process.env.OIDC_TEST_PORT ?? 9400);
	const provider = await createProvider({
		issuer: `http://127.0.0.1:${port}`,
		clientId: process.env.OIDC_TEST_CLIENT_ID ?? "academy",
		clientSecret: process.env.OIDC_TEST_CLIENT_SECRET ?? "academy-client-secret",
		handoffSecret: process.env.SSO_JWT_SECRET,
	});
	createServer(async (req, res) => {
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const body = chunks.length > 0 ? Buffer.concat(chunks) : undefined;
		const request = new Request(`http://127.0.0.1:${port}${req.url}`, {
			method: req.method,
			headers: req.headers,
			body: req.method === "GET" || req.method === "HEAD" ? undefined : body,
		});
		const response = await provider.handle(request);
		res.writeHead(response.status, Object.fromEntries(response.headers));
		res.end(Buffer.from(await response.arrayBuffer()));
	}).listen(port, "127.0.0.1", () =>
		console.log(`Test OpenID provider on http://127.0.0.1:${port}`),
	);
}
