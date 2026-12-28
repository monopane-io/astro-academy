import { client } from "@monopane/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import type { Config } from "../../src/lib/config";
import { configure, enrol } from "../../src/lib/monopane";

/**
 * Someone dropped from a course (by an admin, or a refund) is offered Enrol
 * again. Monopane keeps their dropped enrollment, so creating one is 409:
 * the dropped one is brought back instead.
 */

const config: Config = {
	apiKey: "mpk_live_enrol",
	projectId: "prj_1",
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

const dropped = { id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "dropped" };
let refusal = "CONFLICT";
let calls: string[] = [];

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

beforeEach(() => {
	refusal = "CONFLICT";
	calls = [];
	configure(config);
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const request = input as Request;
			const { pathname } = new URL(request.url);
			calls.push(`${request.method} ${pathname}`);
			if (request.method === "GET") {
				return json({ data: [dropped], nextCursor: null, hasMore: false });
			}
			if (request.method === "POST") {
				return json({ error: { code: refusal, message: "No." } }, 409);
			}
			const body = await request.json();
			return json({ ...dropped, ...body });
		},
	});
});

describe("enrolling again after being dropped", () => {
	it("brings the dropped enrollment back", async () => {
		const enrollment = await enrol("usr_1", "crs_1", null);
		expect(enrollment).toMatchObject({ id: "enr_1", status: "active" });
		expect(calls).toContain("PATCH /projects/prj_1/enrollments/enr_1");
	});

	it("is refused, and nothing brought back, when a learning path's order holds the course", async () => {
		refusal = "PATH_ORDER";
		await expect(enrol("usr_1", "crs_1", null)).rejects.toThrow("Could not enroll (409).");
		expect(calls.some((call) => call.startsWith("PATCH"))).toBe(false);
	});
});
