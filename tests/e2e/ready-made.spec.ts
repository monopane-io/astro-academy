import { expect, test } from "@playwright/test";

/**
 * The content library. The project is connected to Go1 with a credential
 * through Monopane's API (here the project's setup key; in a real academy an
 * owner or admin does it in the Monopane console). An admin finds a course
 * in Go1's catalogue under Content library and adds it; it is published
 * through the API; a user starts it, which opens Go1's player in a new
 * window, finishes it there, comes back, and the lesson shows it done.
 *
 * Go1 is a stand-in on this machine that Monopane is pointed at, so the test
 * needs GO1_CLIENT_ID and GO1_CLIENT_SECRET (the stand-in's credential) as
 * well as the admin and API settings. Without them it skips itself, unless
 * GO1_TEST=required.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const CLIENT_ID = process.env.GO1_CLIENT_ID ?? "";
const CLIENT_SECRET = process.env.GO1_CLIENT_SECRET ?? "";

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

test("an admin adds a course from the content library, and a user plays it in Go1's player and finishes it", async ({
	page,
	browser,
}) => {
	const configured = Boolean(
		API && KEY && PROJECT && EMAIL && PASSWORD && CLIENT_ID && CLIENT_SECRET,
	);
	test.skip(
		!configured && process.env.GO1_TEST !== "required",
		"Needs the API and admin settings, GO1_CLIENT_ID and GO1_CLIENT_SECRET",
	);
	expect(configured, "GO1_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(120_000);

	await api("PUT", "/content-connections/go1", {
		clientId: CLIENT_ID,
		clientSecret: CLIENT_SECRET,
	});

	// The admin finds the course and adds it.
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.getByRole("link", { name: "Content library" }).first().click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Content library");
	await page.getByLabel("Search Go1's courses").fill("safety");
	await page.getByLabel("Search Go1's courses").press("Enter");
	const row = page.locator('[data-admin-ready-made="3101"]');
	await expect(row).toContainText("Workplace safety essentials");
	await expect(row).toContainText("30 minutes");
	await expect(page.locator("[data-admin-ready-made]")).toHaveCount(1);
	const add = row.getByRole("button", { name: "Add Workplace safety essentials" });
	if (await add.count()) {
		await add.click();
		await expect(page.locator("[data-admin-done]")).toContainText("Course added as a draft");
	} else {
		await row.getByRole("link", { name: "Added: open Workplace safety essentials" }).click();
	}
	await expect(page).toHaveURL(/\/admin\/courses\/[^/?]+/);
	const courseId = new URL(page.url()).pathname.split("/")[3] ?? "";
	// Back in the catalogue, it says it was added.
	await page.goto("/admin/ready-made?q=safety");
	await expect(
		row.getByRole("link", { name: "Added: open Workplace safety essentials" }),
	).toBeVisible();

	// Published through the API, as the course editor would.
	const course = await api("GET", `/courses/${courseId}`);
	const lessons = (await api("GET", `/courses/${courseId}/lessons`)).data as { id: string }[];
	const lessonId = lessons[0]?.id ?? "";
	const activities = (await api("GET", `/courses/${courseId}/lessons/${lessonId}/activities`))
		.data as { id: string; type: string }[];
	expect(activities.map((activity) => activity.type)).toEqual(["provider"]);
	await api("PATCH", `/courses/${courseId}/lessons/${lessonId}/activities/${activities[0]?.id}`, {
		status: "published",
	});
	await api("PATCH", `/courses/${courseId}/lessons/${lessonId}`, { status: "published" });
	await api("PATCH", `/courses/${courseId}`, { status: "published" });
	const slug = course.slug as string;

	// A user starts it: Go1's player opens in a new window.
	const context = await browser.newContext();
	const user = await context.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ada Lovelace");
	await user.getByLabel("Email address").fill(`ada-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lessonId}(\\?enrolled=1)?$`));
	const activity = user.locator("[data-activity=provider]");
	await expect(activity.locator("[data-state]")).toHaveText("Not done");
	await expect(activity).toContainText("plays in Go1's player");

	const opened = context.waitForEvent("page");
	await activity.getByRole("button", { name: "Start the course" }).click();
	const player = await opened;
	await expect(player).toHaveTitle("Go1 Player");
	await expect(player.getByRole("heading", { name: "Workplace safety essentials" })).toBeVisible();
	await player.getByRole("button", { name: "Complete" }).click();
	await expect(player.getByText("Completed")).toBeVisible();
	await player.close();

	// Back on the lesson: the completion comes over from Go1.
	await activity.getByRole("link", { name: "I have finished: show my progress" }).click();
	await expect(activity.locator("[data-state]")).toHaveText("Done");
	await expect(activity.getByRole("button", { name: "Open the course again" })).toBeVisible();
	await context.close();
});
