import { beforeEach, describe, expect, it } from "vitest";
import { base64UrlEncode } from "../../src/lib/auth/jose";
import {
	OIDC_PENDING_KEPT,
	type OidcPending,
	addPending,
	callbackUrl,
	createOidcClient,
	forgetProviders,
	pendingFor,
	readPending,
	readPendingList,
} from "../../src/lib/auth/oidc";
import { createProvider } from "../support/oidc-provider.mjs";

const SITE = "https://academy.example.com";
type Provider = Awaited<ReturnType<typeof createProvider>>;

let provider: Provider;

beforeEach(async () => {
	forgetProviders();
	provider = await createProvider({ issuer: "https://id.example.com" });
});

function client(options: { now?: () => number; claims?: string[]; issuer?: string } = {}) {
	return createOidcClient(
		{
			issuer: options.issuer ?? provider.issuer,
			clientId: provider.clientId,
			clientSecret: provider.clientSecret,
			scopes: "openid email profile",
			metadataClaims: options.claims ?? [],
		},
		{ fetch: provider.fetch as typeof fetch, now: options.now },
	);
}

/** What a browser does between the two: open the provider's page and press Continue. */
async function signInAtProvider(location: string, who: Record<string, string> = {}): Promise<URL> {
	const authorize = new URL(location);
	const form = new URLSearchParams(authorize.searchParams);
	for (const [k, v] of Object.entries(who)) form.set(k, v);
	const answer = await provider.handle(
		new Request(`${provider.issuer}/authorize`, {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: form,
		}),
	);
	expect(answer.status).toBe(302);
	return new URL(answer.headers.get("Location") ?? "");
}

async function roundTrip(
	options: Parameters<typeof client>[0] = {},
	who: Record<string, string> = {},
): Promise<{ pending: OidcPending; callback: URL; oidc: ReturnType<typeof client> }> {
	const oidc = client(options);
	const { location, pending } = await oidc.begin(SITE, "/courses/intro");
	const callback = await signInAtProvider(location, who);
	return { pending, callback, oidc };
}

