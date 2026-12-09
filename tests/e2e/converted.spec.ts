import { expect, test } from "@playwright/test";

/**
 * An academy Monopane ran from a template, turned into code of its own: the
 * template's settings written into `academy.json`, and the academy built
 * with it and run with no MONOPANE_TEMPLATE. It must show what the
 * template's settings say, read from the file rather than from Monopane.
 *
 * It needs, or it is skipped (CONVERTED_TEST=required fails instead):
 *
 * - CONVERTED_SITE_URL: this build, with academy.json written from the
 *   project's template settings, run as its own code;
 * - MONOPANE_API_URL, MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY: the
 *   project made from the template, and a key that may read its settings.
 */

const SITE = process.env.CONVERTED_SITE_URL ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/+$/, "");
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.CONVERTED_TEST === "required";

const missing = [
	["CONVERTED_SITE_URL", SITE],
	["MONOPANE_PROJECT_ID", PROJECT_ID],
	["MONOPANE_SETUP_API_KEY", API_KEY],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

interface Saved {
	words: {
		name: string | null;
		heading: string | null;
		text: string | null;
		termsUrl: string | null;
	};
	header: { style: string };
	navigation: { links: { label: string; url: string }[] };
	features: Record<string, boolean>;
}

test.describe("an academy turned from a template into its own code", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);

	test("serves the template's settings from its own file", async ({ browser }) => {
		if (missing.length > 0)
			throw new Error(`CONVERTED_TEST=required, but ${missing.join(", ")} not set`);
		const res = await fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings`, {
			headers: { Authorization: `Bearer ${API_KEY}` },
		});
		expect(res.status, await res.clone().text()).toBe(200);
		const saved = (await res.json()) as Saved;
		// The job sets these first, so that each one differs from the starter's own defaults.
		expect(saved.words.heading).toBeTruthy();
		expect(saved.features.paths).toBe(false);
		expect(saved.features.userConnector).toBe(false);
		expect(saved.header.style).toBe("floating");
		expect(saved.navigation.links.length).toBeGreaterThan(0);

		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(saved.words.heading ?? "");
		if (saved.words.name) {
			await expect(page.getByRole("banner").getByText(saved.words.name).first()).toBeVisible();
		}
		if (saved.words.text) await expect(page.getByText(saved.words.text).first()).toBeVisible();
		// The same header (#640): floating, with the company's links.
		await expect(page.getByRole("banner")).toHaveAttribute("data-header-style", "floating");
		for (const link of saved.navigation.links) {
			await expect(
				page.getByRole("navigation", { name: "Company" }).getByRole("link", { name: link.label }),
			).toHaveAttribute("href", link.url);
		}
		if (saved.words.termsUrl) {
			await expect(page.getByRole("contentinfo").locator("[data-terms-link]")).toHaveAttribute(
				"href",
				saved.words.termsUrl,
			);
		}
		// Off in the template, off here: no learning paths, no key for users' own agents.
		await expect(page.locator("[data-paths-list]")).toHaveCount(0);
		const fetchOnly = { maxRedirects: 0 };
		expect((await page.request.get("/paths/academy-basics", fetchOnly)).status()).toBe(404);
		expect((await page.request.get("/my-learning/agent", fetchOnly)).status()).toBe(404);
		expect((await page.request.get("/catalog.json")).status()).toBe(
			saved.features.catalog ? 200 : 404,
		);
	});
});
