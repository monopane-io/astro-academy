import { expect, test } from "@playwright/test";
import { gradeTriage, reportResult } from "../../seed/practice-grader.mjs";

/**
 * A practice task. A course with one `practice` activity, made through
 * Monopane's API. The user opens the lesson and finds the link that starts
 * the task; the project's backend (here the sample grader in
 * seed/practice-grader.mjs, run by this test with the setup key) grades two
 * attempts and reports them; the lesson shows each result. The task's own
 * page is the project's and is not part of this site, so the test reads the
 * link instead of following it.
 *
 * Without the API settings the test skips itself, unless
 * PRACTICE_TEST=required (CI: scripts/starter-local-api.sh says how).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const TASK = "https://tasks.example.com/triage?level=1";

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

test("a user starts a practice task, and the lesson shows each result the backend reports", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && process.env.PRACTICE_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "PRACTICE_TEST=required, but the settings above are missing").toBe(true);

	const slug = `practice-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Practice ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "Triage", position: 0, moduleId: null });
	const practice = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Triage a ticket",
		type: "practice",
		config: { url: TASK, description: "Find who is on call and propose a day." },
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${practice.id}`, { status: "published" });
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

	// Before any result: the link that starts the task, and no "Mark as done".
	const activity = user.locator("[data-activity=practice]");
	await expect(activity).toContainText("Find who is on call and propose a day.");
	await expect(activity.locator("[data-state]")).toHaveText("Not done");
	await expect(activity.getByRole("button", { name: /Mark as/ })).toHaveCount(0);
	const start = activity.getByRole("link", { name: "Start the task" });
	const href = new URL((await start.getAttribute("href")) ?? "");
	expect(href.origin + href.pathname).toBe("https://tasks.example.com/triage");
	expect(href.searchParams.get("level")).toBe("1");
	expect(href.searchParams.get("monopane_activity")).toBe(practice.id);
	const enrollmentId = href.searchParams.get("monopane_enrollment") ?? "";
	expect(enrollmentId).toMatch(/^enr_/);
	const back = href.searchParams.get("monopane_return") ?? "";
	expect(back).toBe(`${new URL(user.url()).origin}/courses/${slug}/${lesson.id}#${practice.id}`);

	// A form sent by hand, as "Mark as done" would send it, does not mark it done.
	await user.evaluate(async (activityId) => {
		const body = new FormData();
		body.set("activityId", activityId);
		await fetch(location.pathname, { method: "POST", body });
	}, practice.id);
	await user.reload();
	await expect(activity.locator("[data-state]")).toHaveText("Not done");

	// The project's backend checks the enrollment is this person's, grades the
	// first attempt and reports it; the person comes back to the lesson.
	const enrollment = await api("GET", `/enrollments/${enrollmentId}`);
	expect(enrollment.courseId).toBe(course.id);
	await reportResult({
		apiUrl: API,
		apiKey: KEY,
		projectId: PROJECT,
		enrollmentId,
		activityId: practice.id,
		result: gradeTriage({ owner: "Sam", date: "Tuesday" }),
	});
	// (The test is still on the lesson, so going back only moves to the anchor: reload.)
	await user.goto(back);
	await user.reload();
	await expect(activity.locator("[data-state]")).toHaveText("Not done");
	await expect(activity).toContainText("Attempt 1");
	await expect(activity.getByRole("status")).toContainText("Some answers need another look.");
	await expect(activity.getByRole("status")).toContainText("Score: 50%");
	const answers = activity.getByRole("list", { name: "Your answers" });
	await expect(answers.locator("[data-practice-field=owner]")).toHaveAttribute(
		"data-field-state",
		"wrong",
	);
	await expect(answers.locator("[data-practice-field=owner]")).toContainText("Wrong");
	await expect(answers.locator("[data-practice-field=owner]")).toContainText("Your answer: Sam");
	await expect(answers.locator("[data-practice-field=date]")).toContainText("Right");
	await expect(activity.getByRole("heading", { name: "Consider for next time" })).toBeVisible();
	await expect(activity).toContainText("Read the roster first");
	await expect(activity.locator("[data-practice-level=research]")).toContainText("Level 3 of 5");
	await expect(activity).toContainText("Worked out by fixed rules.");
	await expect(activity).not.toContainText("Written by AI");
	const again = activity.getByRole("link", { name: "Try again" });
	await expect(again).toHaveAttribute("href", href.toString());

	// A second attempt, graded by a model this time, passes: the task is done.
	await reportResult({
		apiUrl: API,
		apiKey: KEY,
		projectId: PROJECT,
		enrollmentId,
		activityId: practice.id,
		result: {
			...gradeTriage({ owner: "Priya", date: "Tuesday", message: "Priya, can we meet Tuesday?" }),
			generatedBy: "ai",
		},
	});
	await user.reload();
	await expect(activity.locator("[data-state]")).toHaveText("Done");
	await expect(activity).toContainText("Attempt 2");
	await expect(activity.getByRole("status")).toContainText("You found the owner and the day.");
	await expect(activity.getByRole("heading", { name: "What you did well" })).toBeVisible();
	await expect(activity.locator("blockquote")).toHaveText("Priya, can we meet Tuesday?");
	await expect(activity).toContainText("Written by AI and can be wrong.");
	await expect(activity.getByRole("link", { name: "Try again" })).toBeVisible();

	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});
