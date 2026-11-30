import { describe, expect, it } from "vitest";
import { base64UrlEncode } from "../../src/lib/auth/jose";
import { JWT_MAX_LIFETIME, loginRedirect, verifyHandoff } from "../../src/lib/auth/jwt";
import type { TokenStore } from "../../src/lib/auth/types";
import { safeReturn } from "../../src/lib/session";

const SECRET = "a-hand-off-secret-of-at-least-32-bytes";
const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const now = Math.floor(NOW / 1000);

const encode = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));

/** Sign a token the way a customer's product would, with HS256 under `secret`. */
async function sign(
	claims: Record<string, unknown>,
	options: { secret?: string; header?: Record<string, unknown> } = {},
): Promise<string> {
	const head = `${encode(options.header ?? { alg: "HS256", typ: "JWT" })}.${encode(claims)}`;
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(options.secret ?? SECRET),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(head));
	return `${head}.${base64UrlEncode(new Uint8Array(signature))}`;
}

const good = (extra: Record<string, unknown> = {}) => ({
	sub: "acct_42",
	email: "Ada@Example.com",
	name: "Ada Lovelace",
	iat: now,
	exp: now + 120,
	jti: crypto.randomUUID(),
	...extra,
});

function memoryStore() {
	const items = new Map<string, { value: string; ttl?: number }>();
	const store: TokenStore = {
		async get(key) {
			return items.get(key)?.value ?? null;
		},
		async put(key, value, options) {
			items.set(key, { value, ttl: options?.expirationTtl });
		},
		async delete(key) {
			items.delete(key);
		},
	};
	return { store, items };
}

function check(token: string, store = memoryStore().store, metadataClaims: string[] = []) {
	return verifyHandoff(token, { secret: SECRET, store, metadataClaims, now: () => NOW });
}

