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

test("from one lesson to the next, the course contents stay where they are", async ({ page }) => {
	// Short enough that the contents scroll on their own beside the lesson.
	await page.setViewportSize({ width: 1280, height: 260 });
	await page.goto(`/sign-in?next=${encodeURIComponent(COURSE)}`);
	await page.getByLabel("Your name").fill("Grace Hopper");
	await page.getByLabel("Email address").fill(`contents-${Date.now()}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(COURSE);
	await page.getByRole("button", { name: "Enrol in this course" }).click();
	await page.getByRole("link", { name: "Start the course" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome");
	await page.waitForLoadState("networkidle");

	const contents = page.getByRole("navigation", { name: "Course contents" });
	const outline = contents.locator("[data-outline=open]");
	const scrolled = () => contents.evaluate((box) => box.scrollTop);
	expect(await contents.evaluate((box) => box.scrollHeight > box.clientHeight)).toBe(true);
	await contents.evaluate((box) => {
		box.scrollTop = box.scrollHeight;
	});
	const top = await scrolled();
	expect(top).toBeGreaterThan(0);

	const next = outline.getByRole("link", { name: "Your credential" });
	const href = (await next.getAttribute("href")) ?? "";
	let release: () => void = () => {};
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	await page.route(`**${href}`, async (route) => {
		const response = await route.fetch();
		await Promise.race([held, new Promise((r) => setTimeout(r, HOLD_MS * 4))]);
		await route.fulfill({ response });
	});
	// Not click(): it scrolls the link into view first, and when it tries a
	// second time it moves the contents (to the bottom edge: 10px back).
	await next.dispatchEvent("click");

	// Only the lesson gives way; the contents stay, scrolled as they were,
	// with the lesson coming already marked as the current one.
	const column = page.locator("[data-lesson-column]");
	await expect(column.locator('[data-page-skeleton-shape="lesson-body"]')).toBeVisible({
		timeout: 2000,
	});
	await expect(column).toHaveAttribute("aria-busy", "true");
	await expect(column.getByRole("heading", { level: 1 })).toBeHidden();
	await expect(page.locator("main#main > [data-page-skeleton-shape]")).toHaveCount(0);
	await expect(outline).toBeVisible();
	await expect(next).toHaveAttribute("aria-current", "page");
	await expect(outline.getByRole("link", { name: "Welcome" })).not.toHaveAttribute(
		"aria-current",
		"page",
	);
	expect(await scrolled()).toBe(top);

	release();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your credential");
	await expect(page.locator("[data-page-skeleton-shape]")).toHaveCount(0);
	await expect(column).not.toHaveAttribute("aria-busy", "true");
	await expect(outline.getByRole("link", { name: "Your credential" })).toHaveAttribute(
		"aria-current",
		"page",
	);
	// The new page's contents, scrolled where the old ones were.
	expect(await scrolled()).toBe(top);
});

test("a page the browser shows again from its back/forward cache has no busy button", async ({
	page,
}) => {
	// Playwright's Chromium keeps no pages for Back, so the browser's event is played here.
	await page.goto("/sign-in");
	await page.waitForLoadState("networkidle");
	const send = page.locator("form[method=post] button[type=submit]");
	await send.evaluate((button) => button.setAttribute("aria-busy", "true"));
	await page.evaluate(() =>
		window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })),
	);
	await expect(send).not.toHaveAttribute("aria-busy", /.*/);
});
