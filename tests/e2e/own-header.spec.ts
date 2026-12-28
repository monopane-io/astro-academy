import { type Page, expect, test } from "@playwright/test";

/**
 * The academy wearing a company's own header (DESIGN.md, "Bring your own
 * header"): a Vue component in place of SiteHeader, fed by academyNav
 * (tests/own-header). A user signs in, goes to My learning, opens a lesson
 * and signs out through it, in a wide window and on a phone.
 *
 * It needs OWN_HEADER_SITE_URL, that build served against the seeded
 * project, or it is skipped (OWN_HEADER_TEST=required fails instead).
 */

const SITE = process.env.OWN_HEADER_SITE_URL ?? "";
const REQUIRED = process.env.OWN_HEADER_TEST === "required";
const COURSE = "/courses/academy-tour";

test.skip(!REQUIRED && !SITE, "OWN_HEADER_SITE_URL not set");
test.use({ baseURL: SITE });

const header = (page: Page) => page.locator("[data-company-header]");

/** Opens the phone's menu once the header is running (Vue hydrates it after the page shows). */
async function openMenu(page: Page) {
	await expect(page.locator("astro-island[ssr]")).toHaveCount(0);
	const toggle = header(page).getByRole("button", { name: "Menu" });
	await toggle.click();
	await expect(toggle).toHaveAttribute("aria-expanded", "true");
}

for (const [device, viewport] of [
	["a wide window", { width: 1280, height: 800 }],
	["a phone", { width: 390, height: 780 }],
] as const) {
	test(`a user signs in, learns and signs out through the company's header, in ${device}`, async ({
		page,
	}) => {
		expect(SITE, "OWN_HEADER_TEST=required, but OWN_HEADER_SITE_URL not set").not.toBe("");
		await page.setViewportSize(viewport);
		const phone = viewport.width < 640;
		const menu = async () => {
			if (phone) await openMenu(page);
		};

		await page.goto("/");
		// The company's header, not the starter's.
		await expect(header(page)).toHaveCount(1);
		await expect(page.locator("[data-signed-in-as]")).toHaveCount(0);
		await menu();
		await header(page).getByRole("link", { name: "Sign in" }).click();

		await page.getByLabel("Your name").fill("Grace Hopper");
		await page.getByLabel("Email address").fill(`own-header-${Date.now()}@example.com`);
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await expect(page).toHaveURL(/\/$/);
		await menu();
		await expect(header(page).locator("[data-company-user]")).toHaveText("Grace Hopper");

		await header(page).getByRole("link", { name: "My learning" }).click();
		await expect(page).toHaveURL("/my-learning");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("My learning");
		await menu();
		await expect(header(page).getByRole("link", { name: "My learning" })).toHaveAttribute(
			"aria-current",
			"page",
		);

		// A lesson: the page that loads whole, with the header still the company's.
		await page.goto(COURSE);
		const enrol = page.getByRole("button", { name: "Enroll in this course" });
		if (await enrol.isVisible()) await enrol.click();
		else await page.getByRole("link", { name: /^(Start|Continue) the course$/ }).click();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome");
		await expect(header(page)).toHaveCount(1);

		await menu();
		await header(page).getByRole("button", { name: "Sign out" }).click();
		await expect(page).toHaveURL(/\/signed-out$/);
		await menu();
		await expect(header(page).getByRole("link", { name: "Sign in" })).toBeVisible();
		await expect(header(page).getByRole("link", { name: "My learning" })).toHaveCount(0);
	});
}