describe("jwt hand-off", () => {
	it("signs in the person the token names, with sub as the external ID", async () => {
		const result = await check(await sign(good()));
		expect(result).toEqual({
			ok: true,
			identity: {
				id: "acct_42",
				email: "ada@example.com",
				name: "Ada Lovelace",
				metadata: undefined,
			},
		});
	});

	it("takes a name from the email when the token has none", async () => {
		const { name: _, ...claims } = good();
		const result = await check(await sign(claims));
		expect(result.ok && result.identity.name).toBe("ada");
	});

	it("copies the claims SSO_METADATA_CLAIMS names, and no others", async () => {
		const token = await sign(good({ plan: "pro", company: { name: "Acme" }, role: "owner" }));
		const result = await check(token, memoryStore().store, ["plan", "company", "missing"]);
		expect(result.ok && result.identity.metadata).toEqual({
			plan: "pro",
			company: { name: "Acme" },
		});
	});

	it("refuses a wrong signature", async () => {
		const token = await sign(good(), { secret: "another-secret-another-secret-xx" });
		expect(await check(token)).toEqual({ ok: false, reason: "signature" });
		// A token altered after signing.
		const [h, , s] = (await sign(good())).split(".");
		const altered = `${h}.${encode(good({ sub: "admin" }))}.${s}`;
		expect(await check(altered)).toEqual({ ok: false, reason: "signature" });
	});

	it("refuses any algorithm but HS256, including none", async () => {
		const [, payload] = (await sign(good())).split(".");
		const none = `${encode({ alg: "none", typ: "JWT" })}.${payload}.`;
		expect(await check(none)).toEqual({ ok: false, reason: "algorithm" });
		for (const alg of ["HS384", "HS512", "RS256", "hs256"]) {
			const token = await sign(good(), { header: { alg, typ: "JWT" } });
			expect(await check(token), alg).toEqual({ ok: false, reason: "algorithm" });
		}
		const critical = await sign(good(), { header: { alg: "HS256", crit: ["exp"] } });
		expect(await check(critical)).toEqual({ ok: false, reason: "algorithm" });
	});

	it("refuses an expired token", async () => {
		const token = await sign(good({ iat: now - 200, exp: now - 1 }));
		expect(await check(token)).toEqual({ ok: false, reason: "expired" });
		expect(await check(await sign(good({ iat: now - 200, exp: now })))).toEqual({
			ok: false,
			reason: "expired",
		});
	});

	it("refuses a token meant to live more than 5 minutes", async () => {
		const token = await sign(good({ iat: now, exp: now + JWT_MAX_LIFETIME + 1 }));
		expect(await check(token)).toEqual({ ok: false, reason: "lifetime" });
		const exactly = await sign(good({ iat: now, exp: now + JWT_MAX_LIFETIME }));
		expect((await check(exactly)).ok).toBe(true);
	});

	it("refuses a token issued more than 60 seconds in the future", async () => {
		const token = await sign(good({ iat: now + 61, exp: now + 200 }));
		expect(await check(token)).toEqual({ ok: false, reason: "not-yet-valid" });
		const skewed = await sign(good({ iat: now + 60, exp: now + 200 }));
		expect((await check(skewed)).ok).toBe(true);
		const early = await sign(good({ nbf: now + 120 }));
		expect(await check(early)).toEqual({ ok: false, reason: "not-yet-valid" });
	});

	it("works once: the same jti again is refused, kept until the token expires", async () => {
		const { store, items } = memoryStore();
		const token = await sign(good({ exp: now + 240 }));
		expect((await check(token, store)).ok).toBe(true);
		expect(await check(token, store)).toEqual({ ok: false, reason: "replayed" });
		// A different token with the same jti is the same hand-off.
		const claims = JSON.parse(
			new TextDecoder().decode(
				Uint8Array.from(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) =>
					c.charCodeAt(0),
				),
			),
		);
		expect(await check(await sign({ ...claims, name: "Other" }), store)).toEqual({
			ok: false,
			reason: "replayed",
		});
		// Only a hash of the jti is kept, for as long as the token could be used.
		const [[key, entry]] = [...items];
		expect(key).toMatch(/^sso-jti:[0-9a-f]{64}$/);
		expect(key).not.toContain(claims.jti);
		expect(entry.ttl).toBe(240);
	});

	it("does not spend a token that is refused for another reason", async () => {
		const { store, items } = memoryStore();
		await check(await sign(good({ exp: now - 1, iat: now - 10 })), store);
		await check(await sign(good(), { secret: "x".repeat(40) }), store);
		expect(items.size).toBe(0);
	});

	it("refuses missing or malformed claims and tokens", async () => {
		for (const claims of [
			good({ sub: undefined }),
			good({ sub: "" }),
			good({ sub: 42 }),
			good({ email: "not-an-email" }),
			good({ email: undefined }),
			good({ jti: undefined }),
			good({ iat: "now" }),
			good({ exp: undefined }),
			good({ name: 7 }),
		]) {
			expect(await check(await sign(claims)), JSON.stringify(claims)).toEqual({
				ok: false,
				reason: "claims",
			});
		}
		for (const token of ["", "a.b", "a.b.c.d", "!!.??.**", `${"x".repeat(17000)}.a.b`]) {
			expect(await check(token)).toEqual({ ok: false, reason: "malformed" });
		}
	});
});

describe("where the hand-off goes", () => {
	const origin = "https://academy.example.com";

	it("follows next to a path or an address on this site, and nowhere else", () => {
		expect(safeReturn("/courses/intro?x=1", origin)).toBe("/courses/intro?x=1");
		expect(safeReturn(`${origin}/courses/intro`, origin)).toBe("/courses/intro");
		expect(safeReturn(origin, origin)).toBe("/");
		expect(safeReturn("https://evil.example/courses", origin)).toBe("/");
		expect(safeReturn(`${origin}.evil.example/x`, origin)).toBe("/");
		expect(safeReturn("//evil.example", origin)).toBe("/");
		expect(safeReturn(`${origin}//evil.example`, origin)).toBe("/");
		expect(safeReturn(null, origin)).toBe("/");
	});

	it("sends someone who is not signed in to SSO_LOGIN_URL with return_to", () => {
		expect(loginRedirect(null, origin, "/courses")).toBeNull();
		const url = new URL(
			loginRedirect("https://app.example.com/login?from=academy", origin, "/courses?x=1") ?? "",
		);
		expect(url.origin + url.pathname).toBe("https://app.example.com/login");
		expect(url.searchParams.get("from")).toBe("academy");
		expect(url.searchParams.get("return_to")).toBe(`${origin}/courses?x=1`);
	});
});
