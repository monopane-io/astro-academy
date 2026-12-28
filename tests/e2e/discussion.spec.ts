import AxeBuilder from "@axe-core/playwright";
import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * A course's discussion, against a real Monopane API. An admin opens the
 * discussion on the course's Details page; two people enrolled in it start a
 * thread on a lesson and reply to it; one reports the other's post; the
 * first sees the reply under My learning; then the admin finds the report
 * first under Learners, Discussions, hides the post and blocks the other
 * person, who can still read but no longer post.
 *
 * Needs the API settings (MONOPANE_API_URL, MONOPANE_SETUP_API_KEY,
 * MONOPANE_PROJECT_ID) and an admin (MONOPANE_ADMIN_EMAIL and
 * MONOPANE_ADMIN_PASSWORD). Without them the test skips itself, but never in
 * CI, where they are given.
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
	return json as Record<string, unknown> & { id: string };
}

/** Someone signed in to the academy and enrolled in the course, on its lesson. */
async function learner(browser: Browser, name: string, courseId: string, lessonHref: string) {
	const email = `${name.toLowerCase()}-${Date.now()}@example.dev`;
	const page = await (await browser.newContext()).newPage();
	await page.goto("/sign-in?next=%2Fmy-learning");
	await page.getByLabel("Your name").fill(name);
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(/\/my-learning$/);
	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	await api("POST", `/courses/${courseId}/enrollments`, { userId: found.data[0]?.id });
	await page.goto(lessonHref);
	return page;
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

test("two people post and reply, one reports, and the team hides the post and blocks someone", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(!configured && !process.env.CI, "Needs the API settings and an admin");
	expect(configured, "In CI the API settings and the admin must be given").toBe(true);
	test.setTimeout(240_000);

	// A published course with one lesson.
	const stamp = Date.now();
	const course = await api("POST", "/courses", {
		title: `Getting started ${stamp}`,
		slug: `discussion-${stamp}`,
	});
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, {
		title: "Your first project",
		position: 0,
		moduleId: null,
	});
	const reading = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Read this",
		type: "reading",
		config: { content: "Make a project first." },
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${reading.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });
	const lessonHref = `/courses/discussion-${stamp}/${lesson.id}`;

	// The admin opens the course's discussion.
	const admin = await (await browser.newContext()).newPage();
	await signInAsAdmin(admin);
	await admin.goto(`/admin/courses/${course.id}/details`);
	const setting = admin.locator("[data-discussion-form]");
	await setting.getByLabel("Open").check();
	await setting.getByRole("button", { name: "Save discussion" }).click();
	await expect(admin.getByText("Discussion saved")).toBeVisible();

	// Ada starts a thread on the lesson; the link in it is a link no search engine follows.
	const ada = await learner(browser, "Ada", course.id, lessonHref);
	const start = ada.locator("[data-start-thread]");
	await start
		.getByLabel("Start a thread about this lesson")
		.fill("Where is my project's ID?\nSee https://example.com/help");
	await start.getByRole("button", { name: "Start a thread" }).click();
	const thread = ada.locator("[data-thread]").first();
	await expect(thread.locator("[data-post-body]").first()).toContainText(
		"Where is my project's ID?",
	);
	await expect(thread.getByRole("link", { name: "https://example.com/help" })).toHaveAttribute(
		"rel",
		"nofollow ugc noopener",
	);

	// Bo replies, and reports Ada's post.
	const bo = await learner(browser, "Bo", course.id, lessonHref);
	const seen = bo.locator("[data-thread]").first();
	await seen.locator("[data-reply-link]").click();
	await seen.getByLabel("Your reply").fill("In the console, under Settings.");
	await seen.getByRole("button", { name: "Reply", exact: true }).click();
	await expect(
		bo.locator("[data-thread]").first().getByText("In the console, under Settings."),
	).toBeVisible();
	await bo.getByLabel("Actions for the post by Ada").first().click();
	await bo.getByRole("link", { name: "Report" }).click();
	await bo.getByLabel("Spam or advertising").check();
	await bo.locator("[data-report-form]").getByRole("button", { name: "Report" }).click();
	await expect(bo.locator("[data-post-reported]").first()).toBeVisible();

	// The discussion, on the lesson and on the course's Discussion page, passes WCAG 2.2 AA.
	const wcag = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
	// Without the toast, which fades as it goes: axe reads its text mid-fade (#893).
	const axe = () =>
		new AxeBuilder({ page: bo })
			.include("[data-discussion]")
			.exclude("[data-discussion-done]")
			.withTags(wcag)
			.analyze();
	expect((await axe()).violations).toEqual([]);
	await bo.goto(`/courses/discussion-${stamp}`);
	await bo.locator("[data-course-discussion]").click();
	await expect(bo.locator("[data-thread]")).toHaveCount(1);
	await expect(bo.locator("[data-thread-lesson]")).toContainText("Your first project");
	expect((await axe()).violations).toEqual([]);

	// Ada sees the reply under My learning.
	await ada.goto("/my-learning");
	await expect(ada.locator("[data-new-replies]")).toContainText(`Bo replied in ${course.title}`);

	// The team: the report first, then hiding the post and blocking Bo.
	await admin.goto("/admin/discussions");
	const reported = admin.locator("[data-admin-post]").first();
	await expect(reported.locator("[data-post-reports]")).toContainText("1 report: spam");
	await reported.getByLabel("Actions for the post by Ada").click();
	await reported.getByRole("button", { name: "Hide the post" }).click();
	await expect(admin.getByText("Post hidden")).toBeVisible();
	await admin.goto("/admin/discussions?show=recent");
	const reply = admin
		.locator("[data-admin-post]", { hasText: "In the console, under Settings." })
		.first();
	await reply.getByLabel("Actions for the post by Bo").click();
	await reply.getByRole("button", { name: "Block Bo from posting" }).click();
	await expect(admin.getByText("Blocked from posting")).toBeVisible();
	await admin.goto("/admin/discussions?show=blocked");
	await expect(admin.locator("[data-blocked]")).toContainText("Bo");

	// Bo still reads, sees Ada's post hidden, and can no longer post.
	await bo.goto(lessonHref);
	await expect(bo.locator("[data-discussion-closed]")).toBeVisible();
	await expect(bo.locator("[data-start-thread]")).toHaveCount(0);
	await expect(bo.locator("[data-post-note]").first()).toHaveText("Hidden by the academy.");
});
