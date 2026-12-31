import { client } from "@monopane/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type Config, SetupError } from "../../src/lib/config";
import { REQUIRED_SCOPES, checkApiKey, configure } from "../../src/lib/monopane";

/**
 * The start-up check: the site asks Monopane what its key may do and
 * refuses to run, naming what is missing, if that is not enough.
 */

let n = 0;
/** A fresh config each time, so the remembered result of an earlier check is dropped. */
function config(): Config {
	n++;
	return {
		apiKey: `mpk_live_test_${n}`,
		projectId: "prj_test",
		sessionSecret: "s".repeat(32),
		environment: "production",
		apiUrl: "https://api.example.test",
		authMode: "demo",
		siteName: "Academy",
		tagline: "",
		emailVia: "resend",
		resendApiKey: null,
		emailFrom: null,
		ssoJwtSecret: null,
		ssoLoginUrl: null,
		oidcIssuer: null,
		oidcClientId: null,
		oidcClientSecret: null,
		oidcScopes: "openid email profile",
		ssoMetadataClaims: [],
		tokenSignIn: false,
		template: null,
		templateVersion: null,
		preview: false,
		ownLook: false,
		productionDeploymentHost: null,
		previewUrl: null,
	};
}

const requests: Request[] = [];

function answerWith(status: number, body: unknown): void {
	client.setConfig({
		fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
			requests.push(new Request(input, init));
			return new Response(JSON.stringify(body), {
				status,
				headers: { "Content-Type": "application/json" },
			});
		},
	});
}

async function problemsFrom(check: Promise<void>): Promise<string[]> {
	try {
		await check;
	} catch (error) {
		if (error instanceof SetupError) return error.problems;
		throw error;
	}
	return [];
}

const key = (scopes: string[]) => ({
	id: "key_1",
	projectId: "prj_test",
	name: "academy",
	mode: "live",
	prefix: "mpk_live_test",
	scopes,
	createdAt: "2026-01-01T00:00:00.000Z",
	revokedAt: null,
});

afterEach(() => {
	requests.length = 0;
});

describe("checkApiKey", () => {
	it("passes with exactly the scopes the README lists", async () => {
		const c = config();
		configure(c);
		answerWith(200, key([...REQUIRED_SCOPES]));

		expect(await problemsFrom(checkApiKey())).toEqual([]);
		// It asked about its own key, with the key and the environment.
		expect(requests).toHaveLength(1);
		expect(new URL(requests[0]?.url ?? "").pathname).toBe("/projects/prj_test/api-keys/current");
		expect(requests[0]?.headers.get("Authorization")).toBe(`Bearer ${c.apiKey}`);
		expect(requests[0]?.headers.get("X-Environment")).toBe("production");
	});

	it("passes with an unrestricted key", async () => {
		configure(config());
		answerWith(200, key(["*"]));
		expect(await problemsFrom(checkApiKey())).toEqual([]);
	});

	it("names each missing scope", async () => {
		configure(config());
		answerWith(200, key(["offers:read"]));
		expect(await problemsFrom(checkApiKey())).toEqual([
			"MONOPANE_API_KEY is missing the scope content:read.",
			"MONOPANE_API_KEY is missing the scope sign_ins:write.",
		]);
	});

	it("asks for a new key in place of one made for an older version of the site", async () => {
		configure(config());
		answerWith(200, key(["content:read", "users:read", "users:write", "enrollments:write"]));
		expect(await problemsFrom(checkApiKey())).toEqual([
			"MONOPANE_API_KEY is missing the scope sign_ins:write.",
		]);
	});

	it("says so when the key is rejected or belongs to another project", async () => {
		configure(config());
		answerWith(401, { error: { code: "UNAUTHORIZED", message: "no" } });
		expect(await problemsFrom(checkApiKey())).toEqual([
			"Monopane rejected MONOPANE_API_KEY (401).",
		]);

		configure(config());
		answerWith(403, { error: { code: "FORBIDDEN", message: "no" } });
		expect((await problemsFrom(checkApiKey()))[0]).toContain(
			"does not belong to MONOPANE_PROJECT_ID",
		);
	});

	it("says so when Monopane cannot be reached", async () => {
		configure(config());
		client.setConfig({
			fetch: async () => {
				throw new TypeError("fetch failed");
			},
		});
		expect(await problemsFrom(checkApiKey())).toEqual([
			"The Monopane API at https://api.example.test could not be reached.",
		]);
	});

	it("asks once, then remembers a good answer; a bad one is asked again", async () => {
		configure(config());
		answerWith(200, key(["content:read"]));
		await problemsFrom(checkApiKey());
		await problemsFrom(checkApiKey());
		expect(requests).toHaveLength(2);

		requests.length = 0;
		answerWith(200, key(["*"]));
		await checkApiKey();
		await checkApiKey();
		await checkApiKey();
		expect(requests).toHaveLength(1);
	});

	it("is never handed to another request while under way", async () => {
		// The first request's check never finishes, as one cut short with its
		// request (the visitor clicked on): the next request checks for itself.
		configure(config());
		let calls = 0;
		client.setConfig({
			fetch: async () => {
				calls++;
				if (calls === 1) return new Promise<Response>(() => {});
				return new Response(JSON.stringify(key(["*"])), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		void checkApiKey();
		await vi.waitFor(() => expect(calls).toBe(1));
		await checkApiKey();
		expect(calls).toBe(2);
	});
});
