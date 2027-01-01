import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Work graded by a person, the whole round. A course with one `hand_in`
 * activity, made through Monopane's API. A learner, in a browser with
 * JavaScript off, hands in text and a PDF (an SVG is refused in words first),
 * hands in again, and reads their file through the site; an admin signed in
 * at /admin grades it not passed from Grading (a grade with no feedback is
 * refused, and a second grade from another tab is said in words); the
 * learner reads the feedback as text and hands in again; the admin passes
 * it, and the course is complete.
 *
 * Files need Monopane's file storage. Without the API settings and an admin
 * to sign in as, the test skips itself, unless HAND_IN_TEST=required (CI).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

// A PDF of one page, and an SVG, which Monopane never keeps.
const PDF = Buffer.from(
	"%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
);
const SVG = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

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

/** A learner in a browser without JavaScript, signed in and enrolled, on the lesson. */
async function learner(browser: Browser, name: string, slug: string): Promise<Page> {
	const context = await browser.newContext({ javaScriptEnabled: false });
	const page = await context.newPage();
	await page.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await page.getByLabel("Your name").fill(name);
	await page
		.getByLabel("Email address")
		.fill(`${name.toLowerCase().replace(/\W+/g, "-")}@example.dev`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	return page;
}

/** Hands in from the lesson: the text, and files when given. */
async function handIn(
	page: Page,
	text: string,
	files: { name: string; mimeType: string; buffer: Buffer }[] = [],
) {
	const form = page.locator("[data-hand-in-form]");
	await form.getByLabel("Your answer").fill(text);
	if (files.length > 0) await form.getByLabel("Files").setInputFiles(files);
	await form.locator("[data-hand-in-submit]").click();
}

test("a learner hands in, an admin grades it from Grading, and a pass completes the course", async ({
	browser,
	page: admin,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(
		!configured && process.env.HAND_IN_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and an admin to sign in as",
	);
	expect(configured, "HAND_IN_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(180_000);

	const stamp = Date.now();
	const slug = `hand-in-${stamp}`;
	const course = await api("POST", "/courses", { title: `Interviews ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "Your plan", position: 0, moduleId: null });
	const activity = await api("POST", `${lessons}/${lesson.id}/activities`, {
		title: "Your interview plan",
		type: "hand_in",
		config: {
			instructions: "Write who you will interview, and **three questions**.",
			maxScore: 10,
			passMark: 7,
		},
	});
	await api("PATCH", `${lessons}/${lesson.id}/activities/${activity.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const name = `Ada Hand-in ${stamp}`;
	const user = await learner(browser, name, slug);
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lesson.id}(\\?enrolled=1)?$`));
	const work = user.locator("[data-activity=hand_in]");
	await expect(work.locator("strong")).toHaveText("three questions");
	await expect(work.locator("[data-state]")).toHaveText("Not handed in");

	// An SVG is refused in words, and nothing is handed in.
	await handIn(user, "Five customers.", [
		{ name: "drawing.svg", mimeType: "image/svg+xml", buffer: SVG },
	]);
	await expect(work.getByRole("alert")).toContainText("drawing.svg cannot be handed in");
	await expect(work.locator("[data-state]")).toHaveText("Not handed in");
	await expect(work.getByLabel("Your answer")).toHaveValue("Five customers.");

	// Text and a PDF: waiting, with both.
	await handIn(user, "First plan: <b>two</b> customers.", [
		{ name: "plan.pdf", mimeType: "application/pdf", buffer: PDF },
	]);
	await expect(work.locator("[data-state]")).toHaveText("Waiting to be graded");
	await expect(work.locator("[data-hand-in-waiting]")).toContainText("Waiting to be graded");
	await expect(work.locator("[data-hand-in-text]")).toHaveText("First plan: <b>two</b> customers.");
	const file = work.locator("[data-hand-in-file]");
	await expect(file).toHaveText("plan.pdf");

	// The file opens for them through the site, and for nobody else.
	const href = (await file.getAttribute("href")) ?? "";
	const opened = await user.request.get(href, { maxRedirects: 0 });
	expect(opened.status()).toBe(302);
	expect(opened.headers().location).toContain("/hand-in-files/");
	const someoneElse = await learner(browser, `Bo Other ${stamp}`, slug);
	expect((await someoneElse.request.get(href, { maxRedirects: 0 })).status()).toBe(404);
	await someoneElse.context().close();

	// Handing in again replaces what waits.
	await handIn(user, "Second plan: two customers and a partner.");
	await expect(work.locator("[data-hand-in-text]")).toHaveText(
		"Second plan: two customers and a partner.",
	);
	const earlier = work.locator("[data-hand-in-earlier]");
	await earlier.locator("summary").click();
	await expect(earlier.locator("[data-hand-in-entry=replaced]")).toContainText("First plan");

	// --- The admin grades it from Grading ----------------------------------------
	await admin.goto("/admin");
	await admin.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await admin.getByLabel("Email", { exact: true }).fill(EMAIL);
	await admin.getByLabel("Password").fill(PASSWORD);
	await admin.getByRole("button", { name: "Sign in", exact: true }).click();
	await admin.getByRole("button", { name: "Allow" }).click();
	await expect(admin).toHaveURL(/\/admin$/);
	await expect(admin.locator("[data-admin-waiting]")).toContainText("to be graded");
	// The menu is drawn twice (a column, and a drawer for a narrow window): the shown one has the count.
	await expect(admin.locator("[data-admin-nav-count]").filter({ visible: true })).toHaveCount(1);
	await admin
		.getByRole("navigation", { name: "Admin" })
		.getByRole("link", { name: /^Grading/ })
		.click();
	await expect(admin).toHaveURL(/\/admin\/grading$/);
	const row = admin.locator("[data-grading-row]").filter({ hasText: name });
	await expect(row).toHaveCount(1);
	await expect(row).toContainText("1st try");
	// The activity names no reviewer: it is nobody's in "For you".
	await admin.goto("/admin/grading?for=me");
	await expect(admin.locator("[data-grading-row]").filter({ hasText: name })).toHaveCount(0);
	await admin.goto("/admin/grading");
	await row.getByRole("link", { name }).click();
	await expect(admin.getByRole("heading", { level: 1 })).toHaveText("Your interview plan");
	await expect(admin.locator("[data-grading-text]")).toHaveText(
		"Second plan: two customers and a partner.",
	);
	const gradingUrl = admin.url();

	// A grade without feedback is refused on the page.
	const form = admin.locator("[data-grading-form] form");
	await form.evaluate((element) => {
		(element as HTMLFormElement).noValidate = true;
	});
	await form.getByLabel("Points, out of 10").fill("5");
	await form.getByRole("button", { name: "Grade and send feedback" }).click();
	await expect(admin.locator("[data-admin-error]")).toContainText("Write the feedback");

	// Another tab has the form open while this one grades.
	const other = await admin.context().newPage();
	await other.goto(gradingUrl);
	await form.getByLabel("Points, out of 10").fill("5");
	await form.getByLabel("Feedback").fill("Two people is a start. Say <b>when</b> you will ask.");
	await form.getByRole("button", { name: "Grade and send feedback" }).click();
	await expect(admin.locator("[data-admin-done]")).toContainText("Graded");
	await expect(admin.locator("[data-grading-grade]")).toContainText("5 of 10 points");
	await expect(admin.locator("[data-grading-form]")).toHaveCount(0);
	const late = other.locator("[data-grading-form] form");
	await late.getByLabel("Points, out of 10").fill("9");
	await late.getByLabel("Feedback").fill("Looks good.");
	await late.getByRole("button", { name: "Grade and send feedback" }).click();
	await expect(other.locator("[data-admin-error]")).toContainText("Someone graded this work");
	await other.close();

	// --- The learner reads the feedback, as text, and hands in again -------------
	await user.reload();
	await expect(work.locator("[data-state]")).toHaveText("Not passed yet");
	await expect(work.locator("[data-hand-in-latest=not_passed]")).toContainText("5 of 10 points");
	await expect(work.getByLabel("Your answer")).not.toHaveValue("");
	await expect(work.locator("[data-hand-in-feedback]")).toContainText(
		"Say <b>when</b> you will ask.",
	);
	await handIn(user, "Third plan: five customers, asked on Tuesday.");
	await expect(work.locator("[data-state]")).toHaveText("Waiting to be graded");

	// The newer work waits in the queue as their second try.
	await admin.goto("/admin/grading");
	await expect(row).toContainText("2nd try");
	await row.getByRole("link", { name }).click();
	await expect(admin.locator("[data-grading-text]")).toHaveText(
		"Third plan: five customers, asked on Tuesday.",
	);
	const passForm = admin.locator("[data-grading-form] form");
	await passForm.getByLabel("Points, out of 10").fill("8");
	await passForm.getByLabel("Feedback").fill("Clear and specific.");
	await passForm.getByLabel("Headline").fill("Ready to run");
	await passForm.getByRole("button", { name: "Grade and send feedback" }).click();
	await expect(admin.locator("[data-admin-done]")).toContainText("Graded");
	// The person's page lists their hand-ins: the replaced one, the one not passed, the pass.
	await admin.getByRole("link", { name }).first().click();
	await expect(admin.locator("[data-admin-person-hand-in]")).toHaveCount(3);
	await expect(admin.locator("[data-admin-person-hand-in=passed]")).toContainText("2nd try");

	// --- Passed: the activity and the course are complete ------------------------
	await user.reload();
	await expect(work.locator("[data-state]")).toHaveText("Passed");
	await expect(work.locator("[data-hand-in-headline]")).toHaveText("Ready to run");
	await expect(work.locator("[data-hand-in-form]")).toHaveCount(0);
	await expect(user.locator("[data-course-complete]")).toBeVisible();

	// --- Work graded by a scoring guide is not graded here -----------------------
	const guide = await api("POST", "/scoring-guides", {
		title: `Plan ${stamp}`,
		passMark: 50,
		criteria: [{ id: "who", label: "Says who to interview", graderNote: "At least three people" }],
	});
	await api("POST", `/scoring-guides/${guide.id}/publish`);
	const activities = `${lessons}/${lesson.id}/activities`;
	const guided = await api("POST", activities, {
		title: "Your next plan",
		type: "hand_in",
		config: { instructions: "Write the next one.", scoringGuideId: guide.id },
	});
	// Its settings saved from the form keep the guide, which the form only names.
	await admin.goto(`/admin/courses/${course.id}/lessons/${lesson.id}/activities/${guided.id}`);
	await expect(admin.locator("[data-hand-in-guide]")).toBeVisible();
	await expect(admin.getByLabel("Pass mark")).toHaveCount(0);
	await admin.getByLabel("Title").fill("Your second plan");
	await admin.getByRole("button", { name: /^Save hand-in/i }).click();
	await expect(admin.locator("[data-admin-done]")).toBeVisible();
	const saved = await api("GET", `${activities}/${guided.id}`);
	expect(saved).toMatchObject({
		title: "Your second plan",
		config: { scoringGuideId: guide.id },
	});
	await api("PATCH", `${activities}/${guided.id}`, { status: "published" });
	const enrollments = (await api("GET", `/courses/${course.id}/enrollments`)) as unknown as {
		data: { id: string; userId: string }[];
	};
	const own = enrollments.data[0];
	const waiting = await api("POST", `/enrollments/${own?.id}/activities/${guided.id}/hand-ins`, {
		text: "Four customers, on Monday.",
	});
	await admin.goto(`/admin/grading/${own?.id}/${waiting.id}`);
	await expect(admin.locator("[data-grading-text]")).toHaveText("Four customers, on Monday.");
	await expect(admin.locator("[data-grading-guide]")).toContainText("graded by a scoring guide");
	await expect(admin.locator("[data-grading-form]")).toHaveCount(0);
	await user.context().close();
});
