import AxeBuilder from "@axe-core/playwright";
import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Points, a streak and the leaderboard, against a real Monopane API. An admin
 * turns points and the leaderboard on in Settings, Points; two people sign in
 * and complete a course (through the API, which is what awards the points);
 * each sees their points on My learning and what the course earned on its
 * completion page; one leaves the leaderboard, and the other no longer sees
 * them on it. The new pages pass axe-core's WCAG 2.2 AA rules. Points are
 * turned off again at the end, through the same page, so the tests after
 * this one see the academy as before.
 *
 * Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID,
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD; without them the test
 * skips itself, unless POINTS_TEST=required (the CI's starter job).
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

async function signInAsAdmin(page: Page) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

/** Sets the two switches on Settings, Points, as an admin would. */
async function setPoints(admin: Page, on: boolean) {
	await admin.goto("/admin/settings/points");
	const form = admin.locator("[data-points-form]");
	await form.getByLabel("Award points").setChecked(on);
	await form.getByLabel("Show a leaderboard to signed-in people").setChecked(on);
	await form.getByRole("button", { name: "Save" }).click();
	await expect(admin.getByText("Saved: the academy shows it now")).toBeVisible();
}

/** A person signed in (demo mode) who has completed the course. */
async function learner(
	browser: Browser,
	name: string,
	email: string,
	courseId: string,
	readingId: string,
) {
	const context = await browser.newContext();
	const page = await context.newPage();
	await page.goto("/sign-in?next=%2Fmy-learning");
	await page.getByLabel("Your name").fill(name);
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(/\/my-learning$/);
	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	const userId = found.data[0]?.id as string;
	const enrollment = await api("POST", `/courses/${courseId}/enrollments`, { userId });
	const progress = `/enrollments/${enrollment.id}/progress`;
	const record = await api("POST", progress, { activityId: readingId });
	await api("PATCH", `${progress}/${record.id}`, { status: "completed" });
	return page;
}

/** The whole page, header included, in light and in dark. */
async function passesAxe(page: Page) {
	// Colours as they settle: a transition caught halfway reads as low contrast (#734).
	await page.addStyleTag({
		content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
	});
	for (const colorScheme of ["light", "dark"] as const) {
		await page.emulateMedia({ colorScheme });
		const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
		expect(
			violations.map(
				(violation) => `${violation.id}: ${violation.nodes.map((node) => node.html).join(" | ")}`,
			),
		).toEqual([]);
	}
	await page.emulateMedia({ colorScheme: "light" });
}

test("points are turned on, earned by two people, and one leaves the leaderboard", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(
		!configured && process.env.POINTS_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and the admin's sign-in",
	);
	expect(configured, "POINTS_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	const stamp = Date.now();
	const slug = `points-${stamp}`;
	const course = await api("POST", "/courses", { title: `Points ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "One", position: 0, moduleId: null });
	const reading = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Read",
		type: "reading",
		position: 0,
		config: { content: "Points for reading this." },
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${reading.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const adminContext = await browser.newContext();
	const admin = await adminContext.newPage();
	await signInAsAdmin(admin);
	await setPoints(admin, true);
	try {
		const grace = await learner(
			browser,
			`Grace ${stamp}`,
			`grace-${stamp}@example.com`,
			course.id,
			reading.id,
		);
		const alan = await learner(
			browser,
			`Alan ${stamp}`,
			`alan-${stamp}@example.com`,
			course.id,
			reading.id,
		);

		// My learning: 10 for the reading and 100 for the course, on one day.
		await grace.goto("/my-learning");
		const points = grace.locator("#points").locator("..");
		await expect(points).toContainText("110 points, 1 day in a row");
		await passesAxe(grace);

		// The course's completion page says what it earned. The site keeps the
		// list of published courses a while, and this one was just made.
		await expect(async () => {
			await grace.goto(`/courses/${slug}/complete`);
			await expect(grace.getByText("You earned 100 points.")).toBeVisible({ timeout: 1_000 });
		}).toPass({ timeout: 90_000, intervals: [3_000] });

		// The leaderboard, linked from the header, with Grace's own rank.
		await grace.getByRole("banner").getByRole("link", { name: "Leaderboard" }).first().click();
		await expect(grace).toHaveURL(/\/leaderboard$/);
		await expect(grace.locator("[data-my-rank]").first()).toContainText("with 110 points");
		await passesAxe(grace);

		// Grace leaves it: Alan no longer sees her, and her points still count.
		await grace.getByRole("button", { name: "Hide me from the leaderboard" }).click();
		await expect(grace.getByText("You are hidden from the leaderboard")).toBeVisible();
		await expect(grace.locator("[data-my-rank]")).toHaveCount(0);
		await alan.goto("/leaderboard");
		await expect(alan.locator("[data-leaderboard=all]")).not.toContainText(`Grace ${stamp}`);
		await grace.goto("/my-learning");
		await expect(points).toContainText("110 points");
		await expect(grace.getByRole("button", { name: "Show me on the leaderboard" })).toBeVisible();

		// The admin's page of the person says it too.
		const found = (await api("GET", `/users?q=grace-${stamp}`)) as unknown as {
			data: { id: string }[];
		};
		await admin.goto(`/admin/users/${found.data[0]?.id}`);
		await expect(admin.getByText("110 points, 1 day in a row")).toBeVisible();
	} finally {
		await setPoints(admin, false);
	}
});
