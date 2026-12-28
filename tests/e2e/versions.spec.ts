import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

/**
 * A course's Versions tab, against a real Monopane API: a published course
 * gets a bad edit to its lesson; the tab lists the version before it, says
 * what changed, and restoring that version brings the lesson's title back,
 * published. The restore is then undone from the same tab.
 *
 * It needs the setup key, the project and the admin to sign in as. Without
 * them it is skipped, except in CI.
 */

const SETUP_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/$/, "");
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

const stamp = Date.now().toString(36);

let ready = false;
let courseId = "";
let lessonId = "";

async function api(request: APIRequestContext, method: string, path: string, data?: unknown) {
	const response = await request.fetch(`${API_URL}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${SETUP_KEY}`, "Content-Type": "application/json" },
		data: data === undefined ? undefined : JSON.stringify(data),
	});
	const body = await response.json().catch(() => null);
	expect(response.status(), `${method} ${path}: ${JSON.stringify(body)}`).toBeLessThan(300);
	return body;
}

async function signIn(page: Page, path: string) {
	await page.goto(path);
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));
}

async function lessonTitle(request: APIRequestContext) {
	return (await api(request, "GET", `/courses/${courseId}/lessons/${lessonId}`)).title as string;
}

test.beforeAll(async ({ request }) => {
	if (!SETUP_KEY || !PROJECT || !EMAIL || !PASSWORD) {
		if (process.env.CI) throw new Error("The setup key, project or admin to sign in as is not set");
		return;
	}
	courseId = (
		await api(request, "POST", "/courses", {
			title: `Versions ${stamp}`,
			slug: `versions-${stamp}`,
		})
	).id;
	lessonId = (await api(request, "POST", `/courses/${courseId}/lessons`, { title: "Ladders" })).id;
	await api(request, "POST", `/courses/${courseId}/publish`);
	// The bad edit, live at once.
	await api(request, "PATCH", `/courses/${courseId}/lessons/${lessonId}`, { title: "Oops" });
	ready = true;
});

test("an owner undoes a bad edit from the Versions tab, then undoes the restore", async ({
	page,
	request,
}) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	await signIn(page, `/admin/courses/${courseId}/versions`);
	await expect(page.locator("[data-course-version]")).toHaveCount(2);
	await expect(page.locator('[data-course-version="2"]')).toContainText("Changed lesson “Oops”");

	await page
		.locator('[data-course-version="1"]')
		.getByLabel("Actions for version 1", { exact: true })
		.click();
	await page.getByRole("button", { name: "Restore version" }).click();
	await expect(page.getByText("Version 1 restored and published")).toBeVisible();
	expect(await lessonTitle(request)).toBe("Ladders");

	// What learners saw before the restore is version 2: restoring it undoes the restore.
	await expect(page.locator('[data-course-version="3"]')).toBeVisible();
	await page
		.locator('[data-course-version="2"]')
		.getByLabel("Actions for version 2", { exact: true })
		.click();
	await page.getByRole("button", { name: "Restore version" }).click();
	await expect(page.getByText("Version 2 restored and published")).toBeVisible();
	expect(await lessonTitle(request)).toBe("Oops");
});
