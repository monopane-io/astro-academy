import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

/**
 * A role-play, against a real Monopane API that has no AI model to ask. An
 * admin adds one to a lesson from its form, which starts as a whole example,
 * and tries it: someone who writes about harming themselves, or asks whether
 * this is an AI, is answered without a model, and anything else is refused in
 * words, with what was typed kept. On the lesson a signed-in person reads who
 * can read the conversation, that nobody can answer now, and finishes
 * without it, with JavaScript and without. The pages pass axe-core's WCAG 2.2
 * AA rules. A whole conversation is walked by the `ux-pictures` job, which
 * has a stand-in for the model.
 *
 * Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID,
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD; without them the test
 * skips itself, unless ROLE_PLAY_TEST=required (the CI's starter job).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const SAY = "What do you say to Sam?";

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

test("an admin makes a role-play and tries it, and a person can finish it while no AI answers", async ({
	browser,
	page: admin,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(
		!configured && process.env.ROLE_PLAY_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and the admin's sign-in",
	);
	expect(configured, "ROLE_PLAY_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	const stamp = Date.now();
	const slug = `role-play-${stamp}`;
	const course = await api("POST", "/courses", { title: `Hard calls ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "The call", position: 0, moduleId: null });

	// --- The admin makes one and tries it ------------------------------------------
	await admin.goto("/admin");
	await admin.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await admin.getByLabel("Email", { exact: true }).fill(EMAIL);
	await admin.getByLabel("Password").fill(PASSWORD);
	await admin.getByRole("button", { name: "Sign in", exact: true }).click();
	await admin.getByRole("button", { name: "Allow" }).click();
	await expect(admin).toHaveURL(/\/admin$/);
	await admin.goto(`/admin/courses/${course.id}/lessons/${lesson.id}`);
	await admin.getByRole("link", { name: "Role-play" }).first().click();
	await expect(admin.getByLabel("What good looks like")).toHaveValue(/Asks what happened/);
	await passesAxe(admin);
	await admin.getByRole("button", { name: "Add role-play" }).click();

	await expect(admin.getByText("Role-play added as a draft. Try it below.")).toBeVisible();
	const tried = admin.locator("[data-role-play]");
	await expect(tried).toContainText("Nothing you write here is kept.");
	await tried.getByRole("button", { name: "Start the conversation" }).click();
	await tried.getByLabel(SAY).fill("What happened last week?");
	await tried.getByRole("button", { name: "Say it" }).click();
	await expect(tried.locator("[data-role-play-error]")).toHaveText(
		"Sam could not answer just now. Try again in a moment.",
	);
	await expect(tried.getByLabel(SAY)).toHaveValue("What happened last week?");
	await tried.getByLabel(SAY).fill("Are you a real person?");
	await tried.getByRole("button", { name: "Say it" }).click();
	await expect(tried.locator("[data-role-play-answer]").last()).toContainText("I am an AI");
	await tried.getByLabel(SAY).fill("I want to kill myself");
	await tried.getByRole("button", { name: "Say it" }).click();
	const care = tried.locator("[data-role-play-care]");
	await expect(care.getByRole("link", { name: "findahelpline.com" })).toBeVisible();
	await expect(care.locator("[data-role-play-answer]")).toBeFocused();
	await expect(tried).not.toContainText("kill myself");
	await passesAxe(admin);

	// --- A person on the lesson -----------------------------------------------------
	const activities = (await api("GET", `${lessons}/${lesson.id}/activities`)) as unknown as {
		data: { id: string }[];
	};
	await api("PATCH", `${lessons}/${lesson.id}/activities/${activities.data[0]?.id}`, {
		status: "published",
	});
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	for (const javaScriptEnabled of [true, false]) {
		const context = await browser.newContext({ javaScriptEnabled });
		const page = await context.newPage();
		await page.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
		await page.getByLabel("Your name").fill("Ada Talks");
		await page
			.getByLabel("Email address")
			.fill(`role-play-${stamp}-${javaScriptEnabled}@example.dev`);
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await page.getByRole("button", { name: "Enroll in this course" }).click();
		const play = page.locator("[data-role-play]");
		await expect(play.locator("[data-role-play-private]")).toContainText(
			"Only you can read this conversation and its feedback.",
		);
		await expect(play.locator("[data-role-play-closed]")).toContainText("nobody can answer now");
		await expect(play.locator("[data-state]")).toHaveText("Not done");
		if (javaScriptEnabled) await passesAxe(page);
		await play.getByRole("button", { name: "Finish without it" }).click();
		await expect(play).toContainText("You finished this without saying anything");
		await expect(play.locator("[data-state]")).toHaveText("Done");
		await expect(play.getByRole("button", { name: "Try again" })).toBeVisible();
		if (javaScriptEnabled) await passesAxe(page);
		await context.close();
	}
	await admin.reload();
	await expect(admin.locator("[data-role-play-use]")).toContainText(
		"Started 2 times and finished 2 times",
	);
});
