import { describe, expect, it } from "vitest";
import { pkceChallenge } from "../../src/lib/auth/jose";
import {
	SSO_CALLBACK_PATH,
	type SsoStartInput,
	beginSingleSignOn,
	connectionIdOf,
	readSsoPending,
} from "../../src/lib/auth/single-sign-on";

const SITE = "https://academy.example.com";

describe("single sign-on through a client company's identity provider", () => {
	it("asks Monopane with this site's callback, a state and the verifier's challenge", async () => {
		let asked: SsoStartInput | null = null;
		const begun = await beginSingleSignOn(
			{ email: "ada@acme.com" },
			SITE,
			"/my-learning",
			async (input) => {
				asked = input;
				return "https://prj-x--content.example.dev/sso/ssc_1/login?request=r";
			},
		);
		expect(begun?.location).toBe("https://prj-x--content.example.dev/sso/ssc_1/login?request=r");
		expect(asked).toMatchObject({
			email: "ada@acme.com",
			redirectUri: `${SITE}${SSO_CALLBACK_PATH}`,
			state: begun?.pending.state,
		});
		// The challenge is the verifier's, which only this site keeps.
		expect((asked as unknown as SsoStartInput).codeChallenge).toBe(
			await pkceChallenge(begun?.pending.verifier ?? ""),
		);
		expect(begun?.pending.verifier).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(begun?.pending.next).toBe("/my-learning");
	});

	it("leaves the site's own sign-in to it when no connection serves the address", async () => {
		expect(
			await beginSingleSignOn({ email: "someone@example.net" }, SITE, "/", async () => null),
		).toBeNull();
	});

	it("makes a new state and verifier each time", async () => {
		const start = async () => "https://example.dev/login";
		const one = await beginSingleSignOn({ email: "a@acme.com" }, SITE, "/", start);
		const two = await beginSingleSignOn({ email: "a@acme.com" }, SITE, "/", start);
		expect(one?.pending.state).not.toBe(two?.pending.state);
		expect(one?.pending.verifier).not.toBe(two?.pending.verifier);
	});

	it("reads back only a whole kept sign-in", () => {
		expect(readSsoPending({ state: "s", verifier: "v", next: "/" })).toEqual({
			state: "s",
			verifier: "v",
			next: "/",
		});
		expect(readSsoPending({ state: "s", next: "/" })).toBeNull();
		expect(readSsoPending(null)).toBeNull();
		expect(readSsoPending("s")).toBeNull();
	});

	it("takes only a connection's ID from a link", () => {
		expect(connectionIdOf("ssc_abc123def456")).toBe("ssc_abc123def456");
		expect(connectionIdOf("https://evil.example")).toBeNull();
		expect(connectionIdOf("ssc_")).toBeNull();
		expect(connectionIdOf(null)).toBeNull();
	});
});
