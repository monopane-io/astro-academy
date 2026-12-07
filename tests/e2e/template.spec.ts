import { expect, test } from "@playwright/test";

/**
 * The academy run by Monopane from a template (src/lib/settings.ts): its
 * settings, changed through Monopane's API, show on the next pages with no
 * build; a draft shows only on the preview copy; and what is turned off is
 * gone.
 *
 * It needs, or it is skipped (TEMPLATE_TEST=required fails instead):
 *
 * - TEMPLATE_SITE_URL: this build run with MONOPANE_TEMPLATE=academy;
 * - TEMPLATE_PREVIEW_URL: the same with MONOPANE_DEPLOYMENT_TARGET=preview too;
 * - MONOPANE_API_URL, MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY: a
 *   project made from the template, and a key that may change its settings.
 *
 * It puts the project's settings back as it found them.
 */

const SITE = process.env.TEMPLATE_SITE_URL ?? "";
const PREVIEW = process.env.TEMPLATE_PREVIEW_URL ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/+$/, "");
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.TEMPLATE_TEST === "required";

const missing = [
	["TEMPLATE_SITE_URL", SITE],
	["TEMPLATE_PREVIEW_URL", PREVIEW],
	["MONOPANE_PROJECT_ID", PROJECT_ID],
	["MONOPANE_SETUP_API_KEY", API_KEY],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

type Settings = Record<string, Record<string, unknown>>;

async function settings(method = "GET", body?: unknown, query = ""): Promise<Response> {
	return fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings${query}`, {
		method,
		headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

/** The parts of an answer that PUT takes back. */
function document(answer: Settings): Settings {
	return {
		look: answer.look,
		words: answer.words,
		features: answer.features,
		signIn: answer.signIn,
	};
}

let original: Settings;

test.describe("an academy run from a template", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);

	test.beforeAll(async () => {
		if (missing.length > 0)
			throw new Error(`TEMPLATE_TEST=required, but ${missing.join(", ")} not set`);
		const answer = await settings();
		expect(answer.status, await answer.clone().text()).toBe(200);
		original = document((await answer.json()) as Settings);
	});

	test.afterAll(async () => {
		if (!original) return;
		await fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings/draft`, {
			method: "DELETE",
			headers: { Authorization: `Bearer ${API_KEY}` },
		});
		await settings("PUT", original);
	});

	test("shows its settings at once, and a draft only on its preview address", async ({
		browser,
	}) => {
		const saved = await settings("PUT", {
			...original,
			words: {
				...original.words,
				name: "Template Academy",
				heading: "Learn with the template",
				text: "Courses for our customers.",
				termsUrl: "https://example.com/terms",
			},
			features: { ...original.features, catalog: true, paths: false },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);

		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		// Kept a few seconds by the academy: the next pages show it.
		await expect(async () => {
			await page.goto("/");
			await expect(page.getByRole("heading", { level: 1 })).toHaveText("Learn with the template");
		}).toPass({ timeout: 30_000 });
		// The name is in the header twice: beside the logo, and in the phone's menu.
		await expect(page.getByRole("banner").getByText("Template Academy").first()).toBeVisible();
		// Under the heading, and again in the footer.
		await expect(page.getByText("Courses for our customers.").first()).toBeVisible();
		await expect(page.getByRole("contentinfo").locator("[data-terms-link]")).toHaveAttribute(
			"href",
			"https://example.com/terms",
		);
		await expect(page.locator("[data-paths-list]")).toHaveCount(0);

		// A draft: the preview copy shows it, the academy's own address does not.
		const draft = await settings(
			"PUT",
			{ ...document((await saved.json()) as Settings), words: { heading: "A draft heading" } },
			"?preview=true",
		);
		expect(draft.status, await draft.clone().text()).toBe(200);
		const preview = await (await browser.newContext({ baseURL: PREVIEW })).newPage();
		await expect(async () => {
			await preview.goto("/");
			await expect(preview.getByRole("heading", { level: 1 })).toHaveText("A draft heading");
		}).toPass({ timeout: 30_000 });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Learn with the template");
	});

	test("turns the catalogue off, for people and for agents", async ({ browser }) => {
		const saved = await settings("PUT", {
			...original,
			features: { ...original.features, catalog: false },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		await expect(async () => {
			await page.goto("/");
			await expect(page.locator("[data-no-catalog]")).toBeVisible();
		}).toPass({ timeout: 30_000 });
		await expect(page.getByRole("heading", { name: "Courses", exact: true })).toHaveCount(0);
		// No search either (#604), for people or for agents.
		await expect(page.getByRole("search")).toHaveCount(0);
		expect((await page.request.get("/catalog.json")).status()).toBe(404);
		expect((await page.request.get("/search.json?q=tour")).status()).toBe(404);
	});

	test("refuses a bad setting, naming the field", async () => {
		const refused = await settings("PUT", { look: { color: "blue" } });
		expect(refused.status).toBe(422);
		const body = (await refused.json()) as { error: { details: { fields: { field: string }[] } } };
		expect(body.error.details.fields.map((f) => f.field)).toEqual(["look.color"]);
	});
});
