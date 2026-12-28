import { readFile } from "node:fs/promises";
import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";

/**
 * The survey after a course, against a real Monopane API: a course asks its
 * own questions; two people complete it and answer on the completion page
 * (the second sees "Rate this course" on My learning first); an answer
 * cannot be sent twice; and the admin reads the results, with what people
 * wrote, under Reports, Course feedback, and downloads the CSV.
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
const SLUG = `surveyed-course-${stamp}`;
const TITLE = `Course with a survey ${stamp}`;
const COURSE = `/courses/${SLUG}`;
const PEOPLE = [
	{
		name: "Ada Lovelace",
		email: `ada-survey-${stamp}@example.com`,
		rating: "5",
		words: "More examples, please.",
	},
	{
		name: "Alan Turing",
		email: `alan-survey-${stamp}@example.com`,
		rating: "4",
		words: "Shorter readings.",
	},
];

let ready = false;
let courseId = "";

async function api(request: APIRequestContext, method: string, path: string, data?: unknown) {
	const response = await request.fetch(`${API_URL}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${SETUP_KEY}`, "Content-Type": "application/json" },
		data: data === undefined ? undefined : JSON.stringify(data),
	});
	const body = await response.json().catch(() => null);
	return { status: response.status(), body };
}

async function freshPage(browser: Browser): Promise<Page> {
	return (await browser.newContext()).newPage();
}

/** A person signs in (demo sign-in) on the course page, enrols and completes its one reading. */
async function complete(page: Page, person: { name: string; email: string }) {
	// The site remembers its published courses for a while: a course made a moment ago shows once it looks again.
	await expect(async () => {
		await page.goto(COURSE);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE, { timeout: 2_000 });
	}).toPass({ timeout: 90_000 });
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	await page.getByLabel("Your name").fill(person.name);
	await page.getByLabel("Email address").fill(person.email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${COURSE}$`));
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await page.getByRole("button", { name: "Mark as read" }).click();
	await expect(page.locator("[data-course-complete]")).toBeVisible();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
	if (!SETUP_KEY || !PROJECT || !EMAIL || !PASSWORD) {
		if (process.env.CI) throw new Error("The setup key, project or admin to sign in as is not set");
		return;
	}
	const course = await api(request, "POST", "/courses", { title: TITLE, slug: SLUG });
	expect(course.status, JSON.stringify(course.body)).toBe(201);
	courseId = course.body.id;
	const lesson = await api(request, "POST", `/courses/${courseId}/lessons`, { title: "One" });
	const lessonPath = `/courses/${courseId}/lessons/${lesson.body.id}`;
	const activity = await api(request, "POST", `${lessonPath}/activities`, {
		type: "reading",
		title: "Read this",
		config: { content: "The whole course." },
	});
	const published = { status: "published" };
	await api(request, "PATCH", `${lessonPath}/activities/${activity.body.id}`, published);
	await api(request, "PATCH", lessonPath, published);
	expect((await api(request, "PATCH", `/courses/${courseId}`, published)).status).toBe(200);
	const survey = await api(request, "PUT", `/courses/${courseId}/survey`, {
		mode: "own",
		questions: [
			{ id: "rating", type: "rating", text: "How would you rate this course?" },
			{ id: "better", type: "text", text: "What would make it better?", required: true },
		],
	});
	expect(survey.status, JSON.stringify(survey.body)).toBe(200);
	ready = true;
});

test("two people answer the survey once they complete the course", async ({ browser }) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	for (const [index, person] of PEOPLE.entries()) {
		const page = await freshPage(browser);
		await complete(page, person);
		if (index === 1) {
			// My learning offers the survey beside the completed course, once the
			// site's list of courses has the one made a moment ago.
			const rate = page.locator("[data-completed]").getByRole("link", { name: "Rate this course" });
			await expect(async () => {
				await page.goto("/my-learning");
				await expect(rate).toBeVisible({ timeout: 2_000 });
			}).toPass({ timeout: 90_000 });
			await rate.click();
		} else {
			await page.getByRole("link", { name: "See your certificate" }).click();
		}
		await expect(page).toHaveURL(new RegExp(`${COURSE}/complete`));
		const survey = page.locator("[data-survey]");
		await expect(survey.locator("[data-survey-anonymity]")).toHaveText(/kept without your name/);

		// A required question left out is asked for again, with what was chosen kept.
		await survey.getByRole("radio", { name: `${person.rating} out of 5` }).check();
		await survey.getByRole("button", { name: "Send your answers" }).click();
		await expect(survey.locator("[data-survey-error]")).toBeVisible();
		await expect(survey.getByRole("radio", { name: `${person.rating} out of 5` })).toBeChecked();

		await survey.getByRole("textbox", { name: "What would make it better?" }).fill(person.words);
		await survey.getByRole("button", { name: "Send your answers" }).click();
		await expect(survey.locator("[data-survey-thanks]")).toContainText("Thank you");
		// Anonymous: nothing to change, and no second answer.
		await expect(survey.getByRole("link", { name: "Change your answers" })).toHaveCount(0);
		await page.goto("/my-learning");
		await expect(page.getByRole("link", { name: "Rate this course" })).toHaveCount(0);
		await page.context().close();
	}
});

test("the admin reads the feedback, and the CSV holds every answer", async ({ page, request }) => {
	test.skip(!ready, "No setup key, project or admin to sign in as");
	// A third answer, through the API, so the course's results show (three or more).
	const third = await api(request, "POST", "/users", { externalId: `survey-third-${stamp}` });
	const enrollment = await api(request, "POST", `/courses/${courseId}/enrollments`, {
		userId: third.body.id,
	});
	await api(request, "PATCH", `/enrollments/${enrollment.body.id}`, { status: "completed" });
	const answered = await api(request, "PUT", `/enrollments/${enrollment.body.id}/survey-response`, {
		answers: [
			{ questionId: "rating", value: 3 },
			{ questionId: "better", value: "=1+1" },
		],
	});
	expect(answered.status, JSON.stringify(answered.body)).toBe(201);

	const path = "/admin/reports/feedback";
	await page.goto(path);
	await expect(page).toHaveURL(new RegExp(`^${API_URL.replace(/[.]/g, "\\.")}/oauth/authorize`));
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(new RegExp(`${path}$`));

	const row = page.locator(`[data-feedback-course="${TITLE}"]`);
	await expect(row.locator("[data-feedback-count]")).toHaveText("3");
	await expect(row.locator("[data-feedback-average]")).toHaveText("4.0");
	await row.getByRole("link", { name: TITLE }).click();
	await expect(page.locator("[data-feedback-stats]")).toContainText("4.0");
	const written = page.locator("[data-feedback-answer]");
	await expect(written).toHaveCount(3);
	for (const words of [PEOPLE[0].words, PEOPLE[1].words, "=1+1"]) {
		await expect(page.locator("[data-feedback-written]")).toContainText(words);
	}

	const [file] = await Promise.all([
		page.waitForEvent("download"),
		page.locator("[data-feedback-csv]").click(),
	]);
	const text = await readFile(await file.path(), "utf8");
	const lines = text.trim().split("\r\n");
	expect(lines[0]).toBe(
		"response,course_id,course,month,user_id,enrollment_id,question_id,question,kind,answer",
	);
	// Three people, two questions each; anonymous, so no person in any line.
	expect(lines).toHaveLength(7);
	expect(text).toContain("'=1+1");
	expect(text).not.toContain(third.body.id);
	expect(text).not.toContain(enrollment.body.id);
});
