import { type Page, expect, test } from "@playwright/test";
import { signOffLink, watched } from "../support/observation";

/**
 * Work someone watches and signs, the whole round. A learner, in a browser
 * with JavaScript off, asks an assessor from outside, who gets the link by
 * email; the lesson never shows it. The assessor fills in the page on a
 * phone, comes back to what they had entered, signs with no connection, and
 * it goes by itself once there is one. The learner reads it was not passed
 * and asks again; the second time the assessor has no JavaScript either, and
 * the pass completes the activity.
 *
 * Without the API settings the test skips itself, unless
 * OBSERVATION_TEST=required (CI).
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

const criterion = (page: Page, name: string) => page.getByRole("group", { name, exact: true });

async function yours(page: Page, note: string) {
	await page.getByLabel("Note for them").fill(note);
	await page.getByLabel("Where", { exact: true }).fill("The support desk");
	await page.getByLabel("Your name").fill("Sam Reyes");
}

test("an assessor signs by the link in their email, with and without a connection", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && process.env.OBSERVATION_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "OBSERVATION_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(180_000);

	const stamp = Date.now();
	const slug = `observation-${stamp}`;
	const assessor = `sam-${stamp}@example.dev`;
	const course = await api("POST", "/courses", { title: `Handovers ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "On a call", position: 0, moduleId: null });
	const activity = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Hand a customer over",
		type: "observation",
		config: await watched(api, { name: "Sam Reyes", email: assessor }),
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${activity.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	// --- The learner asks -----------------------------------------------------------
	const name = `Ada Watched ${stamp}`;
	const learner = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
	await learner.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await learner.getByLabel("Your name").fill(name);
	await learner.getByLabel("Email address").fill(`ada-watched-${stamp}@example.dev`);
	await learner.getByRole("button", { name: "Sign in", exact: true }).click();
	await learner.getByRole("button", { name: "Enroll in this course" }).click();
	const work = learner.locator("[data-activity=observation]");
	await expect(work.locator("[data-state]")).toHaveText("Nobody asked yet");
	await expect(work.getByRole("listitem").first()).toHaveText("Introduces the customer");
	await work.getByLabel("Who watches you?").selectOption("Sam Reyes");
	await work.getByRole("button", { name: "Ask them" }).click();
	await expect(work.locator("[data-state]")).toHaveText("Asked");
	await expect(work.locator("[data-watched-latest]")).toContainText("You asked Sam Reyes on");
	const shown = await learner.content();
	expect(shown).not.toContain("/sign-off/");
	expect(shown).not.toContain(assessor);

	// --- The assessor, on a phone ------------------------------------------------------
	const link = await signOffLink(assessor);
	const phone = await browser.newContext({ viewport: { width: 390, height: 844 } });
	const page = await phone.newPage();
	const opened = await page.goto(link);
	expect(opened?.headers()["x-robots-tag"]).toBe("noindex");
	expect(opened?.headers()["referrer-policy"]).toBe("same-origin");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Watch ${name} and sign`);
	await expect(page.locator("[data-sign-off-record]")).toContainText(
		"by a link sent to your address",
	);
	await expect(criterion(page, "Introduces the customer")).toContainText(
		"Listen for what was tried already.",
	);
	await criterion(page, "Introduces the customer").getByLabel("Not met", { exact: true }).check();
	await criterion(page, "Says what happens next").getByLabel("Left out").check();
	await yours(page, "Say who the customer is before you go.");
	const status = page.locator("[data-sign-off-status]");
	await expect(status).toContainText("Kept on this device. Nothing is sent until you sign.");

	// Opened again, what was entered is there, and the link was not used up by it.
	await page.reload();
	await expect(page.getByLabel("Note for them")).toHaveValue(
		"Say who the customer is before you go.",
	);
	await expect(criterion(page, "Says what happens next").getByLabel("Left out")).toBeChecked();

	// Signed with no connection: it says so, and goes by itself when there is one.
	await phone.setOffline(true);
	await page.getByRole("button", { name: "Sign", exact: true }).click();
	await expect(status).toContainText("Not sent yet: there is no connection.");
	await learner.reload();
	await expect(work.locator("[data-state]")).toHaveText("Asked");
	await phone.setOffline(false);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Signed and sent");
	expect(await page.evaluate(() => localStorage.length)).toBe(0);
	await phone.close();

	// --- The learner reads it, and asks again -------------------------------------------
	await learner.reload();
	await expect(work.locator("[data-state]").first()).toHaveText("Signed: not passed yet");
	await expect(work.locator("[data-watched-feedback]")).toContainText(
		"Say who the customer is before you go.",
	);
	await expect(work.locator("[data-watched-feedback]")).toContainText("Signed by Sam Reyes");
	await work.getByLabel("Who watches you?").selectOption("Sam Reyes");
	await work.getByRole("button", { name: "Ask again" }).click();
	await expect(work.locator("[data-state]").first()).toHaveText("Asked");

	// The assessor again, without JavaScript: what could not be judged is not signed.
	const plain = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
	await plain.goto(await signOffLink(assessor));
	await criterion(plain, "Introduces the customer").getByLabel("Met", { exact: true }).check();
	await criterion(plain, "Says what happens next").getByLabel("I could not judge this").check();
	await yours(plain, "Clear and kind.");
	await plain.getByRole("button", { name: "Sign", exact: true }).click();
	await expect(plain.locator("[data-sign-off-problem]")).toContainText("Not signed");
	await expect(plain.getByLabel("Note for them")).toHaveValue("Clear and kind.");
	await criterion(plain, "Says what happens next").getByLabel("Partly").check();
	await plain.getByRole("button", { name: "Sign", exact: true }).click();
	await expect(plain.locator("[data-sign-off-over=signed]")).toBeVisible();

	await learner.reload();
	await expect(work.locator("[data-state]").first()).toHaveText("Signed: passed");
	await expect(work.locator("[data-watched-form]")).toHaveCount(0);

	// The first link, used, and one that never was: no form.
	await plain.goto(link);
	await expect(plain.locator("[data-sign-off-over=signed]")).toBeVisible();
	expect((await plain.goto("/sign-off/not-a-link"))?.status()).toBe(410);
	await expect(plain.getByRole("heading", { level: 1 })).toHaveText("This link has ended");
});
