import type { AstroCookies } from "astro";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The user's language is kept in Monopane: here no network, only what was asked.
const monopane = vi.hoisted(() => ({
	createSession: vi.fn(),
	managesSomeone: vi.fn(async () => false),
	setUserLanguage: vi.fn(async () => {}),
}));
vi.mock("../../src/lib/monopane", () => monopane);

import type { AuthAdapter } from "../../src/lib/auth/types";
import type { Config } from "../../src/lib/config";
import { keepUserLanguage, signIn } from "../../src/lib/sign-in";

const config = { sessionSecret: "s".repeat(32) } as Config;
const adapter = { mode: "demo", forProduction: false } as AuthAdapter;
const identity = { id: "demo:ada@example.com", name: "Ada", email: "ada@example.com" };
const url = new URL("https://academy.example.com/sign-in");
const cookies = {
	set: () => {},
	get: () => undefined,
	delete: () => {},
} as unknown as AstroCookies;

const signedIn = (language: string | null) => ({ user: { id: "usr_1", language }, token: "t" });

beforeEach(() => vi.clearAllMocks());

describe("the language a user reads, kept in Monopane for its emails to them", () => {
	it("is the page's when they sign in with none, and left as it is when they have one", async () => {
		monopane.createSession.mockResolvedValueOnce(signedIn(null));
		await signIn(identity, adapter, config, cookies, url, "fr");
		expect(monopane.setUserLanguage).toHaveBeenCalledWith("usr_1", "fr");

		monopane.setUserLanguage.mockClear();
		monopane.createSession.mockResolvedValueOnce(signedIn("de"));
		await signIn(identity, adapter, config, cookies, url, "fr");
		expect(monopane.setUserLanguage).not.toHaveBeenCalled();
	});

	it("signs them in all the same when it cannot be kept", async () => {
		monopane.createSession.mockResolvedValueOnce(signedIn(null));
		monopane.setUserLanguage.mockRejectedValueOnce(new Error("down"));
		expect((await signIn(identity, adapter, config, cookies, url, "fr")).userId).toBe("usr_1");
		await keepUserLanguage("usr_1", "es");
		expect(monopane.setUserLanguage).toHaveBeenLastCalledWith("usr_1", "es");
	});
});
