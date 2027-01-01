import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

/**
 * A taught session, against a real Monopane API that has no AI model to ask.
 * An admin adds one to a lesson; its outline is not written, so they add the
 * sections themselves, move and change them, and choose who is quoted a
 * course. The try says in words that the tutor cannot answer, and a session
 * nobody tried is not published. The pages pass axe-core's WCAG 2.2 AA rules.
 * A whole session, the person's side included, is walked by the
 * `ux-pictures` job, which has a stand-in for the model.
 *
 * Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID,
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD; without them the test
 * skips itself, unless TAUGHT_SESSION_TEST=required (the CI's starter job).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function api(method: string, path: string, body?: unknown) {
	const res = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = res.status === 204 ? null : await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as Record<string, unknown> & { id: string };
}

async function passesAxe(page: Page) {
	// The page's own content: the header's account button has an issue of its own (#683).
	const { violations } = await new AxeBuilder({ page })
		.include("main")
		.withTags(WCAG_22_AA)
		.analyze();
	expect(
		violations.map(
			(violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(" | ")}`,
		),
	).toEqual([]);
}

test("an admin makes a taught session and its outline, and cannot publish it untried", async ({
	page,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(
		!configured && process.env.TAUGHT_SESSION_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and the admin's sign-in",
	);
	expect(configured, "TAUGHT_SESSION_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	const stamp = Date.now();
	const course = await api("POST", "/courses", {
		title: `Refunds ${stamp}`,
		slug: `taught-session-${stamp}`,
	});
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "The limits", position: 0, moduleId: null });
	// Something to teach from: without it a try answers that there is nothing, and asks no model.
	await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Who may give a refund",
		type: "reading",
		config: { content: "Anyone may refund up to $100. Above that, a manager agrees first." },
	});

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);

	// --- The session ------------------------------------------------------------------
	await page.goto(`/admin/courses/${course.id}/lessons/${lesson.id}`);
	await page.getByText("Add activity", { exact: true }).click();
	await page.getByRole("link", { name: "Taught session", exact: true }).click();
	const own = page.getByLabel(`Refunds ${stamp}`, { exact: true });
	await expect(own).toBeChecked();
	await page.getByLabel("Title").fill("Refunds, taught");
	await page.getByLabel("What should the tutor teach?").fill("When and how we give refunds");
	// Who is quoted a course is asked only once it is one of the sources.
	const everyone = page.getByLabel(`Quote Refunds ${stamp} to people who cannot open it too`);
	await own.uncheck();
	await expect(everyone).toBeHidden();
	await own.check();
	await everyone.check();
	await passesAxe(page);
	await page.getByRole("button", { name: "Add taught session" }).click();
	await expect(page.getByText("Write its outline below.")).toBeVisible();
	await expect(everyone).toBeChecked();

	// --- Its outline, by hand ---------------------------------------------------------
	for (const [name, goal] of [
		["How to give one", "Give a refund"],
		["Who may", "Know the limit"],
	] as const) {
		await page.getByRole("link", { name: "Add section" }).click();
		await page.getByLabel("Name of the section").fill(name);
		await page.getByLabel("Goals").fill(goal);
		await page.getByLabel(`The limits (Refunds ${stamp})`).check();
		await page.getByRole("button", { name: "Add section" }).click();
		await expect(page.locator("[data-admin-done]")).toHaveText("Section added.");
	}
	const sections = page.locator("[data-admin-section]");
	await expect(sections).toHaveCount(2);
	await expect(sections.first()).toContainText("From The limits");
	await page.getByLabel("Actions for section 2", { exact: true }).click();
	await page
		.locator("[data-admin-section]")
		.nth(1)
		.getByRole("button", { name: "Move up", exact: true })
		.click();
	await expect(sections.first()).toContainText("1. Who may");
	await sections.first().getByRole("link", { name: "1. Who may" }).click();
	await expect(page.getByLabel(`The limits (Refunds ${stamp})`)).toBeChecked();
	await passesAxe(page);
	await page.getByLabel("Goals").fill("Know the limit\nKnow who to ask");
	await page.getByRole("button", { name: "Save section" }).click();

	// --- The try, which nobody answers, and publishing it untried -----------------------
	const block = page.locator("[data-taught-session]");
	await expect(page.locator("[data-session-untried]")).toBeVisible();
	await passesAxe(page);
	await block.getByRole("button", { name: "I know the basics" }).click();
	await expect(block.locator("[data-session-error]")).toHaveText(
		"The tutor could not answer just now. Try again in a moment.",
	);
	await page.goto(`/admin/courses/${course.id}/lessons/${lesson.id}`);
	await page.getByLabel("Actions for Refunds, taught", { exact: true }).click();
	await page
		.locator("main")
		.getByRole("listitem")
		.filter({ hasText: "Refunds, taught" })
		.getByRole("button", { name: "Publish", exact: true })
		.click();
	await expect(page.getByText("Try this taught session as it is now")).toBeVisible();
});
