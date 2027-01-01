import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

/**
 * "Learn with your agent" (#1400) as the person who takes the course sees it:
 * how far they are on the course's page, a lesson's exercises with the line
 * that begins one, the mistake that stays shut until the lesson is done, the
 * quiz their agent is refused and the site gives them, and what they wrote
 * once their agent sent it, and the playbook they write at the end (the job
 * has no model, so its check is refused and nothing can be approved). The agent is this test, at the connector.
 * And its author, who is asked before a new draft replaces what they changed (#1496). What
 * AI drafts is tested from recorded answers (tests/unit/agent-learning.test.ts).
 *
 * Skipped unless the site has TOKEN_SIGN_IN=on (exported from .dev.vars) and
 * the setup key is given, as token-sign-in.spec.ts.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

async function api(method: string, path: string, body?: unknown) {
	const answer = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`);
	return answer.status === 204 ? null : answer.json();
}

/** A tool of the connector, as the person's own agent calls it. */
async function call(token: string, name: string, args: Record<string, unknown>) {
	const answer = await fetch(`${API}/projects/${PROJECT}/learn/mcp`, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({
			jsonrpc: "2.0",
			id: 1,
			method: "tools/call",
			params: { name, arguments: args },
		}),
	});
	return answer.text();
}

test.skip(
	process.env.TOKEN_SIGN_IN !== "on" || !API || !KEY || !PROJECT,
	"Needs TOKEN_SIGN_IN=on, MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
);

