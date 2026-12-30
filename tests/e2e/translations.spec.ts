import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

/**
 * A course's Translations tab, against a real Monopane API: an owner says
 * which language the course is written in, adds French, translates the
 * course, its lesson, a reading and a quiz (a quiz Monopane refuses says
 * why beside the question), previews it in French and publishes it, which
 * is when people reading the course in French get its French words. A
 * change to the reading marks its translation "Changed since translated";
 * unpublishing and deleting the language ask first.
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
const TITLE = `Working safely ${stamp}`;
const FRENCH = `Travailler en sécurité ${stamp}`;

let ready = false;
let courseId = "";
let lessonId = "";
let readingId = "";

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

/** The course's title as the site's key reads it in French. */
async function titleInFrench(request: APIRequestContext) {
	return (await api(request, "GET", `/courses/${courseId}?language=fr`)).title as string;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
	if (!SETUP_KEY || !PROJECT || !EMAIL || !PASSWORD) {
		if (process.env.CI) throw new Error("The setup key, project or admin to sign in as is not set");
		return;
	}
	// A published course that states no language yet.
	courseId = (await api(request, "POST", "/courses", { title: TITLE, slug: `safely-${stamp}` })).id;
	lessonId = (
		await api(request, "POST", `/courses/${courseId}/lessons`, { title: "Before you start" })
	).id;
	const lesson = `/courses/${courseId}/lessons/${lessonId}`;
	readingId = (
		await api(request, "POST", `${lesson}/activities`, {
			type: "reading",
			title: "The rules",
			config: { content: "Wear your helmet." },
		})
	).id;
	await api(request, "POST", `${lesson}/activities`, {
		type: "quiz",
		title: "Check",
		config: {
			passingThreshold: 1,
			questions: [
				{
					id: "q_colour",
					type: "multiple_choice",
					text: "Which colour means stop?",
					options: ["Green", "Red", "Blue"],
					correctAnswer: "Red",
				},
				{ id: "q_word", type: "fill_in_blank", text: "Say hello", acceptedAnswers: ["hello"] },
			],
		},
	});
	await api(request, "POST", `/courses/${courseId}/publish`);
	ready = true;
});

