import { expect, test } from "@playwright/test";

/**
 * A course sent for review: a link made through Monopane's API shows a draft
 * course and its draft lesson to someone signed in nowhere, marked as a
 * draft and not for search engines; once revoked, the page says the link has
 * ended. Then an admin makes a link on the course's Share for review page and sees it
 * listed with Revoke.
 *
 * Needs the API (MONOPANE_API_URL, MONOPANE_SETUP_API_KEY,
 * MONOPANE_PROJECT_ID); without them it skips itself, except in CI. The admin
 * part needs MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD, as the admin
 * tests do.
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

/** A draft course of one draft lesson with a reading. */
async function draftCourse() {
	const slug = `review-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Review ${slug}`, slug });
	const lesson = await api("POST", `/courses/${course.id}/lessons`, {
		title: "Draft lesson",
		position: 0,
	});
	await api("POST", `/courses/${course.id}/lessons/${lesson.id}/activities`, {
		title: "Read this draft",
		type: "reading",
		config: { content: "Words still being written." },
	});
	return { course, lesson };
}

test("a review link shows a draft course without an account, until it is revoked", async ({
	page,
}) => {
	test.skip(!(API && KEY && PROJECT) && !process.env.CI, "Needs the API");
	const { course } = await draftCourse();
	const link = (await api("POST", `/courses/${course.id}/review-links`, {})) as unknown as {
		id: string;
		token: string;
	};

	const answer = await page.goto(`/review/${link.token}`);
	expect(answer?.headers()["x-robots-tag"]).toBe("noindex");
	await expect(page.locator("[data-preview-banner]")).toContainText(
		"Draft for review, not published",
	);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(String(course.title));
	await page.locator("[data-preview-start]").click();
	await expect(page.getByRole("heading", { level: 1, name: "Draft lesson" })).toBeVisible();
	await expect(page.getByText("Words still being written.")).toBeVisible();

	await api("DELETE", `/courses/${course.id}/review-links/${link.id}`);
	const ended = await page.goto(`/review/${link.token}`);
	expect(ended?.status()).toBe(410);
	await expect(page.getByRole("heading", { name: "This review link has ended" })).toBeVisible();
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

test("an admin shares a course for review from its Share for review page", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.skip(!(API && KEY && PROJECT), "Needs the API");
	const { course } = await draftCourse();
	await signInAsAdmin(page);
	await page.goto(`/admin/courses/${course.id}/review`);
	await page
		.locator("[data-review-link-form]")
		.getByRole("button", { name: "Make a review link" })
		.click();
	const shown = page.locator("[data-review-link-shown] input");
	await expect(shown).toHaveValue(/\/review\//);
	await expect(page.locator('[data-review-link="Works"]')).toHaveCount(1);
	const url = await shown.inputValue();
	await page.goto(new URL(url).pathname);
	await expect(page.locator("[data-preview-banner]")).toContainText("Draft for review");
});