describe("OpenID Connect sign-in", () => {
	it("sends the browser to the provider with PKCE S256, state and nonce", async () => {
		const { location, pending } = await client().begin(SITE, "/courses/intro");
		const url = new URL(location);
		expect(url.origin + url.pathname).toBe("https://id.example.com/authorize");
		expect(Object.fromEntries(url.searchParams)).toMatchObject({
			response_type: "code",
			client_id: "academy",
			redirect_uri: callbackUrl(SITE),
			scope: "openid email profile",
			state: pending.state,
			nonce: pending.nonce,
			code_challenge_method: "S256",
		});
		// The verifier itself never leaves the site; its S256 hash does.
		expect(location).not.toContain(pending.verifier);
		const digest = await crypto.subtle.digest(
			"SHA-256",
			new TextEncoder().encode(pending.verifier),
		);
		expect(url.searchParams.get("code_challenge")).toBe(base64UrlEncode(new Uint8Array(digest)));
		expect(pending.next).toBe("/courses/intro");
		expect(readPending(JSON.parse(JSON.stringify(pending)))).toEqual(pending);
	});

	it("signs in the person the provider names, sub as the external ID", async () => {
		const { oidc, callback, pending } = await roundTrip({ claims: ["plan"] }, { plan: "team" });
		const result = await oidc.finish(callback, pending);
		expect(result).toEqual({
			ok: true,
			next: "/courses/intro",
			identity: {
				id: "oidc-user-1",
				email: "olive@example.com",
				name: "Olive Dee",
				emailVerified: true,
				metadata: { plan: "team" },
			},
		});
	});

	it("accepts an unverified email and says it is unverified", async () => {
		provider.settings.emailVerified = false;
		const { oidc, callback, pending } = await roundTrip();
		const result = await oidc.finish(callback, pending);
		expect(result.ok && result.identity.emailVerified).toBe(false);
	});

	it("asks userinfo for the email when the ID token has none", async () => {
		provider.settings.omitEmailFromIdToken = true;
		const { oidc, callback, pending } = await roundTrip();
		const result = await oidc.finish(callback, pending);
		expect(result.ok && result.identity).toMatchObject({
			email: "olive@example.com",
			emailVerified: true,
		});
	});

	it("fails without a session when the state does not match, or there is none", async () => {
		const { oidc, callback, pending } = await roundTrip();
		expect(await oidc.finish(callback, { ...pending, state: "another" })).toEqual({
			ok: false,
			reason: "state",
		});
		expect(await oidc.finish(callback, null)).toEqual({ ok: false, reason: "state" });
		const noState = new URL(callback);
		noState.searchParams.delete("state");
		expect(await oidc.finish(noState, pending)).toEqual({ ok: false, reason: "state" });
	});

	it("fails when the code is used a second time", async () => {
		const { oidc, callback, pending } = await roundTrip();
		expect((await oidc.finish(callback, pending)).ok).toBe(true);
		expect(await oidc.finish(callback, pending)).toEqual({ ok: false, reason: "token" });
	});

	it("fails when the PKCE verifier is not the one the challenge was made from", async () => {
		const { oidc, callback, pending } = await roundTrip();
		expect(await oidc.finish(callback, { ...pending, verifier: "x".repeat(64) })).toEqual({
			ok: false,
			reason: "token",
		});
	});

	it("checks the ID token's nonce, issuer, audience and expiry", async () => {
		const cases: [Record<string, unknown>, string][] = [
			[{ nonce: "replayed-nonce" }, "nonce"],
			[{ nonce: undefined }, "nonce"],
			[{ iss: "https://evil.example.com" }, "issuer"],
			[{ aud: "another-client" }, "audience"],
			[{ aud: ["academy", "another-client"] }, "audience"],
			[{ exp: Math.floor(Date.now() / 1000) - 120 }, "expired"],
			[{ iat: Math.floor(Date.now() / 1000) + 600 }, "expired"],
		];
		for (const [claims, reason] of cases) {
			provider.settings.idToken = claims;
			const { oidc, callback, pending } = await roundTrip();
			expect(await oidc.finish(callback, pending), JSON.stringify(claims)).toEqual({
				ok: false,
				reason,
			});
		}
		// Several audiences are fine when the token was issued to this site (azp).
		provider.settings.idToken = { aud: ["academy", "another-client"], azp: "academy" };
		const { oidc, callback, pending } = await roundTrip();
		expect((await oidc.finish(callback, pending)).ok).toBe(true);
	});

	it("refuses an ID token signed with a key the provider does not publish", async () => {
		provider.settings.signWithStrangerKey = true;
		const { oidc, callback, pending } = await roundTrip();
		expect(await oidc.finish(callback, pending)).toEqual({ ok: false, reason: "signature" });
	});

	it("reads the provider's keys again when it has rotated them", async () => {
		const first = await roundTrip();
		expect((await first.oidc.finish(first.callback, first.pending)).ok).toBe(true);
		// The same provider with a new key under the same key ID, two minutes on.
		provider = await createProvider({ issuer: "https://id.example.com" });
		const later = () => Date.now() + 2 * 60 * 1000;
		const second = await roundTrip({ now: later });
		expect((await second.oidc.finish(second.callback, second.pending)).ok).toBe(true);
	});

	it("refuses an unsigned ID token or one signed with a shared secret", async () => {
		for (const header of [{ alg: "none" }, { alg: "HS256" }]) {
			const original = provider.handle;
			const { callback, pending } = await roundTrip();
			// Swap the token endpoint's answer for one carrying this header.
			const forged = async (input: RequestInfo | URL, init?: RequestInit) => {
				const request = new Request(input, init);
				if (!request.url.endsWith("/token")) return original(request);
				const answer = (await (await original(request)).json()) as { id_token: string };
				const [, payload, signature] = answer.id_token.split(".");
				const head = base64UrlEncode(new TextEncoder().encode(JSON.stringify(header)));
				return Response.json({
					...answer,
					id_token: `${head}.${payload}.${header.alg === "none" ? "" : signature}`,
				});
			};
			const forgedClient = createOidcClient(
				{
					issuer: provider.issuer,
					clientId: provider.clientId,
					clientSecret: provider.clientSecret,
					scopes: "openid",
					metadataClaims: [],
				},
				{ fetch: forged as typeof fetch },
			);
			expect(await forgedClient.finish(callback, pending), header.alg).toEqual({
				ok: false,
				reason: "signature",
			});
		}
	});

	it("passes on the provider's error, and fails when the provider cannot be reached", async () => {
		const { oidc, pending } = await roundTrip();
		const denied = new URL(`${callbackUrl(SITE)}?error=access_denied&state=${pending.state}`);
		expect(await oidc.finish(denied, pending)).toMatchObject({
			ok: false,
			reason: "provider-error",
		});

		forgetProviders();
		const down = createOidcClient(
			{
				issuer: "https://down.example.com",
				clientId: "a",
				clientSecret: "b",
				scopes: "openid",
				metadataClaims: [],
			},
			{ fetch: provider.fetch as typeof fetch },
		);
		await expect(down.begin(SITE, "/")).rejects.toThrow();
		const callback = new URL(`${callbackUrl(SITE)}?code=x&state=${pending.state}`);
		expect(await down.finish(callback, pending)).toMatchObject({
			ok: false,
			reason: "unavailable",
		});
	});

	it("refuses a provider that names another issuer in its configuration", async () => {
		provider.settings.discoveryIssuer = "https://elsewhere.example.com";
		await expect(client().begin(SITE, "/")).rejects.toThrow(/calls itself/);
	});

	it("keeps a few sign-ins in progress, and finishes the one the callback names", async () => {
		const oidc = client();
		const starts = [];
		for (let i = 0; i < OIDC_PENDING_KEPT + 1; i++) starts.push(await oidc.begin(SITE, `/p${i}`));
		const kept = starts.reduce((list, s) => addPending(list, s.pending), [] as OidcPending[]);
		expect(kept.map((p) => p.next)).toEqual(["/p3", "/p2", "/p1"]);
		// Through the cookie and back: a list, or the single one an older cookie held.
		const stored = readPendingList(JSON.parse(JSON.stringify(kept)));
		expect(stored).toEqual(kept);
		expect(readPendingList(JSON.parse(JSON.stringify(kept[0])))).toEqual([kept[0]]);

		// The browser went with the second-newest: that one finishes.
		const callback = await signInAtProvider(starts[2].location);
		const pending = pendingFor(stored, callback.searchParams.get("state"));
		expect(pending?.next).toBe("/p2");
		expect(await oidc.finish(callback, pending)).toMatchObject({ ok: true, next: "/p2" });
		// The oldest was dropped, and an unknown state matches nothing.
		expect(pendingFor(stored, starts[0].pending.state)).toBeNull();
		expect(pendingFor(stored, null)).toBeNull();
	});

	it("keeps next to this site", async () => {
		const { pending } = await client().begin(SITE, "https://evil.example.com/");
		expect(pending.next).toBe("/");
	});
});