test("a person does a lesson's exercises with their agent, and the quiz on the site", async ({
	page,
}) => {
	test.setTimeout(150_000);
	const stamp = Date.now();
	const exercise = {
		fits: true,
		why: "",
		workedCase: null,
		goodAnswer: ["Someone may be on leave"],
		mistake: null,
		correction: null,
	};
	const course = await api("POST", "/courses", {
		title: `Approvals ${stamp}`,
		slug: `approvals-${stamp}`,
	});
	const user = await api("POST", "/users", {
		externalId: `e2e-agent-${stamp}`,
		email: `e2e-agent-${stamp}@example.dev`,
		displayName: "Agent Tester",
	});
	try {
		const lesson = await api("POST", `/courses/${course.id}/lessons`, {
			title: "Stand-ins",
		});
		const activities = `/courses/${course.id}/lessons/${lesson.id}/activities`;
		const reading = await api("POST", activities, {
			title: "Read",
			type: "reading",
			config: { content: "Name a stand-in for each step." },
		});
		const quiz = await api("POST", activities, {
			title: "Check",
			type: "quiz",
			config: {
				passingThreshold: 1,
				questions: [
					{
						id: "q1",
						type: "multiple_choice",
						text: "Does each step need a stand-in?",
						options: ["Yes", "No"],
						correctAnswer: "Yes",
					},
				],
			},
		});
		for (const path of [
			`${activities}/${reading.id}`,
			`${activities}/${quiz.id}`,
			`/courses/${course.id}/lessons/${lesson.id}`,
			`/courses/${course.id}`,
		]) {
			await api("PATCH", path, { status: "published" });
		}
		const learning = await api("PATCH", `/courses/${course.id}/agent-learning`, {
			enabled: true,
			exercises: [
				{
					...exercise,
					lessonId: lesson.id,
					objective: "Explain stand-ins",
					kind: "explain",
					task: "Explain why each step needs a stand-in.",
				},
				{
					...exercise,
					lessonId: lesson.id,
					objective: "Review a flow",
					kind: "catch_mistake",
					task: "Say what is wrong with this flow.",
					workedCase: "One person approves it, alone.",
					mistake: "alone",
					correction: "Name a stand-in.",
				},
			],
		});
		await api("POST", `/courses/${course.id}/agent-learning/approve`, {
			updatedAt: learning.updatedAt,
		});
		const enrollment = await api("POST", `/courses/${course.id}/enrollments`, {
			userId: user.id,
		});

		const { token } = await api("POST", `/users/${user.id}/token`, { expiresIn: 600 });
		await page.request.post("/auth/token", { form: { token }, maxRedirects: 0 });

		// The site may take a minute to notice a course just made.
		const step = page.locator("[data-agent-step]");
		await expect(async () => {
			await page.goto(`/courses/${course.slug}`);
			await expect(step).toContainText("0 of 2 exercises done", { timeout: 2000 });
		}).toPass({ timeout: 75_000 });
		await expect(step.locator("[data-agent-privacy]")).toContainText("shows it to you only");
		await expect(step.locator("[data-agent-connect]")).toHaveAttribute(
			"href",
			"/my-learning/agent",
		);

		await page.goto(`/courses/${course.slug}/${lesson.id}`);
		const [first, second] = [
			step.locator("[data-agent-exercise]").first(),
			step.locator("[data-agent-exercise]").nth(1),
		];
		await expect(first).toContainText("Explain why each step needs a stand-in.");
		await expect(first).toContainText("Let’s do the exercise “Explain stand-ins”");
		await expect(first.getByRole("button", { name: "Copy" })).toBeVisible();
		await expect(second).toContainText("opens once you have done this lesson");
		await expect(second).not.toContainText("what is wrong");
		await expect(step).not.toContainText("Someone may be on leave");
		// The quiz is the person's here, and never their agent's.
		await expect(page.getByText("Does each step need a stand-in?")).toBeVisible();
		const refused = await call(token, "read_activity", {
			course: course.id,
			lesson_id: lesson.id,
			activity_id: quiz.id,
		});
		expect(refused).not.toContain("Does each step need a stand-in?");

		const { violations } = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
		expect(violations.map(({ id }) => id)).toEqual([]);

		const { exercises } = await api("GET", `/enrollments/${enrollment.id}/agent-exercises`);
		await call(token, "send_exercise_answer", {
			course: course.id,
			exercise_id: exercises[0].id,
			answer: "Because the approver could be away for a week.",
		});
		await page.reload();
		await expect(first).toHaveAttribute("data-state", "done");
		await first.getByText("What you wrote").click();
		await expect(first).toContainText("the approver could be away for a week");
		await expect(first).toContainText("Someone may be on leave");
		await expect(step.locator("[data-agent-connect]")).toHaveCount(0);

		// The course done, by the project's own key: its playbook opens.
		await api("POST", `/enrollments/${enrollment.id}/progress`, {
			activityId: reading.id,
			status: "completed",
		});
		await api("POST", `/enrollments/${enrollment.id}/submissions`, {
			activityId: quiz.id,
			answers: [{ questionId: "q1", type: "multiple_choice", answer: "Yes" }],
		});
		await page.goto(`/courses/${course.slug}`);
		await page.locator("[data-agent-playbook]").click();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Your playbook");
		const box = page.getByLabel("Playbook", { exact: true });
		await expect(box).toHaveValue(/## Explain stand-ins\n\nBecause the approver could be away/);
		await box.fill("Name a stand-in for each step, and ask me when there is none.");
		await page.getByRole("button", { name: "Check it" }).click();
		await expect(page.getByRole("alert")).toContainText("could not be checked just now");
		await expect(page.getByRole("button", { name: "Approve it" })).toHaveCount(0);
		await page.goto(`/courses/${course.slug}/playbook`);
		await expect(box).toHaveValue(/ask me when there is none/);
		expect((await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze()).violations).toEqual([]);
		// Its agent is told where it is written, and nothing of it.
		const told = await call(token, "get_playbook", { course: course.id });
		expect(told).toContain("They have none yet");
		expect(told).not.toContain("stand-in for each step");
		const file = await page.request.get(`/courses/${course.slug}/playbook.zip`);
		expect(file.headers()["content-type"]).toContain("text/html");
	} finally {
		await api("DELETE", `/users/${user.id}`);
		await api("DELETE", `/courses/${course.id}`);
	}
});

test("an author is asked before a new draft replaces the exercises they changed", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const stamp = Date.now();
	const course = await api("POST", "/courses", {
		title: `Drafts ${stamp}`,
		slug: `drafts-${stamp}`,
		objectives: ["Explain stand-ins"],
	});
	try {
		await page.goto("/admin");
		await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
		await page.getByLabel("Email", { exact: true }).fill(EMAIL);
		await page.getByLabel("Password").fill(PASSWORD);
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await page.getByRole("button", { name: "Allow" }).click();
		await expect(page).toHaveURL(/\/admin$/);

		// Nothing to lose yet: the first draft is one press, with no question.
		const tab = `/admin/courses/${course.id}/agent`;
		const question = page.getByRole("alertdialog", { name: "Draft the exercises again?" });
		await page.goto(tab);
		await page.getByRole("button", { name: "Draft the exercises" }).click();
		await expect(page.locator("[data-admin-error]")).toBeVisible();
		await expect(question).toHaveCount(0);

		await api("PATCH", `/courses/${course.id}/agent-learning`, {
			exercises: [
				{
					objective: "Explain stand-ins",
					lessonId: null,
					fits: true,
					why: "",
					kind: "explain",
					task: "As it was drafted.",
					workedCase: null,
					goodAnswer: [],
					mistake: null,
					correction: null,
				},
			],
		});
		await page.goto(tab);
		const exercise = page.locator("[data-agent-exercise]").first();
		const task = exercise.getByLabel("What the person is asked to do");
		await exercise.locator("summary").click();
		await task.fill("As its author changed it.");
		await exercise.getByRole("button", { name: "Save exercise" }).click();
		await expect(page.locator("[data-admin-done]")).toContainText("Exercise saved");

		const again = page.getByRole("button", { name: "Draft them again" });
		await again.click();
		await expect(question).toContainText("with every change made to them");
		await expect(question).toContainText("What people have now stays until you approve");
		await question.getByRole("button", { name: "Cancel" }).click();
		await expect(question).toBeHidden();
		await expect(again).toBeFocused();
		await page.goto(tab);
		await expect(task).toHaveValue("As its author changed it.");

		// Its yes asks for the draft, which the job has no model for: nothing is replaced.
		await again.click();
		await question.getByRole("button", { name: "Draft them again" }).click();
		await expect(page.locator("[data-admin-error]")).toBeVisible();
		await expect(task).toHaveValue("As its author changed it.");
	} finally {
		await api("DELETE", `/courses/${course.id}`);
	}
});
