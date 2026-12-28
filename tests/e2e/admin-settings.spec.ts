import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * The admin area's Settings, on the academy as Monopane runs it from a
 * template (src/lib/admin/settings.ts): an owner previews a change on the
 * preview address, discards it, saves another that the academy shows at
 * once, and has a bad value refused next to its field; all of it without
 * JavaScript. A member and a viewer see the settings and cannot change them.
 *
 * It needs, or it is skipped (TEMPLATE_TEST=required fails instead):
 *
 * - TEMPLATE_SITE_URL: this build run with MONOPANE_TEMPLATE=academy and
 *   PREVIEW_URL set to TEMPLATE_PREVIEW_URL, an address the project's
 *   sign-in allows;
 * - TEMPLATE_PREVIEW_URL: the same with MONOPANE_DEPLOYMENT_TARGET=preview;
 * - MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY, to put the settings back;
 * - MONOPANE_ADMIN_*, MONOPANE_MEMBER_* and MONOPANE_VIEWER_* (EMAIL and
 *   PASSWORD): an owner, a member and a viewer of the project.
 */

const SITE = process.env.TEMPLATE_SITE_URL ?? "";
const PREVIEW = process.env.TEMPLATE_PREVIEW_URL ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/+$/, "");
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.TEMPLATE_TEST === "required";
const PEOPLE = {
	owner: [process.env.MONOPANE_ADMIN_EMAIL ?? "", process.env.MONOPANE_ADMIN_PASSWORD ?? ""],
	member: [process.env.MONOPANE_MEMBER_EMAIL ?? "", process.env.MONOPANE_MEMBER_PASSWORD ?? ""],
	viewer: [process.env.MONOPANE_VIEWER_EMAIL ?? "", process.env.MONOPANE_VIEWER_PASSWORD ?? ""],
} as const;

