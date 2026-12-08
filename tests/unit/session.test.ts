import { describe, expect, it } from "vitest";
import { openSession, readSession, safeNext, sealSession } from "../../src/lib/session";

const secret = "a".repeat(32);
const user = {
	id: "demo:ada@example.com",
	name: "Ada",
	email: "ada@example.com",
	userId: "usr_1",
	manager: true,
};

describe("the session cookie", () => {
	it("round-trips a user", async () => {
		expect(await openSession(await sealSession(user, secret), secret)).toEqual(user);
	});

	it("opens a cookie set before userId had that name", async () => {
		const { userId, ...rest } = user;
		const old = await sealSession({ ...rest, learnerId: userId } as unknown as typeof user, secret);
		expect(await openSession(old, secret)).toEqual(user);
	});

	it("says when it was last checked with Monopane, and when it ends (#463)", async () => {
		const now = Date.UTC(2026, 11, 4, 12);
		const session = await readSession(await sealSession(user, secret, now, 3600), secret, now);
		expect(session).toEqual({ user, exp: now / 1000 + 3600, checked: now / 1000 });
	});

	it("reads a cookie made before the checks as never checked", async () => {
		const payload = btoa(JSON.stringify({ user, exp: 9999999999 }))
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
		const key = await crypto.subtle.importKey(
			"raw",
			new TextEncoder().encode(secret),
			{ name: "HMAC", hash: "SHA-256" },
			false,
			["sign"],
		);
		const signature = new Uint8Array(
			await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload)),
		);
		const encoded = btoa(String.fromCharCode(...signature))
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
		expect((await readSession(`${payload}.${encoded}`, secret))?.checked).toBe(0);
	});

	it("is rejected when signed with another secret", async () => {
		expect(await openSession(await sealSession(user, secret), "b".repeat(32))).toBeNull();
	});

	it("is rejected when its contents are changed", async () => {
		const [payload, signature] = (await sealSession(user, secret)).split(".");
		const forged = btoa(
			JSON.stringify({ user: { ...user, userId: "usr_someone_else" }, exp: 9999999999 }),
		).replace(/=+$/, "");
		expect(await openSession(`${forged}.${signature}`, secret)).toBeNull();
		expect(await openSession(`${payload}.${signature}x`, secret)).toBeNull();
	});

	it("expires", async () => {
		const now = Date.UTC(2026, 0, 1);
		const value = await sealSession(user, secret, now, 60);
		expect(await openSession(value, secret, now + 59_000)).toEqual(user);
		expect(await openSession(value, secret, now + 61_000)).toBeNull();
	});

	it("treats missing and malformed values as signed out", async () => {
		for (const value of [undefined, "", "abc", "a.b.c", "!!.??"]) {
			expect(await openSession(value, secret)).toBeNull();
		}
	});
});

describe("safeNext", () => {
	it("keeps paths on this site", () => {
		expect(safeNext("/courses/intro")).toBe("/courses/intro");
		expect(safeNext("/courses/intro?x=1#a")).toBe("/courses/intro?x=1#a");
	});

	it("never sends anyone to another site", () => {
		for (const next of [
			null,
			"",
			"https://evil.example",
			"//evil.example",
			"/\\evil.example",
			"javascript:alert(1)",
			// Browsers drop tabs and newlines from an address: these are //evil.example.
			"/\t/evil.example",
			"/\n/evil.example",
			"/\r\n/evil.example",
			"\t//evil.example",
		]) {
			expect(safeNext(next)).toBe("/");
		}
	});
});
