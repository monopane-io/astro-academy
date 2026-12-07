import { defineConfig } from "@playwright/test";

/**
 * End-to-end tests drive a running site the way a user would. They need
 * the site at SITE_URL (default http://127.0.0.1:4321), in demo mode,
 * pointed at a Monopane project that has been seeded with `npm run seed`.
 */
export default defineConfig({
	testDir: "tests/e2e",
	fullyParallel: false,
	workers: 1,
	retries: 0,
	// On CI the site and the API share a runner with other jobs, and the API
	// can stall for several seconds at a time (up to 9 s seen, #443). The
	// defaults (5 s per assertion, 30 s per test) then fail a sound change, so
	// CI waits longer: three starter jobs at once make the user flow take
	// past 90 s (2026-12-07, until #635). A test that needs more still sets
	// its own.
	...(process.env.CI ? { timeout: 180_000, expect: { timeout: 20_000 } } : {}),
	reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
	use: {
		baseURL: process.env.SITE_URL ?? "http://127.0.0.1:4321",
		trace: "retain-on-failure",
	},
});
