import { expect, test } from "@playwright/test";

/**
 * A press is answered at once, before the server answers (DESIGN.md,
 * "Answering a press at once"): the link pressed dims, a line runs across
 * the top, and the page gives way to the shape of the page coming. Here the
 * next page is held back on purpose, so what shows meanwhile can be seen.
 */

const COURSE = "/courses/academy-tour";
const HOLD_MS = 2500;

test("following a link shows the shape of the page coming until it arrives", async ({ page }) => {
	await page.goto("/");
	// The page's script (the client router) is in before anything is pressed.
	await page.waitForLoadState("networkidle");
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(`**${COURSE}`, async (route) => {
		const response = await route.fetch();
		await Promise.race([held, new Promise((r) => setTimeout(r, HOLD_MS * 4))]);
		await route.fulfill({ response });
	});

	const link = page.locator(`a[href="${COURSE}"]`).first();
	await link.click();
	const pressedAt = Date.now();

	// Within a fraction of a second, long before the page.
	const shape = page.locator('main#main [data-page-skeleton-shape="course"]');
	await expect(shape).toBeVisible({ timeout: 2000 });
	expect(Date.now() - pressedAt).toBeLessThan(HOLD_MS);
	await expect(page.locator("[data-loading-bar]")).toHaveAttribute("data-loading", "");
	await expect(page.locator("main#main")).toHaveAttribute("aria-busy", "true");
	await expect(page.locator("[data-pressed]")).toHaveCount(1);
	// The page left is out of sight, the hero across the top included.
	await expect(page.locator("[data-page-band]")).toBeHidden();
	await expect(page.locator("main#main [data-course-tile]").first()).toBeHidden();

	release();
	await expect(page).toHaveURL(new RegExp(`${COURSE}$`));
	await expect(page.locator("main#main h1")).toBeVisible();
	await expect(page.locator("[data-page-skeleton-shape]")).toHaveCount(0);
	await expect(page.locator("main#main")).not.toHaveAttribute("aria-busy", "true");
	await expect(page.locator("[data-pressed]")).toHaveCount(0);
	await expect(page.locator("[data-loading-bar]")).not.toHaveAttribute("data-loading", "");
});
