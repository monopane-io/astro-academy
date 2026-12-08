import { expect, test } from "@playwright/test";

/**
 * Courses before a course (its prerequisites), against a real Monopane API.
 * Courses are made through the API, "Advanced" needing "Basics" first. A
 * user who signs in sees on the advanced course's page what comes first,
 * linked, and no way to enrol, and Monopane's own refusal is said in words.
 * Once "Basics" is completed, the page offers to enrol, and enrolling works.
 * Then a learning path whose course needs "Advanced" says on its page what
 * that course waits for.
 *
 * Needs the API settings (MONOPANE_API_URL, MONOPANE_SETUP_API_KEY,
 * MONOPANE_PROJECT_ID). Without them the test skips itself, except in CI.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";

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

/** A published course with one published lesson holding one published reading. */
async function course(title: string, stamp: number) {
	const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp}`;
	const made = await api("POST", "/courses", { title, slug });
	const lessons = `/courses/${made.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "First steps", position: 0, moduleId: null });
	const reading = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Read this",
		type: "reading",
		config: { content: "The first thing to know." },
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${reading.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${made.id}`, { status: "published" });
	return { id: made.id, title, slug, readingId: reading.id };
}

test("a course opens once the courses before it are completed", async ({ browser, baseURL }) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && !process.env.CI,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "In CI, but the settings above are missing").toBe(true);
	test.setTimeout(180_000);

	const stamp = Date.now();
	const basics = await course(`Reporting basics ${stamp}`, stamp);
	const advanced = await course(`Advanced reporting ${stamp}`, stamp);
	await api("PUT", `/courses/${advanced.id}/prerequisites`, { courseIds: [basics.id] });
	// A path whose one course comes after "Advanced".
	const capstone = await course(`Reporting capstone ${stamp}`, stamp);
	await api("PUT", `/courses/${capstone.id}/prerequisites`, { courseIds: [advanced.id] });
	const pathSlug = `reporting-${stamp}`;
	const path = await api("POST", "/paths", { title: `Reporting ${stamp}`, slug: pathSlug });
	await api("PUT", `/paths/${path.id}/courses`, {
		courses: [{ courseId: capstone.id, required: true }],
	});
	await api("PATCH", `/paths/${path.id}`, { status: "published" });

	// --- A user signs in on the advanced course --------------------------------
	const email = `prerequisites-${stamp}@example.com`;
	const context = await browser.newContext();
	const page = await context.newPage();
	const here = `/courses/${advanced.slug}`;
	await page.goto(`/sign-in?next=${encodeURIComponent(here)}`);
	await page.getByLabel("Your name").fill("Mary Jackson");
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${here}$`));

	// The site keeps the list of published courses for 30 seconds, and these
	// were just made: the page lists "Basics" once it reads the list again.
	const before = page.locator("[data-course-before]");
	await expect(async () => {
		await page.reload();
		await expect(before).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 45_000, intervals: [2_000] });
	await expect(before.getByRole("heading", { name: "Before this course" })).toBeVisible();
	const step = before.getByRole("link", { name: basics.title });
	await expect(step).toHaveAttribute("href", `/courses/${basics.slug}`);
	await expect(before.locator("[data-step=to-do]")).toHaveCount(1);
	await expect(page.locator("[data-course-not-yet]")).toBeVisible();
	await expect(page.getByRole("button", { name: "Enrol in this course" })).toHaveCount(0);

	// Enrolling anyway (an old tab, a changed course): Monopane refuses, in words.
	const refused = await page.request.post(`${baseURL}${here}`, {
		headers: { Origin: baseURL ?? "" },
		form: {},
	});
	expect(refused.url()).toContain("enrol=waiting");
	await page.goto(`${here}?enrol=waiting`);
	await expect(page.locator("[data-enrol=waiting]")).toContainText("complete the courses");

	// --- "Basics" completed: the advanced course opens --------------------------
	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	const userId = found.data[0]?.id as string;
	expect(userId).toBeTruthy();
	const enrollment = await api("POST", `/courses/${basics.id}/enrollments`, { userId });
	const record = await api("POST", `/enrollments/${enrollment.id}/progress`, {
		activityId: basics.readingId,
	});
	await api("PATCH", `/enrollments/${enrollment.id}/progress/${record.id}`, {
		status: "completed",
	});

	await page.goto(here);
	await expect(before.locator("[data-step=done]")).toHaveCount(1);
	await expect(before.getByRole("link", { name: basics.title })).toBeVisible();
	await expect(page.locator("[data-course-not-yet]")).toHaveCount(0);
	await page.getByRole("button", { name: "Enrol in this course" }).click();
	await expect(page.getByRole("link", { name: "Start the course" })).toBeVisible();

	// --- The path page says what its course waits for ---------------------------
	await api("POST", `/paths/${path.id}/enrollments`, { userId });
	await expect(async () => {
		await page.goto(`/paths/${pathSlug}`);
		await expect(page.locator("[data-path-step=locked]")).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 45_000, intervals: [2_000] });
	const locked = page.locator("[data-path-step=locked]");
	await expect(locked).toContainText(capstone.title);
	await expect(locked).toContainText(`Opens when you complete ${advanced.title}`);
	await context.close();
});

test("a visitor sees what comes first, and is asked to sign in", async ({ page }) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && !process.env.CI,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	test.setTimeout(240_000);
	const stamp = Date.now();
	const basics = await course(`Safety basics ${stamp}`, stamp);
	const advanced = await course(`Safety in depth ${stamp}`, stamp);
	await api("PUT", `/courses/${advanced.id}/prerequisites`, { courseIds: [basics.id] });

	// A visitor's page is kept for everyone a few seconds as well as the list
	// of courses it reads (src/lib/caching.ts), so the course made a moment
	// ago shows once both have been read again: up to about a minute.
	const before = page.locator("[data-course-before]");
	await expect(async () => {
		await page.goto(`/courses/${advanced.slug}`);
		await expect(before).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 120_000, intervals: [3_000] });
	await expect(before.getByRole("link", { name: basics.title })).toBeVisible();
	await expect(page.locator("[data-course-not-yet]")).toContainText("Sign in");

	// The catalogue says what comes first, by slug (kept for everyone a few seconds too).
	await expect(async () => {
		const catalog = await (await page.request.get("/catalog.json")).json();
		const entry = catalog.courses.find((c: { slug: string }) => c.slug === advanced.slug);
		expect(entry?.prerequisites).toEqual([basics.slug]);
	}).toPass({ timeout: 60_000, intervals: [3_000] });
});