const missing = [
	["TEMPLATE_SITE_URL", SITE],
	["TEMPLATE_PREVIEW_URL", PREVIEW],
	["MONOPANE_PROJECT_ID", PROJECT_ID],
	["MONOPANE_SETUP_API_KEY", API_KEY],
	["MONOPANE_ADMIN_EMAIL", PEOPLE.owner[0]],
	["MONOPANE_MEMBER_EMAIL", PEOPLE.member[0]],
	["MONOPANE_VIEWER_EMAIL", PEOPLE.viewer[0]],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

type Settings = Record<string, Record<string, unknown>>;

async function settings(method = "GET", body?: unknown): Promise<Settings> {
	const response = await fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings`, {
		method,
		headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	expect(response.status, await response.clone().text()).toBe(200);
	return (await response.json()) as Settings;
}

/** A browser of its own, without JavaScript unless asked, signed in to the admin area as one person. */
async function signedIn(
	browser: Browser,
	who: keyof typeof PEOPLE,
	javaScriptEnabled = false,
	baseURL = SITE,
): Promise<Page> {
	const context = await browser.newContext({ baseURL, javaScriptEnabled });
	const page = await context.newPage();
	const [email, password] = PEOPLE[who];
	await page.goto("/admin/settings");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(email);
	await page.getByLabel("Password").fill(password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin\/settings$/);
	return page;
}

/** The academy's home page heading, once the academy shows it (it keeps settings a few seconds). */
async function headingOn(page: Page, address: string, heading: string) {
	await expect(async () => {
		await page.goto(address);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
	}).toPass({ timeout: 30_000 });
}

let original: Settings;

test.describe("the admin area's settings", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);
	test.describe.configure({ mode: "serial" });

	test.beforeAll(async () => {
		if (missing.length > 0)
			throw new Error(`TEMPLATE_TEST=required, but ${missing.join(", ")} not set`);
		const answer = await settings();
		original = {
			look: answer.look,
			words: answer.words,
			features: answer.features,
			signIn: answer.signIn,
		} as Settings;
		// From a known start: the usual heading, and no draft.
		await settings("PUT", { ...original, words: { ...original.words, heading: "Before" } });
	});

	test.afterAll(async () => {
		if (original) await settings("PUT", original);
	});

	test("an owner previews a change, discards it, and saves another, without JavaScript", async ({
		browser,
	}) => {
		const page = await signedIn(browser, "owner");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Settings");
		await expect(page.locator("[data-settings-read-only]")).toHaveCount(0);
		const form = page.locator("[data-settings-form]");
		await expect(form.getByLabel("Home page heading")).toHaveValue("Before");

		// Preview: kept as a draft, and the preview opens in a tab of its own.
		// The academy in French alone (#605): the preview's pages are French.
		await form.getByLabel("Home page heading").fill("Only in the preview");
		await expect(form.getByRole("checkbox", { name: "English" })).toBeChecked();
		await form.getByLabel("The academy's language").selectOption("fr");
		await form.getByRole("checkbox", { name: "French" }).check();
		await form.getByRole("checkbox", { name: "English" }).uncheck();
		const opened = page.context().waitForEvent("page");
		await form.getByRole("button", { name: "Preview" }).click();
		const preview = await opened;
		await preview.waitForLoadState();
		expect(new URL(preview.url()).origin).toBe(new URL(PREVIEW).origin);
		await headingOn(preview, PREVIEW, "Only in the preview");
		await expect(preview.locator("html")).toHaveAttribute("lang", "fr");
		// The academy's own address still shows what is live, in English.
		await headingOn(page, `${SITE}/`, "Before");
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		expect((await settings()).hasDraft).toBe(true);

		// Back in Settings: the draft is said, and shown in the form.
		await page.goto("/admin/settings");
		await expect(page.locator("[data-settings-draft]")).toBeVisible();
		await expect(form.getByLabel("Home page heading")).toHaveValue("Only in the preview");
		await form.getByRole("button", { name: "Discard draft" }).click();
		await expect(page.locator("[data-admin-done]")).toContainText("Draft discarded");
		await expect(page.locator("[data-settings-draft]")).toHaveCount(0);
		await expect(form.getByLabel("Home page heading")).toHaveValue("Before");
		await expect(form.getByLabel("The academy's language")).toHaveValue("en");
		await headingOn(preview, PREVIEW, "Before");

		// A bad value is refused next to its field, and nothing is saved.
		// The colours are the academy's stylesheet's (#698): no field for them here.
		await expect(form.getByLabel("Main colour")).toHaveCount(0);
		await form.getByLabel("Logo").fill("http://acme.test/logo.svg");
		await form.getByLabel("Home page heading").fill("Not saved");
		await form.getByRole("button", { name: "Save" }).click();
		const logo = page.locator("[data-invalid]", { has: page.getByLabel("Logo") });
		await expect(logo.getByRole("alert")).toHaveText("The logo's address must be an https:// URL");
		await expect(form.getByLabel("Logo")).toHaveAttribute("aria-invalid", "true");
		await expect(form.getByLabel("Home page heading")).toHaveValue("Not saved");
		expect(((await settings()).words as { heading: string }).heading).toBe("Before");

		// Saved: live at once on the academy's own address.
		await form.getByLabel("Logo").fill("https://acme.test/logo.svg");
		await form.getByLabel("Home page heading").fill("Saved from the admin area");
		// The switch's box is hidden behind its drawing: its label is what is pressed.
		await form.getByText("Learning paths", { exact: true }).click();
		await expect(form.getByRole("switch", { name: /Learning paths/ })).not.toBeChecked();
		await form.getByRole("button", { name: "Save" }).click();
		await expect(page.locator("[data-admin-done]")).toContainText("Saved");
		const saved = await settings();
		expect(saved.look?.logoUrl).toBe("https://acme.test/logo.svg");
		expect(saved.look?.color).toBe(null);
		expect(saved.features?.paths).toBe(false);
		await headingOn(page, `${SITE}/`, "Saved from the admin area");
		await expect(page.locator("[data-paths-list]")).toHaveCount(0);

		// The domain: Monopane does not host this copy, and the page says so.
		await page.goto("/admin/settings/domain");
		await expect(page.locator("[data-domain-not-hosted]")).toBeVisible();
		await preview.context().close();
	});

	test("Import brand carries on when the person leaves, and shows what it found", async ({
		browser,
	}) => {
		// The API's stand-in browser (scripts/fake-browser.mjs) answers with
		// stripe.com's saved page after 12 seconds; without one, Monopane has
		// no browser and refuses the import.
		test.skip(
			process.env.BRAND_IMPORT_TEST !== "required",
			"Needs the API's stand-in browser: BRAND_IMPORT_TEST=required",
		);
		test.setTimeout(90_000);
		const page = await signedIn(browser, "owner", true);
		const address = page.getByLabel("Your company's website");
		await address.fill("stripe.com");
		await page.getByRole("button", { name: "Import brand" }).click();

		// It runs as a job: its steps, and the seconds since it started.
		const progress = page.locator("[data-import-progress]");
		await expect(progress).toBeVisible();
		await expect(progress.locator("[data-import-step]")).toHaveCount(4);
		await expect(progress.locator("[data-import-step]").first()).toHaveAttribute(
			"data-track",
			/started|done/,
		);
		await expect(page.locator("[data-import-time]")).toContainText(
			"carries on if you leave this page",
		);
		await expect(address).toHaveValue("stripe.com");
		await expect(address).toBeEditable();

		// The tab closed and another opened: still running, then what it found,
		// without the person reloading the page.
		const context = page.context();
		await page.close();
		const again = await context.newPage();
		await again.goto("/admin/settings");
		await expect(again.locator("[data-import-progress]")).toBeVisible();
		await expect(again.locator("[data-imported]")).toBeVisible({ timeout: 30_000 });
		await expect(again.locator("[data-import-progress]")).toHaveCount(0);
		await expect(again.getByRole("heading", { name: "Found on stripe.com" })).toBeVisible();
		await expect(again.locator("[data-import-said]")).toContainText("finished");
		// A template's academy: its agent commits to the source Monopane keeps (#704).
		const prompt = again.locator("[data-own-header]").getByLabel("Prompt for your coding agent");
		await expect(prompt).toHaveValue(
			/The academy's source: https?:\/\/\S+\/projects\/\S+\/source\/commits /,
		);
		await expect(prompt).toHaveValue(/commit the files you changed on top of the newest commit/);
		await context.close();
	});

	test("Import brand of a Nuxt site offers its own header to an academy run as its own code (#639)", async ({
		browser,
	}) => {
		test.skip(
			process.env.BRAND_IMPORT_TEST !== "required",
			"Needs the API's stand-in browser: BRAND_IMPORT_TEST=required",
		);
		test.setTimeout(90_000);
		// The starter's own build (not a template), on the same project.
		const page = await signedIn(
			browser,
			"owner",
			false,
			process.env.SITE_URL ?? "http://127.0.0.1:4321",
		);
		await page.getByLabel("Your company's website").fill("nuxt.com");
		await page.getByRole("button", { name: "Import brand" }).click();
		await expect(async () => {
			await page.goto("/admin/settings");
			await expect(page.getByRole("heading", { name: "Found on nuxt.com" })).toBeVisible({
				timeout: 1000,
			});
		}).toPass({ timeout: 70_000 });
		const prompt = page.locator("[data-own-header]").getByLabel("Prompt for your coding agent");
		await expect(prompt).toHaveValue(/Built with: Nuxt \(Vue\)\. Add Astro's Vue integration/);
		await expect(prompt).toHaveValue(/The website: https:\/\/nuxt\.com\//);
		await expect(prompt).toHaveValue(/academyNav\(Astro\)/);
		await page.context().close();
	});

	test("Import brand shows a logo on the coloured bar it sits on (#672)", async ({ browser }) => {
		test.skip(
			process.env.BRAND_IMPORT_TEST !== "required",
			"Needs the API's stand-in browser: BRAND_IMPORT_TEST=required",
		);
		// fedex.com's saved pages: its country chooser, then its home page,
		// whose white logo sits on a purple bar.
		test.setTimeout(90_000);
		const page = await signedIn(browser, "owner");
		await page.getByLabel("Your company's website").fill("fedex.com");
		await page.getByRole("button", { name: "Import brand" }).click();
		await expect(async () => {
			await page.goto("/admin/settings");
			await expect(page.getByRole("heading", { name: "Found on fedex.com" })).toBeVisible({
				timeout: 1000,
			});
		}).toPass({ timeout: 70_000 });
		const found = page.locator("[data-imported]");
		// The header's colour is the stylesheet's (#698), which this API has no
		// model to write: the logo is shown on that colour all the same.
		await expect(found.locator("[data-import-source]")).toContainText("could not be written");
		await expect(found).not.toContainText("Header colour");
		const logos = found.locator("img");
		await expect(logos).toHaveCount(1);
		await expect(logos.first()).toHaveCSS("background-color", "rgb(77, 20, 140)");
		// Shown as the site's own header shows it: a website may refuse an image
		// asked for with another site's address as the referrer.
		for (const logo of await logos.all()) {
			await expect(logo).toHaveAttribute("referrerpolicy", "no-referrer");
		}
		await page.context().close();
	});

	for (const who of ["member", "viewer"] as const) {
		test(`a ${who} sees the settings and cannot change them`, async ({ browser }) => {
			const page = await signedIn(browser, who);
			await expect(page.locator("[data-settings-read-only]")).toBeVisible();
			await expect(page.locator("[data-settings-form]")).toHaveCount(0);
			await expect(page.getByRole("textbox")).toHaveCount(0);
			await expect(page.getByRole("button", { name: "Save" })).toHaveCount(0);
			await expect(page.locator("[data-settings-summary=Words]")).toContainText(
				"Saved from the admin area",
			);

			// A form sent anyway is refused by Monopane, and nothing changes.
			const sent = await page.request.post("/admin/settings", {
				headers: { Origin: new URL(SITE).origin },
				form: { do: "save", "words.heading": `Changed by a ${who}`, "signIn.emailLink": "on" },
			});
			expect(sent.status()).toBe(200);
			expect(await sent.text()).toContain("data-admin-error");
			expect(((await settings()).words as { heading: string }).heading).toBe(
				"Saved from the admin area",
			);
			const draft = await page.request.post("/admin/settings", {
				headers: { Origin: new URL(SITE).origin },
				form: { do: "preview", "words.heading": `Drafted by a ${who}`, "signIn.emailLink": "on" },
				maxRedirects: 0,
			});
			expect(draft.status()).toBe(200);
			expect((await settings()).hasDraft).toBe(false);
		});
	}
});
