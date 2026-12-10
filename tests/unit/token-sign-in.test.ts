import { describe, expect, it } from "vitest";
import { base64UrlEncode } from "../../src/lib/auth/jose";
import { type TokenUser, verifyUserToken } from "../../src/lib/auth/token";
import type { TokenStore } from "../../src/lib/auth/types";

const NOW = Date.UTC(2026, 0, 1, 12, 0, 0);
const now = Math.floor(NOW / 1000);
const encode = (value: unknown) => base64UrlEncode(new TextEncoder().encode(JSON.stringify(value)));
/** A user token's shape; the site never checks its signature, Monopane does. */
const token = (claims: Record<string, unknown>) =>
	`${encode({ alg: "HS256", kid: "tk_1" })}.${encode(claims)}.c2lnbmF0dXJl`;

function memoryStore(): TokenStore {
	const items = new Map<string, string>();
	return {
		async get(key) {
			return items.get(key) ?? null;
		},
		async put(key, value) {
			items.set(key, value);
		},
		async delete(key) {
			items.delete(key);
		},
	};
}

const ada: TokenUser = { externalId: "ext-ada", email: "Ada@Example.dev", displayName: "Ada" };

function check(value: string, user: TokenUser | null = ada, store = memoryStore()) {
	const asked: string[] = [];
	const result = verifyUserToken(value, {
		store,
		readUser: async (userId) => {
			asked.push(userId);
			return user;
		},
		now: () => NOW,
	});
	return { result, asked };
}

describe("user token sign-in", () => {
	it("signs in the user Monopane answers for, by their own externalId", async () => {
		const { result, asked } = check(token({ sub: "usr_1", tid: "prj_1", iat: now - 10 }));
		expect(await result).toEqual({
			ok: true,
			identity: { id: "ext-ada", email: "ada@example.dev", name: "Ada" },
		});
		expect(asked).toEqual(["usr_1"]);
	});

	it("takes a token once", async () => {
		const store = memoryStore();
		const value = token({ sub: "usr_1", iat: now });
		expect((await check(value, ada, store).result).ok).toBe(true);
		expect(await check(value, ada, store).result).toEqual({ ok: false, reason: "replayed" });
	});

	it("refuses a user connector agent's token, before asking Monopane", async () => {
		const { result, asked } = check(token({ sub: "usr_1", iat: now, gid: "cgr_1" }));
		expect(await result).toEqual({ ok: false, reason: "agent" });
		expect(asked).toEqual([]);
	});

	it("takes a token once whatever its signature's spelling", async () => {
		const store = memoryStore();
		const value = token({ sub: "usr_1", iat: now });
		expect((await check(value, ada, store).result).ok).toBe(true);
		expect(await check(`${value.slice(0, -1)}m`, ada, store).result).toEqual({
			ok: false,
			reason: "replayed",
		});
	});

	it("refuses a token older than five minutes, or from the future", async () => {
		for (const iat of [now - 301, now + 120]) {
			const { result, asked } = check(token({ sub: "usr_1", iat }));
			expect(await result).toEqual({ ok: false, reason: "too-old" });
			expect(asked).toEqual([]);
		}
	});

	it("refuses what is not a user token", async () => {
		for (const value of ["", "mpk_live_abc", token({ iat: now }), token({ sub: "usr_1" })]) {
			expect(await check(value).result).toEqual({ ok: false, reason: "malformed" });
		}
	});

	it("refuses a token Monopane refuses, or a user without an identity", async () => {
		const value = () => token({ sub: "usr_1", iat: now, n: Math.random() });
		expect(await check(value(), null).result).toEqual({ ok: false, reason: "refused" });
		expect(await check(value(), { ...ada, externalId: null }).result).toEqual({
			ok: false,
			reason: "no-identity",
		});
		expect(await check(value(), { ...ada, email: null }).result).toEqual({
			ok: false,
			reason: "no-identity",
		});
	});
});
