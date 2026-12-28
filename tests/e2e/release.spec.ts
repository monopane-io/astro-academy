import { expect, test } from "@playwright/test";

/**
 * Lessons that open later. A course taken in order, made through Monopane's
 * API: the user enrols and finds the second lesson locked, in the outline and
 * on its own page, finishes the first and finds the second open; a lesson
 * with a date ahead shows that date. Then an admin sets when a lesson opens
 * and the order on the admin pages, sees the mark in the course's outline,
 * and Preview as a learner shows every lesson with when it would open.
 *
 * The first test needs the API (MONOPANE_API_URL, MONOPANE_SETUP_API_KEY,
 * MONOPANE_PROJECT_ID); without them it skips itself, except in CI. The
 * second needs a person who runs the project (MONOPANE_ADMIN_EMAIL and
 * MONOPANE_ADMIN_PASSWORD), as the admin tests do.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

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

/** A course, made and published through the API: each lesson with one reading. */
async function makeCourse(
	slug: string,
	course: Record<string, unknown>,
	lessons: { title: string; release?: Record<string, unknown> }[],
) {
	const made = await api("POST", "/courses", { title: `Release ${slug}`, slug, ...course });
	const base = `/courses/${made.id}/lessons`;
	const ids: string[] = [];
	for (const [position, lesson] of lessons.entries()) {
		const row = await api("POST", base, {
			title: lesson.title,
			position,
			moduleId: null,
			...lesson.release,
		});
		const reading = await api("POST", `${base}/${row.id}/activities`, {
			title: `${lesson.title}: read this`,
			type: "reading",
			config: { content: `All about ${lesson.title.toLowerCase()}.` },
		});
		await api("PATCH", `${base}/${row.id}/activities/${reading.id}`, { status: "published" });
		await api("PATCH", `${base}/${row.id}`, { status: "published" });
		ids.push(row.id);
	}
	await api("PATCH", `/courses/${made.id}`, { status: "published" });
	return { id: made.id, ids };
}

test("a course taken in order: the next lesson is locked until the one before is done", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && !process.env.CI,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "In CI, the settings above are needed").toBe(true);
	test.setTimeout(180_000);

	const slug = `in-order-${Date.now()}`;
	const { ids } = await makeCourse(slug, { sequential: true }, [
		{ title: "Setting up" },
		{ title: "Next steps" },
		{ title: "Launch day", release: { releaseDate: "2099-01-12" } },
	]);
	const [first, second, third] = ids;

	const context = await browser.newContext();
	const user = await context.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ada Lovelace");
	await user.getByLabel("Email address").fill(`ada-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();

	// On the course's page: the first lesson open, the others locked with what they wait for.
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${first}\\?enrolled=1$`));
	await user.goto(`/courses/${slug}`);
	const outlineRow = (title: string) =>
		user.locator("li", { has: user.getByRole("link", { name: title, exact: true }) });
	await expect(outlineRow("Next steps")).toHaveAttribute("data-locked", "");
	await expect(outlineRow("Next steps").locator("[data-lesson-opens]")).toHaveText(
		"Opens when you finish Setting up",
	);
	await expect(outlineRow("Setting up")).not.toHaveAttribute("data-locked");

	// The locked lesson's page: its title and when it opens, no activities, and the way back.
	await user.goto(`/courses/${slug}/${second}`);
	await expect(user.getByRole("heading", { level: 1 })).toHaveText("Next steps");
	const locked = user.locator("[data-lesson-locked]");
	await expect(locked).toContainText("Opens when you finish Setting up.");
	await expect(user.locator("[data-activity]")).toHaveCount(0);
	await locked.getByRole("link", { name: "Go to Setting up" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${first}$`));

	// Done with the first lesson, the second opens.
	await user.getByRole("button", { name: "Mark as read" }).click();
	await expect(user.getByRole("button", { name: "Mark as read" })).toHaveCount(0);
	await user.goto(`/courses/${slug}/${second}`);
	await expect(user.locator("[data-lesson-locked]")).toHaveCount(0);
	await expect(user.locator("[data-activity]")).toHaveCount(1);
	await user.getByRole("button", { name: "Mark as read" }).click();
	await expect(user.getByRole("button", { name: "Mark as read" })).toHaveCount(0);

	// The third waits for its date, which shows wherever it is named.
	await user.goto(`/courses/${slug}/${third}`);
	await expect(user.locator("[data-lesson-locked]")).toContainText("Opens on 12 January 2099.");
	await user.goto(`/courses/${slug}`);
	await expect(user.locator("[data-course-waiting]")).toHaveText(
		"Your next lesson, Launch day, opens on 12 January 2099.",
	);
	await expect(user.getByRole("link", { name: "Continue" })).toHaveCount(0);
	// Continue, as My learning links it, goes on only to an open lesson: with
	// none left, back to the course page, which says when the next one opens.
	await user.goto(`/courses/${slug}/continue`);
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}$`));
	await expect(user.locator("[data-course-waiting]")).toHaveText(
		"Your next lesson, Launch day, opens on 12 January 2099.",
	);
	await context.close();
});

