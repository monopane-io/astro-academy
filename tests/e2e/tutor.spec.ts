import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

/**
 * The AI tutor, against a real Monopane API that has no AI model to ask.
 * While it is off, a lesson does not show it, nor the home page its box for a
 * learning plan. An admin turns it on in Settings, Tutor, and gives it an AI
 * budget (through Monopane, as the console would); a signed-in person then
 * finds both. A plan is asked for up to where it needs a model: the question
 * back, and the refusal with the words kept. A question no lesson covers is answered so, and a question
 * of the quiz they have open is refused, neither of which needs a model:
 * typed, among selected words, or sent with Quiz me or Show an example.
 * With JavaScript the answer comes through the stream Monopane writes it in;
 * without, the form is sent as a page. The
 * pages pass axe-core's WCAG 2.2 AA rules. The tutor and the budget are
 * turned off again at the end, so the tests after this one see the academy
 * as before.
 *
 * Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID,
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD; without them the test
 * skips itself, unless TUTOR_TEST=required (the CI's starter job).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const QUESTION = "Which colour is the sky on a clear day in this course?";

async function api(method: string, path: string, body?: unknown, token = KEY) {
	const res = await fetch(
		`${API}${path.startsWith("/auth") ? "" : `/projects/${PROJECT}`}${path}`,
		{
			method,
			headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		},
	);
	const json = res.status === 204 ? null : await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as Record<string, unknown> & { id: string };
}

/** The tutor's monthly AI budget, which only an owner or admin sets, as themselves. */
async function setBudget(tutorMonthlyLimit: number) {
	const { token } = await api("POST", "/auth/login", { email: EMAIL, password: PASSWORD });
	await api("PUT", "/ai/budget", { monthlyLimit: 0, tutorMonthlyLimit }, token as string);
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

/** Settings, Tutor, as an admin would. */
async function setTutor(admin: Page, on: boolean) {
	await admin.goto("/admin/settings/tutor");
	const form = admin.locator("[data-tutor-form]");
	await form
		.getByLabel("Let signed-in people ask the tutor and make learning plans")
		.setChecked(on);
	await form.getByRole("button", { name: "Save" }).click();
	await expect(
		admin.getByText(on ? "Saved: the tutor is on" : "Saved: the tutor is off"),
	).toBeVisible();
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

test("the tutor shows only while on, says what the courses do not cover, and leaves an open quiz alone", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(
		!configured && process.env.TUTOR_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and the admin's sign-in",
	);
	expect(configured, "TUTOR_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	// A course with a reading and a quiz, and a person enrolled in it.
	const stamp = Date.now();
	const slug = `tutor-${stamp}`;
	const course = await api("POST", "/courses", { title: `Tutor ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "The sky", position: 0, moduleId: null });
	const activities = `${lessons}/${lesson.id}/activities`;
	const reading = await api("POST", activities, {
		title: "Read",
		type: "reading",
		position: 0,
		config: { content: "On a clear day the sky is blue." },
	});
	const quiz = await api("POST", activities, {
		title: "Check",
		type: "quiz",
		position: 1,
		config: {
			questions: [
				{
					id: "q1",
					type: "multiple_choice",
					text: QUESTION,
					options: ["Blue", "Green"],
					correctAnswer: "Blue",
				},
			],
		},
	});
	for (const activity of [reading, quiz]) {
		await api("PATCH", `${activities}/${activity.id}`, { status: "published" });
	}
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const context = await browser.newContext();
	const page = await context.newPage();
	const email = `tutor-${stamp}@example.com`;
	await page.goto("/sign-in?next=%2Fmy-learning");
	await page.getByLabel("Your name").fill(`Ada ${stamp}`);
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(/\/my-learning$/);
	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	await api("POST", `/courses/${course.id}/enrollments`, { userId: found.data[0]?.id });

	// Off: neither page shows it. The site keeps the list of published courses
	// a while, and this one was just made.
	const lessonHref = `/courses/${slug}/${lesson.id}`;
	await page.goto("/");
	await expect(page.locator("main")).toBeVisible();
	await expect(page.locator("[data-plan-box]")).toHaveCount(0);
	await expect(async () => {
		await page.goto(lessonHref);
		await expect(page.getByRole("heading", { name: "The sky" })).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 90_000, intervals: [3_000] });
	await expect(page.locator("[data-tutor], [data-tutor-open]")).toHaveCount(0);

	const adminContext = await browser.newContext();
	const admin = await adminContext.newPage();
	await signInAsAdmin(admin);
	await setTutor(admin, true);
	await setBudget(1);
	try {
		// The home page: a tap asks for a course's subject, and the question back
		// is answered by a tap too. Without a model there is no plan, and it says so.
		const noPlan = "No plan could be made just now. Try again in a moment.";
		await page.goto("/");
		const box = page.locator("[data-plan-box]");
		await expect(box.locator("[data-plan-suggestions] button").first()).toBeVisible();
		await passesAxe(page);
		await box.locator("[data-plan-suggestions] button").first().click();
		await expect(page.getByRole("heading", { name: "How well do you know it?" })).toBeVisible();
		await passesAxe(page);
		await page.getByRole("button", { name: "Know the basics" }).click();
		await expect(box.locator("[data-plan-error]")).toHaveText(noPlan);
		// Nothing in the courses has these words: no question first, and they are kept.
		const asking = "What would you like to learn?";
		await box.getByLabel(asking).fill("zebra quokka");
		await box.getByRole("button", { name: "Make a plan" }).click();
		await expect(box.getByLabel(asking)).toHaveValue("zebra quokka");
		await expect(box.locator("[data-plan-error]")).toHaveText(noPlan);
		expect(page.url()).not.toContain("zebra");

		// Beside the lesson, whose quiz is open: its question is not answered,
		// typed, or among words given to be explained.
		await page.goto(lessonHref);
		const panel = page.locator("[data-tutor-panel]");
		await expect(panel).toBeHidden();
		await page.locator("[data-tutor-open]").click();
		await expect(panel).toBeFocused();
		const refused = "That is a question of a quiz you have open";
		const answers = panel.locator("[data-tutor-answer]");
		// About all the courses, a question no lesson covers is answered so, through
		// the stream Monopane writes the answer in.
		const about = panel.getByLabel(/^About this lesson/);
		const ask = panel.getByRole("button", { name: "Ask", exact: true });
		const question = panel.getByLabel("Ask about this lesson");
		await about.uncheck();
		const streamed = page.waitForResponse(
			(reply) =>
				reply.request().method() === "POST" &&
				(reply.headers()["content-type"] ?? "").startsWith("text/event-stream"),
		);
		await question.fill("zebra quokka");
		await ask.click();
		await streamed;
		await expect(answers.last()).toHaveText(
			"I found nothing about that in this site's courses, so I can't answer it here.",
		);
		await expect(panel.locator("[data-tutor-new]")).toBeVisible();

		// The answer is drawn from the stream's text as it comes, before the
		// stream ends: one cut short by an error shows what was written, and
		// says the tutor could not answer, with the question kept in the box.
		const events = [
			'event: text\ndata: {"text":"Written "}\n\n',
			'event: text\ndata: {"text":"so far"}\n\n',
			'event: error\ndata: {"error":{"code":"MODEL_UNAVAILABLE"}}\n\n',
		];
		const here = (url: URL) => url.pathname === lessonHref;
		await page.route(here, (route) =>
			route.request().method() === "POST"
				? route.fulfill({
						headers: {
							"Content-Type": "text/event-stream",
							"X-Tutor-Next": `${lessonHref}?tutor=last#tutor`,
						},
						body: events.join(""),
					})
				: route.fallback(),
		);
		await question.fill("cut short");
		await ask.click();
		await expect(panel.locator("[data-tutor-pending-answer]")).toHaveText("Written so far");
		await expect(panel.locator("[data-tutor-error]")).toHaveText(
			"The tutor could not answer just now. Try again in a moment.",
		);
		await expect(question).toHaveValue("cut short");
		await page.unroute(here);
		await about.check();
		await question.fill(QUESTION);
		await ask.click();
		await expect(answers).toHaveCount(2);
		await expect(answers.last()).toContainText(refused);
		await panel.getByText("Ask about words in the lesson").click();
		await panel.getByLabel("Words from the lesson").fill(QUESTION);
		await panel.getByRole("button", { name: "Explain this" }).click();
		await expect(answers).toHaveCount(3);
		await expect(answers.last()).toContainText(refused);
		// A way to be helped needs the model, which this API has not: it says so.
		await panel.getByRole("button", { name: "Quiz me" }).click();
		await expect(panel.locator("[data-tutor-error]")).toHaveText(
			"The tutor could not answer just now. Try again in a moment.",
		);
		await passesAxe(page);

		// Without JavaScript each form is sent as a page, and the answer is on the
		// next, on the home page and beside a lesson, whose button is then a link.
		const plain = await browser.newContext({
			storageState: await context.storageState(),
			javaScriptEnabled: false,
		});
		const noScript = await plain.newPage();
		await noScript.goto("/");
		await noScript.locator("[data-plan-suggestions] button").first().click();
		await noScript.getByRole("button", { name: "New to it" }).click();
		await expect(noScript.locator("[data-plan-error]")).toHaveText(noPlan);
		await noScript.goto(lessonHref);
		await noScript.getByRole("link", { name: "Tutor", exact: true }).click();
		const beside = noScript.locator("[data-tutor-panel]");
		await beside.getByText("Ask about words in the lesson").click();
		await beside.getByLabel("Words from the lesson").fill(QUESTION);
		await beside.getByRole("button", { name: "Explain this" }).click();
		await expect(beside.locator("[data-tutor-answer]").last()).toContainText(refused);
		await beside.getByRole("link", { name: "Close the tutor" }).click();
		await expect(beside).toBeHidden();
		await plain.close();
	} finally {
		await setTutor(admin, false);
		await setBudget(0);
	}
});
