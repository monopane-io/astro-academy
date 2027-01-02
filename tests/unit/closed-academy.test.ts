import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/monopane", () => ({}));

import { closedReply, staysOpen } from "../../src/lib/sign-in";

/**
 * A closed academy (`signIn.access` other than `open`, src/middleware.ts):
 * a visitor not signed in is sent to sign in from every address but the few
 * that must stay open, with nothing of the academy in the reply.
 */
describe("a closed academy", () => {
	it("keeps open only signing in and out, the admin area, certificates and review links", () => {
		for (const path of [
			"/sign-in",
			"/sign-out",
			"/signed-out",
			"/auth/verify",
			"/auth/sso/callback",
			"/auth/forget-pages",
			"/admin",
			"/admin/settings",
			"/credentials/ABC-123",
			"/credentials/ABC-123/open-badge.jwt",
			"/certifications/awards/ABC-123",
			"/certifications/awards/ABC-123/open-badge.jwt",
			"/review/rvw_token",
		]) {
			expect(staysOpen(path), path).toBe(true);
		}
		for (const path of [
			"/",
			"/courses/safety",
			"/paths/onboarding",
			"/my-learning",
			"/llms.txt",
			"/catalog.json",
			"/search.json",
			"/redeem",
			"/no-such-page",
			"/administrator",
			"/sign-in-elsewhere",
			"/credentials",
			"/certifications/crt_1",
		]) {
			expect(staysOpen(path), path).toBe(false);
		}
	});

	it("sends the visitor to sign in, then back where they were going, unkept and unlisted", async () => {
		const reply = closedReply(new URL("https://academy.example.com/courses/safety?from=mail"));
		expect(reply.status).toBe(303);
		expect(reply.headers.get("Location")).toBe("/sign-in?next=%2Fcourses%2Fsafety%3Ffrom%3Dmail");
		expect(reply.headers.get("Cache-Control")).toBe("private, no-store");
		expect(reply.headers.get("X-Robots-Tag")).toBe("noindex");
		expect(await reply.text()).toBe("");
	});
});
