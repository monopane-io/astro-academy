import { expect, test } from "@playwright/test";

/**
 * Reports, Quizzes and packages: two people answer a quiz (through Monopane's
 * API), both get its first question wrong, and the admin opens the quiz's
 * results from the lesson's Results button, where that question says most
 * people get it wrong. Skipped without the API's settings and an admin.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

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

test("a quiz's results show the question everyone got wrong, from the lesson's Results button", async ({
	page,
}) => {
	test.skip(
		!API || !KEY || !PROJECT || !EMAIL || !PASSWORD,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and MONOPANE_ADMIN_*",
	);
	const stamp = Date.now();
	const course = await api("POST", "/courses", {
		title: `Results ${stamp}`,
		slug: `results-${stamp}`,
	});
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "Check", position: 0, moduleId: null });
	const quiz = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Results check",
		type: "quiz",
		config: {
			questions: [
				{
					id: "hard",
					type: "multiple_choice",
					text: "Which planet is largest?",
					options: ["Jupiter", "Mars"],
					correctAnswer: "Jupiter",
				},
				{
					id: "easy",
					type: "fill_in_blank",
					text: "Two and two make ____.",
					acceptedAnswers: ["four", "4"],
				},
			],
		},
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${quiz.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });
	const userIds: string[] = [];
	for (const name of ["Ada", "Grace"]) {
		const user = await api("POST", "/users", {
			externalId: `results-${name}-${stamp}`,
			displayName: `${name} ${stamp}`,
		});
		userIds.push(user.id);
		const enrollment = await api("POST", `/courses/${course.id}/enrollments`, { userId: user.id });
		await api("POST", `/enrollments/${enrollment.id}/submissions`, {
			activityId: quiz.id,
			answers: [
				{ questionId: "hard", type: "multiple_choice", answer: "Mars" },
				{ questionId: "easy", type: "fill_in_blank", answer: "4" },
			],
		});
	}

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);

	await page.goto(`/admin/courses/${course.id}/lessons/${lesson.id}`);
	await page.getByRole("link", { name: "Results of Results check" }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/reports/activities/${quiz.id}$`));
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Results check");
	await expect(page.locator('[data-stat="People"]')).toContainText("2");

	const hard = page.locator("[data-results-question]").nth(0);
	const easy = page.locator("[data-results-question]").nth(1);
	await expect(
		page.getByRole("heading", { name: "Question 1: Which planet is largest?" }),
	).toBeVisible();
	await expect(hard.locator("[data-results-first]")).toHaveText("0% right the first time (0 of 2)");
	await expect(hard.locator("[data-results-note]")).toHaveText("Most people get this wrong.");
	await expect(hard.locator('[data-results-option="Mars"]')).toContainText(
		"2 chose it the first time",
	);
	await expect(hard.locator('[data-results-option="Jupiter"] [data-results-right]')).toHaveText(
		"Right answer",
	);
	await expect(easy.locator("[data-results-note]")).toHaveText("Almost everyone gets this right.");

	await api("DELETE", `/courses/${course.id}`);
	for (const id of userIds) await api("DELETE", `/users/${id}`);
});
