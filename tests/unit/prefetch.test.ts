import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/lib/monopane", () => ({ findOrCreateUser: vi.fn(), managesSomeone: vi.fn() }));

import { isPrefetch, noSignInForPrefetch } from "../../src/lib/sign-in";

/**
 * The site prefetches links on hover. A prefetch of a page that starts a
 * sign-in must not start one: its state cookie would race the click's.
 */
describe("isPrefetch", () => {
	const request = (headers: Record<string, string>) =>
		new Request("https://academy.test/sign-in", { headers });

	it("is true for Chromium's and older browsers' prefetch marks", () => {
		expect(isPrefetch(request({ "Sec-Purpose": "prefetch" }))).toBe(true);
		expect(isPrefetch(request({ "Sec-Purpose": "prefetch;prerender" }))).toBe(true);
		expect(isPrefetch(request({ Purpose: "prefetch" }))).toBe(true);
	});

	it("is false for a navigation", () => {
		expect(isPrefetch(request({}))).toBe(false);
		expect(isPrefetch(request({ "Sec-Fetch-Mode": "navigate" }))).toBe(false);
	});

	it("is answered with nothing kept and no cookie", () => {
		const response = noSignInForPrefetch();
		expect(response.status).toBe(204);
		expect(response.headers.get("Cache-Control")).toBe("no-store");
		expect(response.headers.get("Set-Cookie")).toBeNull();
	});
});