test("an owner translates a course into French, previews it and publishes it", async ({
	page,
	request,
}) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	const tab = `/admin/courses/${courseId}/translations`;
	await signIn(page, tab);

	// The course's own language first.
	await page.getByLabel("Written in").selectOption({ label: "English" });
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("written in English");

	// French, added as a draft: every part is still to translate.
	await page.getByLabel("Language", { exact: true }).selectOption({ label: "French" });
	await page.getByRole("button", { name: "Add language" }).click();
	await expect(page).toHaveURL(new RegExp(`${tab}/fr\\?`));
	await expect(page.locator("[data-language-state]")).toHaveText("Draft");
	const row = (title: string) => page.locator(`[data-translation-part="${title}"]`);
	await expect(row(TITLE).locator("[data-state]")).toHaveAttribute("data-state", "untranslated");

	// Words the form does not show (written by an agent, say) are kept by a save.
	await api(request, "PUT", `/courses/${courseId}/translations/fr`, {
		achievement: { description: "Bravo" },
	});

	// The course, its lesson and the reading, each beside its own words.
	await row(TITLE).getByRole("link").click();
	await expect(page.locator('[data-translation-pair="title"] [data-original]')).toHaveText(TITLE);
	await page.getByLabel("Title in French").fill(FRENCH);
	await page.getByRole("button", { name: "Save translation" }).click();
	await expect(row(TITLE).locator("[data-state]")).toHaveAttribute("data-state", "translated");
	const course = await api(request, "GET", `/courses/${courseId}/translations/fr`);
	expect(course.fields).toMatchObject({ title: FRENCH, achievement: { description: "Bravo" } });

	await row("Before you start").getByRole("link").click();
	await page.getByLabel("Title in French").fill("Avant de commencer");
	await page.getByRole("button", { name: "Save translation" }).click();

	await row("The rules").getByRole("link").click();
	// "Start from the original" fills each empty field with the original's words, to edit.
	await page.getByRole("link", { name: "Start from the original" }).click();
	await expect(page.getByLabel("Title in French")).toHaveValue("The rules");
	await page.getByLabel("Title in French").fill("Les règles");
	const text = page.getByRole("textbox", { name: "Text in French", exact: true });
	// Until the editor is set up, the plain box holds the name, then hides.
	await expect(page.locator("[data-text-editor-toolbar]")).toBeVisible();
	await text.click();
	await page.keyboard.press("ControlOrMeta+A");
	await page.keyboard.type("Portez votre casque.");
	await page.getByRole("button", { name: "Save translation" }).click();
	await expect(row("The rules").locator("[data-state]")).toHaveAttribute(
		"data-state",
		"translated",
	);

	// A quiz keeps its questions and its right answers: two choices alike are refused, beside the question.
	await row("Check").getByRole("link").click();
	const first = page.locator('[data-translation-question="1"]');
	await expect(first.getByText("Choice 2 (right) in English")).toBeVisible();
	await first.getByLabel("Question in French").fill("Quelle couleur veut dire stop ?");
	await first.getByLabel("Choice 1 in French").fill("Vert");
	await first.getByLabel("Choice 2 (right) in French").fill("VERT");
	await first.getByLabel("Choice 3 in French").fill("Bleu");
	const second = page.locator('[data-translation-question="2"]');
	await second.getByLabel("Question in French").fill("Dites bonjour");
	await second.getByLabel("Answers accepted in French").fill("bonjour\nsalut");
	await page.getByRole("button", { name: "Save translation" }).click();
	await expect(first.locator("[data-question-refused]")).toContainText("Two options are the same");
	await expect(second.locator("[data-question-refused]")).toHaveCount(0);
	// What was typed is kept.
	await expect(first.getByLabel("Choice 3 in French")).toHaveValue("Bleu");
	await first.getByLabel("Choice 2 (right) in French").fill("Rouge");
	await page.getByRole("button", { name: "Save translation" }).click();
	await expect(row("Check").locator("[data-state]")).toHaveAttribute("data-state", "translated");

	// The preview shows the draft in French; people reading the course do not yet.
	await page.locator("[data-preview-language]").click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(FRENCH);
	await page.locator("[data-preview-start]").click();
	await expect(page).toHaveURL(/language=fr/);
	await expect(page.getByText("Portez votre casque.")).toBeVisible();
	expect(await titleInFrench(request)).toBe(TITLE);

	// Published: the course is read in French.
	await page.goto(tab);
	const french = page.locator('[data-course-language="fr"]');
	await expect(french).toContainText("4 of 4 parts translated");
	await french.getByLabel("Actions for French", { exact: true }).click();
	await page.getByRole("button", { name: "Publish", exact: true }).click();
	await expect(french.locator("[data-state]")).toHaveText("Published");
	expect(await titleInFrench(request)).toBe(FRENCH);
});

test("a change to the original marks its translation", async ({ page, request }) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	await api(request, "PATCH", `/courses/${courseId}/lessons/${lessonId}/activities/${readingId}`, {
		config: { content: "Wear your helmet and your gloves." },
	});
	await signIn(page, `/admin/courses/${courseId}/translations/fr`);
	const reading = page.locator('[data-translation-part="The rules"] [data-state]');
	await expect(reading).toHaveAttribute("data-state", "changed");
	await expect(reading).toHaveText("Changed since translated");
});

test("unpublishing and deleting a language ask first", async ({ page, request }) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	const tab = `/admin/courses/${courseId}/translations`;
	await signIn(page, tab);
	const french = page.locator('[data-course-language="fr"]');

	await french.getByLabel("Actions for French", { exact: true }).click();
	await page.getByRole("button", { name: "Unpublish", exact: true }).click();
	const unpublish = page.getByRole("alertdialog", { name: "Unpublish French?" });
	await expect(unpublish).toContainText("go back to English");
	await expect(unpublish).not.toContainText("cannot be undone");
	await unpublish.getByRole("button", { name: "Unpublish" }).click();
	await expect(french.locator("[data-state]")).toHaveText("Draft");
	expect(await titleInFrench(request)).toBe(TITLE);

	await french.getByLabel("Actions for French", { exact: true }).click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	const remove = page.getByRole("alertdialog", { name: "Delete French?" });
	await expect(remove).toContainText("cannot be undone");
	await remove.getByRole("button", { name: "Cancel" }).click();
	await expect(french).toBeVisible();
	await french.getByLabel("Actions for French", { exact: true }).click();
	await page.getByRole("button", { name: "Delete", exact: true }).click();
	await remove.getByRole("button", { name: "Delete" }).click();
	await expect(french).toHaveCount(0);
	expect((await api(request, "GET", `/courses/${courseId}/languages/fr`)).data).toEqual([]);
});
