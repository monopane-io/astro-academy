import { expect, test } from "@playwright/test";

/**
 * A quiz that limits attempts, makes the user wait after a failed one and
 * draws its questions from a larger set, and one that allows a single
 * attempt: a course made through Monopane's API, taken in the browser.
 * Without the API's settings the test skips itself, unless QUIZ_TEST=required.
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

const question = (n: number) => ({
	id: `q${n}`,
	type: "multiple_choice",
	text: `Question number ${n}?`,
	options: ["Right", "Wrong"],
	correctAnswer: "Right",
	explanation: `Because of reason ${n}.`,
});

test("a quiz counts attempts, makes the user wait after a fail, draws questions and explains them", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && process.env.QUIZ_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "QUIZ_TEST=required, but the settings above are missing").toBe(true);

	const slug = `quiz-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Quizzes ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, {
		title: "Check yourself",
		position: 0,
		moduleId: null,
	});
	const activities = `${lessons}/${lesson.id}/activities`;
	const pooled = await api("POST", activities, {
		title: "Drawn quiz",
		type: "quiz",
		config: {
			questions: [question(1), question(2), question(3)],
			drawCount: 2,
			maxAttempts: 2,
			cooldownMinutes: 30,
		},
	});
	const single = await api("POST", activities, {
		title: "One try",
		type: "quiz",
		config: { questions: [question(4)], maxAttempts: 1 },
	});
	for (const activity of [pooled, single]) {
		await api("PATCH", `${activities}/${activity.id}`, { status: "published" });
	}
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const context = await browser.newContext();
	const user = await context.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ada Lovelace");
	await user.getByLabel("Email address").fill(`ada-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enrol in this course" }).click();
	await user.getByRole("link", { name: "Start the course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lesson.id}$`));

	// --- The drawn quiz -------------------------------------------------------------
	const drawn = user.locator("[data-activity=quiz]").filter({ hasText: "Drawn quiz" });
	await expect(drawn.locator("[data-quiz-attempts]")).toHaveText("Attempt 1 of 2");
	await expect(drawn.locator("[data-question]")).toHaveCount(2);
	await expect(drawn.locator("[data-explanation]")).toHaveCount(0);
	const served = await drawn.locator("[data-question] legend").allTextContents();

	// Reloading serves the same questions: the attempt stays open until it is sent.
	await user.reload();
	await expect(drawn.locator("[data-question] legend")).toHaveText(served);

	// A failed attempt: each question marked and explained, then a wait.
	for (const fieldset of await drawn.locator("[data-question]").all()) {
		await fieldset.getByLabel("Wrong").check();
	}
	await drawn.getByRole("button", { name: "Submit answers" }).click();
	await expect(drawn.locator("[data-quiz-result=failed]")).toContainText("You scored 0%");
	await expect(drawn.locator("[data-explanation]")).toHaveCount(2);
	await expect(drawn.locator("[data-explanation]").first()).toContainText(/Because of reason \d\./);
	await expect(drawn.locator("[data-quiz-blocked=cooldown]")).toHaveText(
		"You can try again in 30 min.",
	);
	await expect(drawn.getByRole("button", { name: /Submit answers/ })).toHaveCount(0);
	await expect(drawn.getByRole("link", { name: "Try again with new questions" })).toHaveCount(0);

	// Still waiting after a reload; the questions are not shown.
	await user.reload();
	await expect(drawn.locator("[data-quiz-blocked=cooldown]")).toBeVisible();
	await expect(drawn.locator("[data-question]")).toHaveCount(0);

	// The academy gives the attempts back; the quiz can be taken again.
	const enrollments = (await api(
		"GET",
		`/courses/${course.id}/enrollments?limit=100`,
	)) as unknown as {
		data: { id: string }[];
	};
	const enrollmentId = enrollments.data[0]?.id ?? "";
	await api("POST", `/enrollments/${enrollmentId}/activities/${pooled.id}/attempts/reset`);
	await user.reload();
	await expect(drawn.locator("[data-quiz-blocked]")).toHaveCount(0);
	await expect(drawn.locator("[data-quiz-attempts]")).toHaveText("Attempt 1 of 2");
	for (const fieldset of await drawn.locator("[data-question]").all()) {
		await fieldset.getByLabel("Right").check();
	}
	await drawn.getByRole("button", { name: /Submit answers/ }).click();
	await expect(drawn.locator("[data-quiz-result=passed]")).toContainText("You scored 100%");
	await expect(drawn.locator("[data-state]").first()).toHaveText("Passed");
	await expect(drawn.locator("[data-explanation]")).toHaveCount(2);

	// --- The quiz with one attempt ----------------------------------------------------
	const once = user.locator("[data-activity=quiz]").filter({ hasText: "One try" });
	await expect(once.locator("[data-quiz-attempts]")).toHaveText("Attempt 1 of 1");
	await once.getByLabel("Wrong").check();
	await once.getByRole("button", { name: "Submit answers" }).click();
	await expect(once.locator("[data-quiz-result=failed]")).toBeVisible();
	await expect(once.locator("[data-explanation]")).toHaveText(/Because of reason 4\./);
	await expect(once.locator("[data-quiz-blocked=exhausted]")).toHaveText(
		"You have used your one attempt at this quiz.",
	);
	await expect(once.getByRole("button", { name: /Submit answers/ })).toHaveCount(0);
	await user.reload();
	await expect(once.locator("[data-quiz-blocked=exhausted]")).toBeVisible();
	await expect(once.locator("[data-state]").first()).toHaveText("Not passed yet");

	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});