/** Sign in at Monopane from /admin and land back in the admin area. */
async function signInAsAdmin(page: import("@playwright/test").Page) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

test("an admin sets when lessons open, and previews them as a learner", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.skip(!API || !KEY || !PROJECT, "Needs the API's settings to make the course");
	test.setTimeout(180_000);
	const slug = `release-admin-${Date.now()}`;
	const { id, ids } = await makeCourse(slug, {}, [{ title: "Welcome" }, { title: "Week two" }]);
	await signInAsAdmin(page);

	// When the second lesson opens: a week after enrolling.
	await page.goto(`/admin/courses/${id}/lessons/${ids[1]}/details`);
	await page.getByLabel("A number of days after enrolling").check();
	await page.getByRole("spinbutton", { name: /Days after enrolling/ }).fill("7");
	await page.getByRole("button", { name: "Save lesson" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Lesson saved");
	await expect(page.getByLabel("A number of days after enrolling")).toBeChecked();

	// A date to publish at is only for a draft (#986): take the lesson back first.
	await api("PATCH", `/courses/${id}/lessons/${ids[1]}`, { status: "draft" });

	// When the lesson is published and taken back: set, read back as typed, cleared.
	await page.goto(`/admin/courses/${id}/lessons/${ids[1]}/details`);
	await page.getByLabel(/^Publish at \(UTC\)/).fill("2099-01-12T09:00");
	await page.getByLabel(/^Unpublish at \(UTC\)/).fill("2099-02-01T10:30");
	await page.getByRole("button", { name: "Save lesson" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Lesson saved");
	await expect(page.getByLabel(/^Publish at \(UTC\)/)).toHaveValue("2099-01-12T09:00");
	await expect(page.getByLabel(/^Unpublish at \(UTC\)/)).toHaveValue("2099-02-01T10:30");
	await page.getByLabel(/^Unpublish at \(UTC\)/).fill("");
	await page.getByRole("button", { name: "Save lesson" }).click();
	await expect(page.getByLabel(/^Unpublish at \(UTC\)/)).toHaveValue("");
	await expect(page.getByLabel(/^Publish at \(UTC\)/)).toHaveValue("2099-01-12T09:00");

	// The course taken in order.
	await page.goto(`/admin/courses/${id}/details`);
	await page.getByLabel(/Lessons in order/).check();
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Course saved");
	await expect(page.getByLabel(/Lessons in order/)).toBeChecked();

	// The course's outline marks it.
	await page.goto(`/admin/courses/${id}`);
	await expect(page.locator("[data-admin-lesson='Week two'] [data-release-mark]")).toHaveText(
		"Day 7",
	);

	// Preview shows every lesson, the second with when it would open.
	await page.goto(`/admin/courses/${id}/preview`);
	const row = page.locator("li", {
		has: page.getByRole("link", { name: "Week two", exact: true }),
	});
	await expect(row.locator("[data-lesson-opens]")).toHaveText(
		"Opens 7 days after enrolling, once the lessons before it are finished",
	);
	await expect(row).not.toHaveAttribute("data-locked");
	await page.goto(`/admin/courses/${id}/preview/${ids[1]}`);
	await expect(page.locator("[data-lesson-release]")).toHaveText(
		"For a learner: opens 7 days after enrolling, once the lessons before it are finished.",
	);
	await expect(page.locator("[data-activity]")).toHaveCount(1);
});
