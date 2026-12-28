import { expect, test } from "@playwright/test";

/**
 * A course taken in from an export file: an admin exports a course through
 * Monopane's API, imports the file on Courses, Import a course. The same slug
 * is refused with a field for another one; with another, the new draft is
 * made. Needs the API and the admin's sign-in, as review-links.spec.ts does.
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
	const json = await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as Record<string, unknown> & { id: string };
}

test("an admin imports a course from its export file under another slug", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.skip(!(API && KEY && PROJECT), "Needs the API");
	const slug = `import-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Import ${slug}`, slug });
	const lesson = await api("POST", `/courses/${course.id}/lessons`, {
		title: "First",
		position: 0,
	});
	await api("POST", `/courses/${course.id}/lessons/${lesson.id}/activities`, {
		title: "Read this",
		type: "reading",
		config: { content: "Words to bring along." },
	});
	const buffer = Buffer.from(JSON.stringify(await api("GET", `/courses/${course.id}/export`)));

	const choose = () =>
		page
			.getByLabel("Export file")
			.setInputFiles({ name: "course.json", mimeType: "application/json", buffer });

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);

	await page.goto("/admin/courses");
	await page.getByRole("link", { name: "Import a course" }).click();
	await choose();
	await page.getByRole("button", { name: "Import the course" }).click();
	await expect(page.locator("[data-import-failed]")).toContainText("already has the address");

	await choose();
	await page.getByLabel("Address for the course").fill(`${slug}-copy`);
	await page.getByRole("button", { name: "Import the course" }).click();
	await expect(page.locator("[data-import-done]")).toContainText("is a draft course now");
	await page.getByRole("link", { name: "Open the draft" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toContainText(`Import ${slug}`);
});
