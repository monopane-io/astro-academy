import { type Page, expect, test } from "@playwright/test";

/**
 * Approval before publishing. An owner turns it on in Settings, Approval; the site's key, as an agent would, makes a course with a
 * lesson and submits both for review. In the admin area the owner finds
 * Review in the menu, the course and lesson in it with "In review" on the
 * course list, approves the course, which publishes it, and sends the lesson
 * back to draft. Approval is turned off again at the end, so the tests after
 * this one see the academy as before.
 *
 * Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID,
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD (the CI's starter job has
 * them); without them the test skips itself.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

async function api(method: string, path: string, body?: unknown, token = KEY) {
	const res = await fetch(
		`${API}${path.startsWith("/auth") ? "" : `/projects/${PROJECT}`}${path}`,
		{
			method,
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		},
	);
	const json = res.status === 204 ? null : await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as Record<string, unknown> & { id: string };
}

/** Approval off again, which only an owner or admin sets, as themselves. */
async function approvalOff() {
	const { token } = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });
	await api("PATCH", "", { contentApproval: false }, token as string);
}

async function signInAsAdmin(page: Page) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

const ready = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);

test.describe("approval before publishing", () => {
	test.skip(!ready, "Monopane's address, a key or an admin is not set");
	test.afterAll(async () => {
		if (ready) await approvalOff();
	});

	test("a key submits a course for review, and an owner approves it on the Review page", async ({
		page,
	}) => {
		await signInAsAdmin(page);
		await page.goto("/admin/settings/approval");
		await page.getByLabel("Publishing waits for approval").check();
		await page.getByRole("button", { name: "Save" }).click();
		await expect(page.getByText("Saved: publishing waits for approval")).toBeVisible();

		const stamp = Date.now().toString(36);
		const course = await api("POST", "/courses", {
			title: `Reviewed ${stamp}`,
			slug: `reviewed-${stamp}`,
		});
		const lesson = await api("POST", `/courses/${course.id}/lessons`, {
			title: `Sent back ${stamp}`,
		});
		// The key may not publish while approval is on: it submits.
		await expect(api("PATCH", `/courses/${course.id}`, { status: "published" })).rejects.toThrow(
			/APPROVAL_REQUIRED/,
		);
		await api("PATCH", `/courses/${course.id}`, { status: "in_review" });
		await api("PATCH", `/courses/${course.id}/lessons/${lesson.id}`, { status: "in_review" });

		await page.goto("/admin/courses");
		await expect(
			page.locator(`[data-admin-course="reviewed-${stamp}"]`).getByText("In review"),
		).toBeVisible();
		await page
			.getByRole("navigation", { name: "Admin" })
			.getByRole("link", { name: "Review" })
			.click();
		await expect(page).toHaveURL(/\/admin\/review$/);
		await expect(page.getByText("This academy publishes content after approval")).toBeVisible();
		const courseRow = page.locator(`[data-admin-review="${course.title}"]`);
		const lessonRow = page.locator(`[data-admin-review="${lesson.title}"]`);
		await expect(courseRow).toBeVisible();
		await expect(lessonRow).toContainText(String(course.title));

		await courseRow.getByRole("button", { name: `Approve ${course.title}` }).click();
		await expect(page.getByText("Approved and published")).toBeVisible();
		await expect(courseRow).toHaveCount(0);
		await lessonRow.getByRole("button", { name: `Send back ${lesson.title}` }).click();
		await expect(page.getByText("Sent back to draft")).toBeVisible();
		await expect(lessonRow).toHaveCount(0);

		expect((await api("GET", `/courses/${course.id}`)).status).toBe("published");
		expect((await api("GET", `/courses/${course.id}/lessons/${lesson.id}`)).status).toBe("draft");

		// Turned off with something still in review: the page says so and leads to it (#1334).
		await api("PATCH", `/courses/${course.id}/lessons/${lesson.id}`, { status: "in_review" });
		await page.goto("/admin/settings/approval");
		await page.getByLabel("Publishing waits for approval").uncheck();
		await page.getByRole("button", { name: "Save" }).click();
		const notice = page.locator("[data-approval-waiting]");
		await expect(notice).toContainText("for review, and learners do not see");
		await notice.getByRole("link", { name: "Open Review" }).click();
		await expect(page.getByText("submitted before approval was turned off")).toBeVisible();
		await expect(lessonRow).toBeVisible();
	});
});
