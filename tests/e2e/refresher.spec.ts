import { type Page, expect, test } from "@playwright/test";

/**
 * A refresher (#1397) against a real Monopane API: an admin writes two
 * questions, is told what is missing, approves them and turns it on, and sees
 * them as people get them; the course changes, and the tab says it waits; and
 * a person turns refreshers off and on. None is sent in a test: the first
 * would go a week later (Monopane's own tests send one, and
 * tests/unit/refreshers.test.ts answers one).
 *
 * Needs the setup key, the project and the admin to sign in as. Without them
 * it is skipped, except in CI.
 */

const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const API = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/$/, "");
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const READY = Boolean(KEY && PROJECT && EMAIL && PASSWORD);
const STAMP = Date.now().toString(36);

async function api(method: string, path: string, body?: unknown) {
	const res = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = res.status === 204 ? null : await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as { id: string };
}

const approve = (page: Page) =>
	page.getByRole("button", { name: "Approve these questions" }).click();

test.beforeAll(() => {
	if (!READY && process.env.CI)
		throw new Error("The setup key, project or admin to sign in as is not set");
});

test("an admin sets up a refresher, and it waits once the course changes", async ({ page }) => {
	test.skip(!READY, "No setup key, project or admin to sign in as");
	const course = await api("POST", "/courses", { title: "Jams", slug: `jams-${STAMP}` });
	const at = `/courses/${course.id}`;
	const lesson = await api("POST", `${at}/lessons`, { title: "Stop first" });
	const reading = await api("POST", `${at}/lessons/${lesson.id}/activities`, {
		title: "Read",
		type: "reading",
		config: { content: "Stop the line first." },
	});
	const activity = `${at}/lessons/${lesson.id}/activities/${reading.id}`;
	for (const path of [activity, `${at}/lessons/${lesson.id}`, at]) {
		await api("PATCH", path, { status: "published" });
	}
	const tab = `/admin${at}/refresher`;
	await page.goto(tab);
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(new RegExp(`${tab}$`));

	const state = page.locator("[data-refresher-state]");
	await expect(state).toContainText("it has no questions");
	await page.getByLabel("Question 1").fill("A box jams. What first?");
	await page.getByLabel("Answers to choose from").first().fill("Stop the line\nPull it out");
	await page.getByLabel("The answer, and why").first().fill("Stop the line.");
	await approve(page);
	await expect(page.getByText("Choose the lesson that teaches it.")).toBeVisible();
	await expect(page.getByLabel("Question 1")).toHaveValue("A box jams. What first?");
	await page.getByLabel("The lesson that teaches it").first().selectOption(lesson.id);
	await approve(page);
	const shown = page.locator("[data-refresher-card]");
	await expect(shown).toContainText("Right answer");
	await expect(shown.getByRole("listitem").first()).toContainText("Pull it out");
	await expect(state).toContainText("while this is off");

	await page.getByText("Send a refresher after this course").click();
	await page
		.locator("[data-refresher-setting]")
		.getByRole("button", { name: "Save", exact: true })
		.click();
	await expect(state).toContainText("People get the questions approved on");

	await api("PATCH", activity, { config: { content: "Call the office first." } });
	await page.reload();
	await expect(page.locator("[data-refresher-waiting]")).toBeVisible();
	await approve(page);
	await expect(page.locator("[data-refresher-waiting]")).toHaveCount(0);
});

test("a person turns refreshers off, and on again", async ({ page }) => {
	test.skip(!READY, "No setup key, project or admin to sign in as");
	await page.goto("/refreshers");
	await page.getByLabel("Your name").fill("Ada Lovelace");
	await page.getByLabel("Email address").fill(`ada-refresher-${STAMP}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(/\/refreshers$/);
	const wanted = page.getByRole("switch", { name: "Send me refreshers" });
	await expect(wanted).toBeChecked();
	for (const on of [false, true]) {
		await page.getByText("Send me refreshers").click();
		await page.getByRole("button", { name: "Save" }).click();
		await expect(async () => {
			await page.goto("/my-learning");
			await expect(page.locator("[data-refreshers-link]")).toHaveCount(on ? 0 : 1, {
				timeout: 1_000,
			});
		}).toPass({ timeout: 30_000 });
		await page.goto("/refreshers");
		await expect(wanted).toBeChecked({ checked: on });
	}
});
