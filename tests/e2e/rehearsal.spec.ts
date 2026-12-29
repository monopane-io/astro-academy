import { type Page, expect, test } from "@playwright/test";

/**
 * The Rehearsal section of a course's page in the admin area, against a
 * Monopane that has no AI model: what a rehearsal would go through, that
 * there is no AI budget and who sets it, the refusal once there is one, and
 * a viewer, who gets no button. What the readers find is tested from a
 * recorded answer (tests/unit/rehearsal.test.ts).
 *
 * Needs MONOPANE_API_URL, MONOPANE_PROJECT_ID, and MONOPANE_ADMIN_* and
 * MONOPANE_VIEWER_* to sign in with; without them the test is skipped.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const OWNER = [
	process.env.MONOPANE_ADMIN_EMAIL ?? "",
	process.env.MONOPANE_ADMIN_PASSWORD ?? "",
] as const;
const VIEWER = [
	process.env.MONOPANE_VIEWER_EMAIL ?? "",
	process.env.MONOPANE_VIEWER_PASSWORD ?? "",
] as const;

async function send(method: string, path: string, body: unknown, token = "") {
	const res = await fetch(`${API}${path}`, {
		method,
		headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const json = await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as { id: string; token: string };
}

async function signIn(page: Page, [email, password]: readonly [string, string]) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(email);
	await page.getByLabel("Password").fill(password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

test("a course's page says what a rehearsal goes through, and why there can be none", async ({
	page,
	browser,
}) => {
	test.skip(!API || !PROJECT || !OWNER[0] || !VIEWER[0], "The settings above are not set");
	const [email, password] = OWNER;
	const { token } = await send("POST", "/auth/login", { email, password });
	const project = `/projects/${PROJECT}`;
	// Only an owner or admin sets it, as themselves.
	const setBudget = (monthlyLimit: number) =>
		send("PUT", `${project}/ai/budget`, { monthlyLimit }, token);
	const stamp = Date.now();
	const course = await send(
		"POST",
		`${project}/courses`,
		{ title: `Rehearsed ${stamp}`, slug: `rehearsed-${stamp}` },
		token,
	);
	const lessons = `${project}/courses/${course.id}/lessons`;
	const lesson = await send("POST", lessons, { title: "Doors", position: 0 }, token);
	await send(
		"POST",
		`${lessons}/${lesson.id}/activities`,
		{ title: "Read", type: "reading", position: 0, config: { content: "Keep doors shut." } },
		token,
	);

	const section = page.locator("[data-rehearsal]");
	const rehearse = section.getByRole("button", { name: "Rehearse", exact: true });
	const viewer = await (await browser.newContext()).newPage();
	try {
		await setBudget(0);
		await signIn(page, OWNER);
		await page.goto(`/admin/courses/${course.id}`);
		await expect(section.getByRole("heading", { name: "Rehearsal" })).toBeVisible();
		await expect(section).toContainText("They are not people");
		await expect(section.locator("[data-rehearsal-estimate]")).toContainText(
			"reads 1 lesson and answers 0 quiz questions",
		);
		await expect(section.locator("[data-rehearsal-budget]")).toContainText("under Settings, AI");
		await expect(rehearse).toHaveCount(0);

		// With a budget it can be pressed; this Monopane has no model, and says so.
		await setBudget(1);
		await page.reload();
		await expect(section.locator("[data-rehearsal-budget]")).toHaveCount(0);
		await rehearse.click();
		await expect(page.getByText("Rehearsing a course is not available here yet")).toBeVisible();
		await expect(rehearse).toBeVisible();

		await signIn(viewer, VIEWER);
		await viewer.goto(`/admin/courses/${course.id}`);
		await expect(viewer.locator("[data-rehearsal-estimate]")).toBeVisible();
		await expect(viewer.locator("[data-rehearsal]").getByRole("button")).toHaveCount(0);
	} finally {
		await setBudget(0);
		await viewer.context().close();
	}
});
