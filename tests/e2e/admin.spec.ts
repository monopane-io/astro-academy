import { expect, test } from "@playwright/test";
import { serveLtiPlatform } from "../support/lti-platform.mjs";

/**
 * The admin area, against a real Monopane API: someone who runs the project
 * signs in with their Monopane account and sees every course, drafts
 * included. Along the way: the token that lets them never reaches the
 * browser, a form sent from elsewhere is refused, and a visitor who is not
 * signed in sees nothing an admin does.
 *
 * It needs a person to sign in as: MONOPANE_ADMIN_EMAIL and
 * MONOPANE_ADMIN_PASSWORD, someone with access to the project, and the site's
 * address added to the project's sign-in addresses. Without them the test is
 * skipped; everything else still runs.
 */

const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
// Someone with the viewer role (#420): sees the admin area, changes nothing.
const VIEWER_EMAIL = process.env.MONOPANE_VIEWER_EMAIL ?? "";
const VIEWER_PASSWORD = process.env.MONOPANE_VIEWER_PASSWORD ?? "";
// The API itself, to hold the admin area's numbers to Monopane's.
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const API_URL = process.env.MONOPANE_API_URL ?? "https://api.monopane.io";
const DRAFT = "/courses/unpublished-course";

test.describe.configure({ mode: "serial" });

test("nobody reaches the admin area without signing in", async ({ page, request }) => {
	const response = await request.get("/admin", { maxRedirects: 0 });
	expect(response.status()).toBe(302);
	expect(response.headers().location).toBe("/admin/sign-in?next=%2Fadmin");
	expect(response.headers()["cache-control"]).toBe("private, no-store");
	expect(response.headers()["content-security-policy"]).toBe("frame-ancestors 'none'");

	// Signing in is started at Monopane, with PKCE and a state, and this site's own callback.
	const start = await request.get("/admin/sign-in", { maxRedirects: 0 });
	const authorize = new URL(start.headers().location ?? "");
	expect(authorize.origin).toBe(new URL(API_URL).origin);
	expect(authorize.pathname).toBe("/oauth/authorize");
	expect(authorize.searchParams.get("code_challenge_method")).toBe("S256");
	expect(authorize.searchParams.get("state")).toBeTruthy();
	expect(authorize.searchParams.get("redirect_uri")).toMatch(/\/admin\/callback$/);

	// A prefetch (the site prefetches links on hover) starts nothing: its
	// cookie would race the click's and hold the wrong state (#443).
	const prefetched = await request.get("/admin/sign-in", {
		headers: { "Sec-Purpose": "prefetch" },
		maxRedirects: 0,
	});
	expect(prefetched.status()).toBe(204);
	expect(prefetched.headers()["set-cookie"]).toBeUndefined();
	expect(prefetched.headers()["cache-control"]).toContain("no-store");

	// A reply nobody asked for signs nobody in.
	await page.goto("/admin/callback?code=made-up&state=made-up");
	await expect(page.locator("[data-admin-sign-in-failed=expired]")).toBeVisible();
	await page.goto("/admin");
	await expect(page).not.toHaveURL(/\/admin$/);

	// A form sent from another site is refused before anything else happens.
	const forged = await request.post("/admin/sign-out", {
		headers: { Origin: "https://evil.example" },
		maxRedirects: 0,
	});
	expect(forged.status()).toBe(403);
});

test("an admin signs in with Monopane and sees every course, drafts included", async ({
	page,
	context,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");

	const sitePages: string[] = [];
	page.on("response", async (response) => {
		if (new URL(response.url()).origin !== new URL(page.url() || "http://x").origin) return;
		if (!(response.headers()["content-type"] ?? "").includes("text/html")) return;
		const html = await response.text().catch(() => null);
		if (html) sitePages.push(html);
	});

	// --- Sign in at Monopane --------------------------------------------------
	await page.goto("/admin");
	await expect(page).toHaveURL(new RegExp(`^${API_URL.replace(/[.]/g, "\\.")}/oauth/authorize`));
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	// Monopane says which project and which site, and what the site may do.
	const site = new URL(process.env.SITE_URL ?? "http://127.0.0.1:4321").origin;
	await expect(page.getByText(site)).toBeVisible();
	await expect(page.getByText(/^See users, their progress/)).toBeVisible();
	await page.getByRole("button", { name: "Allow" }).click();

	// --- The admin area -------------------------------------------------------
	await expect(page).toHaveURL(/\/admin$/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
	await expect(page.locator("[data-stat='Published courses'] dd").first()).toHaveText(/^\d+$/);
	await expect(page.locator("[data-stat='People']")).toContainText("active this week");
	await page.getByRole("link", { name: "Courses", exact: true }).first().click();
	await expect(page).toHaveURL(/\/admin\/courses$/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Courses");
	await expect(page.locator("[data-admin-summary]")).toHaveText(/^\d+ published, \d+ in draft$/);
	const published = page.locator("[data-admin-course=academy-tour]");
	await expect(published.locator("[data-state]")).toHaveText("Published");
	const draft = page.locator("[data-admin-course=unpublished-course]");
	await expect(draft.locator("[data-state]")).toHaveText("Draft");
	// The search finds a course by a word only in one of its draft lessons, and says which (#604).
	await page.getByRole("searchbox", { name: "Search courses" }).fill("leaves");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/courses\?q=leaves$/);
	await expect(page.locator("[data-admin-course]")).toHaveCount(1);
	await expect(page.locator("[data-admin-course=academy-tour] [data-admin-found-in]")).toHaveText(
		"Found in a lesson: Unpublished lesson (you should never see this)",
	);
	await page.getByRole("link", { name: "Clear", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/courses$/);
	await expect(page.locator("aside [data-admin-time-left]")).toContainText("more minutes");
	// The sidebar says who is signed in.
	await expect(page.locator("aside [data-admin-account]")).toContainText(EMAIL);

	// Signing in again from this browser, while Monopane remembers it, asks for
	// no password. This address was added by hand, so consent is asked for
	// again: only a project's own address or domain is remembered.
	await page.goto("/admin/sign-in?next=%2Fadmin%2Fcourses");
	await expect(page.getByRole("button", { name: "Allow" })).toBeVisible();
	await expect(page.getByLabel("Password")).toHaveCount(0);
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin\/courses$/);

	// --- What the browser holds -----------------------------------------------
	const cookies = await context.cookies();
	const admin = cookies.find((cookie) => /(^|-)admin$/.test(cookie.name));
	expect(admin, "the admin cookie").toBeTruthy();
	expect(admin?.httpOnly).toBe(true);
	expect(admin?.sameSite).toBe("Lax");
	expect(admin?.domain.startsWith(".")).toBe(false);
	// The token is in no cookie as it stands, in no page, and not in the address bar.
	for (const cookie of cookies) expect(cookie.value, cookie.name).not.toMatch(/mpa_/);
	expect(cookies.some((cookie) => cookie.name.includes("admin_start"))).toBe(false);
	await page.reload();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Courses");
	await page.goto("/admin");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Overview");
	expect(sitePages.length).toBeGreaterThan(0);
	for (const html of sitePages) {
		expect(html).not.toMatch(/mpa_[0-9a-f]{8}/);
		expect(html).not.toMatch(/mpk_(live|test)_/);
	}
	expect(await page.evaluate(() => document.cookie)).not.toContain("admin");

	// --- An admin's view does not leak to anyone else ---------------------------
	// The admin has now read the draft through Monopane. A visitor still cannot.
	const stranger = await browser.newContext();
	const visitor = await stranger.newPage();
	expect((await visitor.goto(DRAFT))?.status()).toBe(404);
	await visitor.goto("/");
	await expect(visitor.getByText("Unpublished")).toHaveCount(0);
	expect((await stranger.request.get("/admin", { maxRedirects: 0 })).status()).toBe(302);
	await stranger.close();
	// Being an admin is not being a user: the user pages still ask for sign-in.
	await page.goto("/my-learning");
	await expect(page).toHaveURL(/\/sign-in\?next=/);

	// --- Leave ----------------------------------------------------------------
	await page.goto("/admin");
	const token = admin?.value ?? "";
	await page.getByRole("button", { name: "Leave admin" }).click();
	await expect(page).toHaveURL(/\/$/);
	expect((await context.cookies()).some((cookie) => /(^|-)admin$/.test(cookie.name))).toBe(false);
	// The old cookie is worth nothing now: the token behind it was ended at Monopane.
	const replay = await browser.newContext();
	await replay.addCookies([
		{ name: admin?.name ?? "admin", value: token, url: site, httpOnly: true, sameSite: "Lax" },
	]);
	const replayed = await replay.newPage();
	await replayed.goto("/admin");
	await expect(replayed).not.toHaveURL(/\/admin$/);
	await replay.close();
});

/** Sign in at Monopane from /admin and land back in the admin area. */
async function signInAsAdmin(
	page: import("@playwright/test").Page,
	as: { email: string; password: string } = { email: EMAIL, password: PASSWORD },
) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(as.email);
	await page.getByLabel("Password").fill(as.password);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

test("an admin builds a course in the editor, and a user takes it", async ({ page, browser }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	// The whole life of a course, with a user failing a quiz and the admin
	// giving the attempt back: longer than the default 30 seconds on a busy
	// machine.
	test.setTimeout(120_000);
	const title = `Onboarding ${Date.now()}`;
	const slug = title.toLowerCase().replace(/ /g, "-");
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	/** Open the "Add activity" menu and choose a kind. */
	const addActivity = async (kind: string) => {
		await page.getByText("Add activity", { exact: true }).click();
		await page.getByRole("link", { name: kind, exact: true }).click();
	};
	/** Open the menu of a row and press one of its actions. */
	const rowAction = async (row: string, action: string) => {
		await page.getByLabel(`Actions for ${row}`, { exact: true }).click();
		await page.getByRole("button", { name: action, exact: true }).click();
	};

	await signInAsAdmin(page);

	// --- A new course starts as a draft ---------------------------------------
	await page.getByRole("link", { name: "Create course" }).first().click();
	await expect(heading).toHaveText("New course");
	await page.getByLabel("Course title").fill(title);
	await page.getByLabel("What it covers").fill("Your first week.");
	await page.getByRole("button", { name: "Create course" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
	await expect(heading).toHaveText(title);
	await expect(page.locator("[data-course-state]")).toHaveText("Draft");
	const courseUrl = page.url().split("?")[0] ?? "";

	// --- Its details, on their own page ---------------------------------------
	await page.getByRole("link", { name: "Details", exact: true }).click();
	await expect(page.getByLabel("Address")).toHaveValue(slug);
	await page.getByLabel("Topics").fill("Onboarding, Basics");
	await page.getByLabel("How long it takes, in minutes").fill("15");
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(done).toHaveText("Course saved.");
	await expect(page.getByLabel("Topics")).toHaveValue("Onboarding, Basics");
	// A toast leaves in 200ms or less, and closing it puts focus back where it was.
	// (The last 4% of the toast's animation is its fade, so its seconds times 40 are the milliseconds.)
	const leaveMs = await done.evaluate(
		(el) =>
			Math.max(...getComputedStyle(el).animationDuration.split(",").map(Number.parseFloat)) * 40,
	);
	expect(leaveMs).toBeLessThanOrEqual(200);
	await page.getByLabel("Topics").focus();
	await done.getByRole("button", { name: "Dismiss" }).click();
	await expect(done).toHaveCount(0);
	await expect(page.getByLabel("Topics")).toBeFocused();
	// What Monopane refuses is said, and what was typed is still there.
	await page.getByLabel("Or a link to a picture").evaluate((input: HTMLInputElement) => {
		input.removeAttribute("pattern");
		input.type = "text";
		input.value = "http://example.com/not-https.png";
	});
	await page.getByLabel("Title").fill(`${title}!`);
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(page.locator("[data-admin-error]")).toBeVisible();
	await expect(page.getByLabel("Title")).toHaveValue(`${title}!`);
	await expect(page.getByLabel("Or a link to a picture")).toHaveValue(
		"http://example.com/not-https.png",
	);

	// --- Its badge, a form of its own on the same page -------------------------
	const criteria = page.getByLabel("What a person had to do");
	await criteria.fill("Finish **every** lesson.");
	await page.getByRole("button", { name: "Save badge" }).click();
	await expect(done).toHaveText("Badge saved.");
	await expect(criteria).toHaveValue("Finish **every** lesson.");
	await expect(page.getByLabel("Title")).toHaveValue(title);
	// A refused badge keeps what was typed in it, and the details as stored.
	await page.getByLabel("Badge picture").evaluate((input: HTMLInputElement) => {
		input.removeAttribute("pattern");
		input.type = "text";
		input.value = "http://example.com/badge.png";
	});
	await page.getByRole("button", { name: "Save badge" }).click();
	await expect(page.locator("[data-admin-error]")).toBeVisible();
	await expect(page.getByLabel("Badge picture")).toHaveValue("http://example.com/badge.png");
	await expect(criteria).toHaveValue("Finish **every** lesson.");
	await expect(page.getByLabel("Title")).toHaveValue(title);

	// --- A module and a lesson -------------------------------------------------
	await page.getByRole("link", { name: "Lessons", exact: true }).click();
	await expect(heading).toHaveText(title);
	await page.getByLabel("New module").fill("Week one");
	await page.getByRole("button", { name: "Add module" }).click();
	await expect(done).toHaveText("Module added.");
	await page.getByLabel("New lesson", { exact: true }).fill("Day one");
	await page.getByLabel("Module", { exact: true }).selectOption({ label: "Week one" });
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(page).toHaveURL(/\/lessons\/lsn_/);
	await expect(heading).toHaveText("Day one");
	const lessonUrl = page.url().split("?")[0] ?? "";
	const lessonId = lessonUrl.split("/").pop() ?? "";

	// --- Activities, each made on a page of its own ---------------------------
	// An empty lesson offers the four kinds outright.
	await page.getByRole("link", { name: "Add reading", exact: true }).click();
	await expect(heading).toHaveText("New reading");
	await page.getByLabel("Title").fill("Welcome aboard");
	// Written in Markdown: the visual editor's own test is text-editor.spec.ts.
	await page.getByRole("button", { name: "Plain text" }).click();
	await page.locator("textarea[name=content]").fill("# Hello\n\nThis is **your** first day.");
	await page.getByRole("button", { name: "Add reading" }).click();
	await expect(done).toHaveText("Reading added as a draft.");
	await expect(page).toHaveURL(new RegExp(`${lessonId}\\?done=`));

	await addActivity("Link");
	await page.getByLabel("Title").fill("The handbook");
	await page.getByLabel("Address of the link").fill("https://example.com/handbook");
	await page.getByRole("button", { name: "Add link" }).click();
	await expect(done).toHaveText("Link added as a draft.");

	await addActivity("Quiz");
	await page.getByLabel("Title").fill("Check in");
	await page.getByLabel("Score needed to pass, in percent").fill("100");
	await page.getByLabel("First question", { exact: true }).fill("Which day is this?");
	await page.getByLabel("Choices, one per line").fill("Day one\nDay two");
	// A right answer that is not one of the choices is refused, with the reason,
	// and nothing typed is lost.
	await page.getByLabel("Right answers, one per line").fill("Day three");
	await page.getByRole("button", { name: "Add quiz" }).click();
	await expect(page.locator("[data-admin-error]")).toContainText("is not one of the choices");
	await expect(page.getByLabel("Title")).toHaveValue("Check in");
	await expect(page.getByLabel("Choices, one per line")).toHaveValue("Day one\nDay two");
	await page.getByLabel("Right answers, one per line").fill("Day one");
	await page.getByRole("button", { name: "Add quiz" }).click();
	await expect(done).toHaveText("Quiz added as a draft.");
	// A new quiz stays open, for its other questions.
	await expect(heading).toHaveText("Check in");
	await expect(page.locator("[data-admin-question]")).toHaveCount(1);

	await page.getByRole("link", { name: "Add question" }).click();
	await expect(heading).toHaveText("New question");
	await page.getByLabel("Kind of question").selectOption("fill_in_blank");
	await page.getByLabel("Question", { exact: true }).fill("A course is made of ___.");
	await page.getByLabel("Right answers, one per line").fill("lessons\nlesson");
	await page.getByRole("button", { name: "Add question" }).click();
	await expect(done).toHaveText("Question added.");
	await expect(page.locator("[data-admin-question]")).toHaveCount(2);
	// One attempt only: the admin gives it back further down.
	await page.getByLabel("Attempts allowed").fill("1");
	await page.getByRole("button", { name: "Save quiz" }).click();
	await expect(done).toHaveText("Quiz saved.");
	await expect(page.getByLabel("Attempts allowed")).toHaveValue("1");
	await expect(page.locator("[data-admin-question]")).toHaveCount(2);

	// Edit the reading, and move the link above it.
	await page.getByRole("link", { name: "Day one" }).click();
	await expect(page.locator("[data-admin-activity]")).toHaveCount(3);
	await page.getByRole("link", { name: "Welcome aboard" }).click();
	// The browser remembers the choice of Markdown.
	await expect(page.locator("textarea[name=content]")).toHaveValue(
		"# Hello\n\nThis is **your** first day.",
	);
	await page.getByLabel("Title").fill("Welcome");
	await page.getByRole("button", { name: "Save reading" }).click();
	await expect(done).toHaveText("Reading saved.");
	await rowAction("The handbook", "Move up");
	await expect(done).toHaveText("Activity moved.");
	// The first row's Move up is off for now: still reached, saying why (#1105).
	await page
		.locator("[data-admin-activity]")
		.first()
		.getByLabel(/^Actions for /)
		.click();
	const off = page.getByRole("button", { name: "Move up (it is first)" });
	await off.focus();
	await expect(off).toBeFocused();
	await expect(off).toHaveAttribute("aria-disabled", "true");
	await page.keyboard.press("Escape");
	await expect(page.locator("[data-admin-activity]").first()).toHaveAttribute(
		"data-admin-activity",
		"Link",
	);

	// --- Nothing is visible to a user yet -------------------------------------
	const userContext = await browser.newContext();
	const user = await userContext.newPage();
	expect((await user.goto(`/courses/${slug}`))?.status()).toBe(404);

	// --- Publish everything ---------------------------------------------------
	await page.goto(courseUrl);
	await expect(page.locator("[data-admin-lesson='Day one'] [data-state]")).toHaveText("Draft");
	// Monopane's checks before publishing name each draft and link to it.
	const draftsLeft = page.locator("[data-course-check]").filter({ hasText: "Not published yet" });
	await expect(draftsLeft.filter({ hasText: "Day one" })).toHaveCount(1);
	await expect(draftsLeft.filter({ hasText: "Day one" }).getByRole("link")).toHaveAttribute(
		"href",
		/\/lessons\//,
	);
	// Publishing everything asks first, listing what goes out; Cancel sends nothing.
	const publishAll = page.getByRole("alertdialog", { name: /^Publish everything in / });
	await page.getByRole("button", { name: "Publish everything" }).click();
	await expect(publishAll.locator("[data-publish-list]")).toContainText("Day one (lesson)");
	await publishAll.getByRole("button", { name: "Cancel" }).click();
	await expect(publishAll).toBeHidden();
	await expect(draftsLeft.filter({ hasText: "Day one" })).toHaveCount(1);
	await page.getByRole("button", { name: "Publish everything" }).click();
	await publishAll.getByRole("button", { name: "Publish everything" }).click();
	await expect(done).toHaveText("The course and everything in it is published.");
	await expect(draftsLeft).toHaveCount(0);
	await expect(page.locator("[data-course-state]")).toHaveText("Published");
	await expect(page.locator("[data-admin-lesson='Day one'] [data-state]")).toHaveText("Published");
	await page.getByLabel(/^More actions for /).click();
	await expect(page.getByRole("link", { name: "View on the site" })).toHaveAttribute(
		"href",
		`/courses/${slug}`,
	);
	await page.keyboard.press("Escape");

	// --- A user takes it ------------------------------------------------------
	// Publishing made the site forget what it remembered about courses, so the
	// user sees the course at once (it was "not found" a moment ago).
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Grace Hopper");
	await user.getByLabel("Email address").fill(`grace-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(user.getByRole("heading", { level: 1 })).toHaveText(title);
	await expect(user.getByText("Week one", { exact: true })).toBeVisible();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(user.locator("[data-enrolled]")).toBeVisible();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lessonId}(\\?enrolled=1)?$`));
	// In the order the admin left them: the link, then the reading, then the quiz.
	const types = await user
		.locator("[data-activity]")
		.evaluateAll((items) => items.map((item) => item.getAttribute("data-activity")));
	expect(types).toEqual(["external_link", "reading", "quiz"]);
	await expect(user.locator("[data-activity=reading]")).toContainText("your first day");
	await expect(user.locator("[data-activity=reading] strong")).toHaveText("your");
	const userQuiz = user.locator("[data-activity=quiz]");
	// The one attempt, failed: there is no other until the admin gives it back.
	await expect(userQuiz.locator("[data-quiz-attempts]")).toHaveText("Attempt 1 of 1");
	await userQuiz.getByLabel("Day two").check();
	await userQuiz.getByRole("textbox", { name: /A course is made of/ }).fill("Lessons");
	await userQuiz.getByRole("button", { name: "Submit answers" }).click();
	await expect(userQuiz.locator("[data-quiz-result=failed]")).toBeVisible();
	await expect(userQuiz.locator("[data-quiz-blocked=exhausted]")).toHaveText(
		"You have used your one attempt at this quiz.",
	);
	// The answer keys the admin typed never reach the user's page.
	expect(await user.content()).not.toMatch(/correctAnswer|acceptedAnswers/);
	// A user is offered nothing of the admin's, and cannot give attempts back.
	await expect(user.locator("[data-admin-edit]")).toHaveCount(0);
	expect((await userContext.request.get("/admin/users", { maxRedirects: 0 })).status()).toBe(302);
	const reset = await userContext.request.post("/admin/users/anyone", {
		form: { do: "reset-attempts" },
		maxRedirects: 0,
	});
	expect([302, 403]).toContain(reset.status());

	// --- The admin sees the user and how they are doing -----------------------
	await page.getByRole("link", { name: "People", exact: true }).click();
	await expect(heading).toHaveText("People");
	// Search finds the user by part of their name; a search for nobody says so.
	await page.getByLabel("Search people").fill("no such person");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await expect(page.getByText('Nobody matches "no such person"')).toBeVisible();
	await page.getByLabel("Search people").fill("hopper");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/users\?q=hopper/);
	await expect(page.locator("[data-admin-user]").first()).toContainText("Grace Hopper");
	// Going back from a person by the trail keeps the search.
	await page.locator("[data-admin-user]").first().getByRole("link").first().click();
	await page
		.getByRole("navigation", { name: "Breadcrumb" })
		.getByRole("link", { name: "People", exact: true })
		.click();
	await expect(page).toHaveURL(/\/admin\/users\?q=hopper/);
	// A heading orders the list, and keeps the search.
	await page.getByRole("link", { name: "Person", exact: true }).click();
	await expect(page).toHaveURL(/q=hopper&sort=displayName/);
	await expect(page.getByRole("columnheader", { name: "Person" })).toHaveAttribute(
		"aria-sort",
		"ascending",
	);
	// Back to newest first, where the user who just signed in is at the top.
	await page.getByRole("link", { name: "Joined", exact: true }).click();
	await expect(page.getByRole("columnheader", { name: "Joined" })).toHaveAttribute(
		"aria-sort",
		"descending",
	);
	// Filters narrow the list to a course and an enrolment state, and keep the order.
	await page.getByLabel("Course", { exact: true }).selectOption({ label: title });
	await page.getByLabel("Search people").fill("");
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await expect(page).toHaveURL(/course=crs_/);
	await expect(page.locator("[data-admin-user]").first()).toContainText("Grace Hopper");
	await page.getByLabel("Enrollment", { exact: true }).selectOption({ label: "Completed" });
	await page.getByRole("button", { name: "Search", exact: true }).click();
	await expect(page.getByText("Nobody matches these filters")).toBeVisible();
	await page.getByRole("link", { name: "Clear", exact: true }).click();
	await expect(page.locator("[data-admin-user]").first()).toContainText("Grace Hopper");
	await page.getByRole("link", { name: "Grace Hopper" }).first().click();
	await expect(heading).toHaveText("Grace Hopper");
	const enrollment = page.locator(`[data-admin-enrollment="${title}"]`);
	await expect(enrollment.locator("[data-state]")).toHaveText("In progress");
	await expect(enrollment).toContainText(/0 of \d+/);

	// --- The admin gives the user their attempt back ---------------------------
	const attempts = page.locator('[data-admin-quiz-attempts="Check in"]');
	await expect(attempts.locator("[data-attempts-used]")).toHaveText("1 of 1 used");
	await expect(attempts).toContainText("None left");
	await attempts.getByRole("button", { name: "Reset attempts at Check in" }).click();
	await expect(done).toHaveText("Attempts reset for Check in.");
	await expect(attempts.locator("[data-attempts-used]")).toHaveText("0 of 1 used");
	await expect(attempts.getByRole("button")).toHaveCount(0);
	// The user's next try is the first again, with no wait, and passes.
	await user.reload();
	await expect(userQuiz.locator("[data-quiz-blocked]")).toHaveCount(0);
	await expect(userQuiz.locator("[data-quiz-attempts]")).toHaveText("Attempt 1 of 1");
	await userQuiz.getByLabel("Day one").check();
	await userQuiz.getByRole("textbox", { name: /A course is made of/ }).fill("Lessons");
	await userQuiz.getByRole("button", { name: /Submit answers/ }).click();
	await expect(userQuiz.locator("[data-quiz-result=passed]")).toContainText("You scored 100%");
	await userContext.close();
	await page.reload();
	await expect(enrollment).toContainText(/1 of \d+/);
	await expect(attempts.locator("[data-attempts-used]")).toHaveText("1 of 1 used");
	// A viewer sees the attempts, and is offered no reset: their role cannot give
	// attempts back.
	if (VIEWER_EMAIL && VIEWER_PASSWORD) {
		const viewerContext = await browser.newContext();
		const viewer = await viewerContext.newPage();
		await signInAsAdmin(viewer, { email: VIEWER_EMAIL, password: VIEWER_PASSWORD });
		await viewer.goto(page.url());
		const seen = viewer.locator('[data-admin-quiz-attempts="Check in"]');
		await expect(seen.locator("[data-attempts-used]")).toHaveText("1 of 1 used");
		await expect(seen.getByRole("button")).toHaveCount(0);
		await viewerContext.close();
	}
	await expect(page.locator("[data-admin-activity-feed]")).toContainText(`Enrolled in ${title}`);
	// The enrolments table can be narrowed to a state.
	await page.getByLabel("Status", { exact: true }).selectOption({ label: "Completed" });
	await page.getByRole("button", { name: "Apply", exact: true }).click();
	await expect(page.getByText("No course in this state")).toBeVisible();
	await page.getByRole("link", { name: "Clear", exact: true }).click();
	await expect(enrollment).toBeVisible();
	// Someone who runs the academy can enrol them in more, and end their
	// access (the test of #463 below does both).
	await expect(page.locator("[data-enrol-form]")).toBeVisible();
	await expect(page.getByLabel("More actions for Grace Hopper", { exact: true })).toBeVisible();

	// --- From the user pages, an admin can go straight to editing --------------
	await page.goto(`/courses/${slug}`);
	await page.getByRole("link", { name: "Edit this course" }).click();
	// The client router changes the address once the admin page is rendered,
	// which asks the API for the course and its numbers: slower than the
	// default wait on a busy machine.
	await expect(page).toHaveURL(courseUrl, { timeout: 20_000 });
	await expect(page.locator("[data-course-numbers]")).toHaveAttribute(
		"data-course-numbers",
		"1 enrolled, 0 completed",
	);

	// --- Take it down, then delete it -----------------------------------------
	// Taking it down is in the course's menu, and asks first.
	await page.getByLabel(`More actions for ${title}`, { exact: true }).click();
	await page.getByRole("button", { name: "Move course back to draft", exact: true }).click();
	await page
		.getByRole("alertdialog", { name: `Move ${title} back to draft?` })
		.getByRole("button", { name: "Move back to draft" })
		.click();
	await expect(done).toHaveText("Course moved back to draft.");
	await expect(page.locator("[data-course-state]")).toHaveText("Draft");
	await page.getByRole("link", { name: "Details", exact: true }).click();
	// The page is swapped in place; the menu to press is the new page's.
	await expect(page).toHaveURL(`${courseUrl}/details`);
	// Deleting is the last line of the course's menu. It asks once more, and
	// Cancel leaves everything as it was.
	const confirm = page.getByRole("alertdialog", { name: `Delete ${title}?` });
	const openDelete = async () => {
		await page.getByLabel(`More actions for ${title}`, { exact: true }).click();
		await page.getByRole("button", { name: "Delete course", exact: true }).click();
	};
	await openDelete();
	await confirm.getByRole("button", { name: "Cancel" }).click();
	await expect(confirm).toBeHidden();
	await expect(page).toHaveURL(`${courseUrl}/details`);
	await openDelete();
	await confirm.getByRole("button", { name: "Delete", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/courses\?done=/);
	await expect(done).toHaveText("Course moved to the trash.");
	await expect(page.locator(`[data-admin-course="${slug}"]`)).toHaveCount(0);
	// It waits in the Trash, and comes back from there as it was (#957).
	await page.goto("/admin/trash");
	// The last row's menu is never cut off by its table, at a desktop's width
	// or a phone's, and the "…" shows its name on focus (#1105).
	for (const size of [
		{ width: 1280, height: 720 },
		{ width: 390, height: 844 },
	]) {
		await page.setViewportSize(size);
		const last = page.locator("tbody details[data-menu]").last();
		await last.locator("summary").focus();
		await expect(last.locator("xpath=..").getByText(/^Actions for /)).toBeVisible();
		await last.locator("summary").click();
		const items = last.locator("[data-menu-panel] button");
		await expect(items.first()).toBeVisible();
		// The panel is placed by the toggle event, a task after the click: measure once it is.
		await expect(last.locator("[data-menu-panel]")).toHaveCSS("position", "fixed");
		for (const item of await items.all()) {
			const hit = await item.evaluate((element) => {
				const box = element.getBoundingClientRect();
				const at = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
				return box.top >= 0 && box.bottom <= innerHeight && !!at && element.contains(at);
			});
			expect(hit, `${await item.innerText()} at ${size.width}x${size.height}`).toBe(true);
		}
		await page.keyboard.press("Escape");
	}
	await page.setViewportSize({ width: 1280, height: 720 });
	await page.getByLabel(`Actions for ${title}`, { exact: true }).click();
	await page.getByRole("button", { name: `Restore ${title}`, exact: true }).click();
	await expect(done).toHaveText("Restored.");
	await expect(page.locator(`[data-admin-trash="${title}"]`)).toHaveCount(0);
	await page.goto("/admin/courses");
	await expect(page.locator(`[data-admin-course="${slug}"]`)).toHaveCount(1);
	await page.getByRole("button", { name: "Leave admin" }).click();
});

test("an admin makes a learning path, orders its courses and publishes it", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const title = `Path ${Date.now()}`;
	const slug = title.toLowerCase().replace(/ /g, "-");
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	const rows = page.locator("[data-admin-path-course]");
	const rowAction = async (row: string, action: string) => {
		await page.getByLabel(`Actions for ${row}`, { exact: true }).click();
		await page.getByRole("button", { name: action, exact: true }).click();
	};

	await signInAsAdmin(page);
	await page
		.getByRole("navigation", { name: "Admin" })
		.getByRole("link", { name: "Learning paths" })
		.click();
	await page.getByRole("link", { name: "Create path" }).first().click();
	await expect(heading).toHaveText("New path");
	await page.getByLabel("Path title").fill(title);
	await page.getByLabel(/^Taken in order/).check();
	await page.getByRole("button", { name: "Create path" }).click();
	await expect(page).toHaveURL(/\/admin\/paths\/pth_/);
	await expect(heading).toHaveText(title);
	await expect(page.locator("[data-path-state]")).toHaveText("Draft");

	// Two courses, then the second moved first and made optional.
	for (const course of ["A tour of this site", "Taking a path"]) {
		await page.getByLabel("Course to add").selectOption({ label: course });
		await page.getByRole("button", { name: "Add course" }).click();
		await expect(done).toHaveText("Course added.");
	}
	await expect(rows).toHaveCount(2);
	await rowAction("Taking a path", "Move up");
	await expect(done).toHaveText("Course moved.");
	await expect(rows.first()).toHaveAttribute("data-admin-path-course", "Taking a path");
	await rowAction("Taking a path", "Make optional");
	await expect(done).toHaveText("The course is now optional.");
	await expect(rows.first().locator("[data-state]")).toHaveText("Optional");

	await page.getByRole("button", { name: "Publish path" }).click();
	await expect(done).toHaveText("Path published.");
	await expect(page.locator("[data-path-state]")).toHaveText("Published");

	// A visitor sees it, in that order, the optional course marked.
	await page.goto(`/paths/${slug}`);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
	await expect(page.locator("[data-path-step]").first()).toContainText("Taking a path");
	await expect(page.locator("[data-path-step]").first()).toContainText("Optional");

	// Deleting it leaves the courses where they were.
	await page.goto("/admin/paths");
	await page.locator(`[data-admin-path="${slug}"]`).getByRole("link").click();
	await page.getByRole("link", { name: "Details", exact: true }).click();
	// Both tabs have this menu: wait for the page to be swapped before opening it.
	await expect(page).toHaveURL(/\/admin\/paths\/pth_[^/]+\/details$/, { timeout: 20_000 });
	await page.getByLabel(`More actions for ${title}`, { exact: true }).click();
	await page.getByRole("button", { name: "Delete path", exact: true }).click();
	await page
		.getByRole("alertdialog", { name: `Delete ${title}?` })
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(done).toHaveText("Path moved to the trash.");
	await expect(page.locator(`[data-admin-path="${slug}"]`)).toHaveCount(0);
	await page.goto("/courses/taking-a-path");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Taking a path");
});

test("an admin sends a course to another LMS, downloads its package and turns it off", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const name = `Acme ${Date.now()}`;
	const done = page.locator("[data-admin-done]");
	const row = page.locator(`[data-admin-dispatch="${name}"]`);
	const rowAction = async (action: string) => {
		await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
		await page.getByRole("button", { name: action, exact: true }).click();
	};

	await signInAsAdmin(page);
	await page.goto("/admin/courses");
	await page.locator("[data-admin-course=academy-tour]").getByRole("link").first().click();
	await page.locator("main").getByRole("link", { name: "Dispatches", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_[^/]+\/dispatches$/, { timeout: 20_000 });

	await page.getByLabel("Sent to", { exact: true }).fill(name);
	await page.getByLabel(/^Users/).fill("5");
	await page.getByRole("button", { name: "Make dispatch" }).click();
	await expect(done).toContainText("Dispatch made");
	await expect(row).toContainText("0 of 5 users");
	await expect(row).toContainText("not opened yet");
	await expect(row.locator("[data-state]")).toHaveText("Active");

	// Its package, through this site, with the admin's own token.
	await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
	const download = page.waitForEvent("download");
	await page.getByRole("link", { name: "Download SCORM 2004", exact: true }).click();
	const file = await download;
	expect(file.suggestedFilename()).toMatch(/-scorm2004\.zip$/);
	const stream = await file.createReadStream();
	const chunks: Buffer[] = [];
	for await (const chunk of stream) chunks.push(chunk as Buffer);
	const zip = Buffer.concat(chunks);
	expect(zip.subarray(0, 2).toString()).toBe("PK");
	expect(zip.includes("imsmanifest.xml")).toBe(true);
	expect(zip.includes("2004 4th Edition")).toBe(true);

	// More seats and an end date, then a limit taken away; the day stays as it was.
	await page.goto(page.url());
	const editLimits = async () => {
		await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
		await page.getByRole("link", { name: "Edit limits", exact: true }).click();
		await expect(page).toHaveURL(/\/limits$/, { timeout: 20_000 });
	};
	await editLimits();
	await expect(page.getByLabel("Sent to", { exact: true })).toHaveValue(name);
	await expect(page.getByLabel(/^Users/)).toHaveValue("5");
	await page.getByLabel(/^Users/).fill("8");
	await page.getByLabel(/^Ends after/).fill("2035-06-30");
	await page.getByRole("button", { name: "Save limits" }).click();
	await expect(done).toContainText("Limits saved");
	await expect(row).toContainText("0 of 8 users");
	await expect(row).toContainText("ends 30 June 2035");
	await editLimits();
	await expect(page.getByLabel(/^Ends after/)).toHaveValue("2035-06-30");
	await page.getByLabel(/^Users/).fill("");
	await page.getByRole("button", { name: "Save limits" }).click();
	await expect(row).toContainText("0 users");
	await expect(row).toContainText("ends 30 June 2035");

	await page.goto(page.url());
	await rowAction("Turn off");
	await expect(done).toContainText("Dispatch turned off");
	await expect(row.locator("[data-state]")).toHaveText("Off");

	await rowAction("Replace the package's key");
	await page
		.getByRole("alertdialog", { name: `Replace the key of the dispatch to ${name}?` })
		.getByRole("button", { name: "Replace key", exact: true })
		.click();
	await expect(done).toContainText("Package key replaced");

	await rowAction("Delete");
	await page
		.getByRole("alertdialog", { name: `Delete the dispatch to ${name}?` })
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(done).toHaveText("Dispatch deleted.");
	await expect(row).toHaveCount(0);
});

test("an admin sets a dispatch up for LTI 1.3, makes a registration link, and removes it", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const name = `Northwind ${Date.now()}`;
	const done = page.locator("[data-admin-done]");
	const row = page.locator(`[data-admin-dispatch="${name}"]`);

	await signInAsAdmin(page);
	await page.goto("/admin/courses");
	await page.locator("[data-admin-course=academy-tour]").getByRole("link").first().click();
	await page.locator("main").getByRole("link", { name: "Dispatches", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_[^/]+\/dispatches$/, { timeout: 20_000 });
	await page.getByLabel("Sent to", { exact: true }).fill(name);
	await page.getByRole("button", { name: "Make dispatch" }).click();
	await expect(done).toContainText("Dispatch made");

	await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
	await page.getByRole("link", { name: "Set up LTI 1.3", exact: true }).click();
	await expect(page.getByRole("heading", { name: `LTI 1.3 for ${name}` })).toBeVisible();
	// What their LMS asks for: the tool's addresses on the project's content address.
	const tool = page.locator("[data-admin-lti-tool]");
	await expect(tool).toContainText(/--content\.[^ ]*\/lti\/dsp_[a-z0-9]+\/login/);
	await expect(tool).toContainText(/\/lti\/dsp_[a-z0-9]+\/launch/);
	await expect(tool).toContainText(/\/lti\/jwks/);

	// Only the button makes a link: opening the page makes none, whatever its query.
	const link = page.locator("[data-admin-lti-link]");
	const makeLink = page.getByRole("button", { name: "Make a registration link" });
	await page.goto(`${new URL(page.url()).pathname}?link=new`);
	await expect(makeLink).toBeVisible();
	await expect(link).toHaveCount(0);
	await makeLink.click();
	await expect(link).toContainText(/\/lti\/register\//);

	await page.getByLabel("Platform ID (issuer)").fill("https://lms.northwind.example.com");
	await page.getByLabel("Client ID").fill("client-7");
	await page.getByLabel(/^Deployment IDs/).fill("1");
	await page
		.getByLabel("Authentication request URL")
		.fill("https://lms.northwind.example.com/auth");
	await page.getByLabel(/^Access token URL/).fill("https://lms.northwind.example.com/token");
	await page.getByLabel("Public keyset URL").fill("https://lms.northwind.example.com/certs");
	const storage = page.getByLabel("Only launches from inside their LMS");
	await expect(storage).not.toBeChecked();
	await storage.check();
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(done).toContainText("LTI 1.3 set up");
	const registered = page.locator("[data-admin-lti-registered]");
	await expect(registered).toContainText("Registered with lms.northwind.example.com");
	await expect(registered).toContainText("client-7");
	// Launches must go through their LMS's storage now (spec #396).
	await expect(registered).toContainText("Only from inside their LMS");
	await expect(storage).toBeChecked();

	// The dispatch says so, and its package is put away.
	await page.getByRole("link", { name: "Back to dispatches" }).click();
	await expect(row).toContainText("LTI 1.3");
	await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
	await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
	await page.getByRole("link", { name: "LTI 1.3 set-up", exact: true }).click();
	await page.locator("[data-admin-lti-remove]").getByRole("button", { name: "Remove LTI" }).click();
	await expect(done).toContainText("LTI removed");
	await expect(page.locator("[data-admin-lti-registered]")).toHaveCount(0);
});

/**
 * An LMS registered once for the project (an LTI platform), with a stand-in
 * LMS on this machine (tests/support/lti-platform.mjs): Monopane calls only
 * public https addresses, and the API this runs against lets the stand-in's
 * origin through when started with LTI_LOCAL_PLATFORM naming it. Without
 * that setting the test skips itself, unless LTI_TEST=required (CI).
 */
test("an admin adds an LTI platform, offers a course on it, and sees who has not opened it", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const LOCAL = process.env.LTI_LOCAL_PLATFORM ?? "";
	test.skip(
		!LOCAL && process.env.LTI_TEST !== "required",
		"Needs LTI_LOCAL_PLATFORM: the stand-in LMS's origin, which the API was started with",
	);
	expect(LOCAL, "LTI_TEST=required, but LTI_LOCAL_PLATFORM is not set").toBeTruthy();
	test.setTimeout(120_000);

	let toolJwks = "";
	const lms = await serveLtiPlatform({
		port: Number(new URL(LOCAL).port),
		toolJwks: () => toolJwks,
	});
	try {
		const platform = `Northwind LMS ${Date.now()}`;
		const name = `Northwind ${Date.now()}`;
		const done = page.locator("[data-admin-done]");
		const row = page.locator(`[data-admin-dispatch="${name}"]`);

		// Added on the LTI platforms page, then registered with what the LMS gave.
		await signInAsAdmin(page);
		await page.goto("/admin/platforms");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("LTI platforms");
		await page.getByLabel("Name", { exact: true }).fill(platform);
		await page.getByRole("button", { name: "Add platform" }).click();
		await expect(done).toContainText("Platform added");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(platform);
		const tool = page.locator("[data-admin-platform-tool] dd");
		await expect(tool.nth(0)).toHaveText(/--content\.[^ ]*\/lti\/platforms\/ltp_[a-z0-9]+\/login$/);
		await expect(tool.nth(1)).toHaveText(/\/lti\/platforms\/ltp_[a-z0-9]+\/launch$/);
		await expect(tool.nth(2)).toHaveText(/\/lti\/jwks$/);
		const loginUrl = (await tool.nth(0).textContent())?.trim() ?? "";
		toolJwks = (await tool.nth(2).textContent())?.trim() ?? "";

		const link = page.locator("[data-admin-platform-link]");
		const makeLink = page.getByRole("button", { name: "Make a registration link" });
		await page.goto(`${new URL(page.url()).pathname}?link=new`);
		await expect(makeLink).toBeVisible();
		await expect(link).toHaveCount(0);
		await makeLink.click();
		await expect(link).toContainText(/\/lti\/register\//);

		const r = lms.registration;
		await page.getByLabel("Platform ID (issuer)").fill(r.issuer);
		await page.getByLabel("Client ID").fill(r.clientId);
		await page.getByLabel(/^Deployment IDs/).fill(r.deploymentIds);
		await page.getByLabel("Authentication request URL").fill(r.authLoginUrl);
		await page.getByLabel(/^Access token URL/).fill(r.authTokenUrl);
		await page.getByLabel("Public keyset URL").fill(r.jwksUrl);
		// Off by default: the stand-in LMS launches without its storage (spec #397).
		await expect(page.getByLabel("Only launches from inside their LMS")).not.toBeChecked();
		await page.getByRole("button", { name: "Register", exact: true }).click();
		await expect(done).toContainText("Registered");
		await expect(page.locator("[data-admin-platform-registered]")).toContainText(
			`Registered with ${new URL(r.issuer).host}`,
		);
		await expect(page.locator("[data-admin-platform-registered]")).toContainText(
			"From their LMS, in a frame or a window",
		);
		await page.goto("/admin/platforms");
		await expect(page.locator(`[data-admin-platform="${platform}"]`)).toContainText("Registered");

		// A dispatch offered on it: no package to download.
		await page.goto("/admin/courses");
		await page.locator("[data-admin-course=academy-tour]").getByRole("link").first().click();
		await page.locator("main").getByRole("link", { name: "Dispatches", exact: true }).click();
		await expect(page).toHaveURL(/\/admin\/courses\/crs_[^/]+\/dispatches$/, { timeout: 20_000 });
		await page.getByLabel("Sent to", { exact: true }).fill(name);
		await page
			.getByLabel("How it reaches their LMS")
			.selectOption({ label: `Offered by ${platform}` });
		await page.getByRole("button", { name: "Make dispatch" }).click();
		await expect(done).toContainText("content selection");
		await expect(row).toContainText(`offered by ${platform}`);
		await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
		await expect(page.getByRole("link", { name: /^Download/ })).toHaveCount(0);
		await page.getByRole("link", { name: "LTI 1.3 set-up", exact: true }).click();
		await expect(page.locator("[data-admin-lti-platform]")).toContainText(`Offered by ${platform}`);
		await expect(page.getByText("Not in an LMS course yet")).toBeVisible();
		const dispatchId = /\/dispatches\/(dsp_[a-z0-9]+)\/lti/.exec(page.url())?.[1] ?? "";
		expect(dispatchId).not.toBe("");

		// Ada opens the course from an LMS course there.
		const student = await browser.newContext();
		const lmsPage = await student.newPage();
		const target = `${new URL(loginUrl).origin}/lti/${dispatchId}/launch`;
		await lmsPage.goto(
			`${lms.origin}/course?${new URLSearchParams({ login: loginUrl, target, sub: "2" })}`,
		);
		await expect(lmsPage).toHaveURL(new RegExp(`/lti/${dispatchId}/play`), { timeout: 20_000 });
		await student.close();

		// The LMS course is listed, and its people read from the LMS: one of three opened it.
		await page.goto(page.url());
		const lmsCourse = page.locator('[data-admin-lms-course="Onboarding"]');
		await expect(lmsCourse).toBeVisible();
		await lmsCourse.getByRole("link", { name: "Show people" }).click();
		const people = page.locator("[data-admin-lms-members]");
		await expect(people).toContainText("1 of 3 people have opened the course.");
		await expect(people.locator('[data-admin-lms-member="Ada Lovelace"] [data-state]')).toHaveText(
			"Once",
		);
		await expect(people.locator('[data-admin-lms-member="Grace Hopper"] [data-state]')).toHaveText(
			"Not yet",
		);
		await expect(people.locator('[data-admin-lms-member="Tess Teacher"]')).toContainText(
			"Instructor",
		);
		expect(lms.seen).toContain("POST /token");
		expect(lms.seen).toContain("GET /memberships");

		// Taken off the platform, its package plays again.
		await page.getByRole("button", { name: `Take it off ${platform}` }).click();
		await expect(done).toContainText("Taken off the platform");
		await expect(page.locator("[data-admin-lti-platform]")).toHaveCount(0);
		await page.getByRole("link", { name: "Back to dispatches" }).click();
		await page.getByLabel(`Actions for ${name}`, { exact: true }).click();
		await expect(page.getByRole("link", { name: "Download SCORM 1.2", exact: true })).toBeVisible();

		// The platform is deleted.
		await page.goto("/admin/platforms");
		await page.locator(`[data-admin-platform="${platform}"]`).getByRole("link").click();
		await page.getByLabel(`Actions for ${platform}`, { exact: true }).click();
		await page.getByRole("button", { name: "Delete platform", exact: true }).click();
		await page
			.getByRole("alertdialog", { name: `Delete ${platform}?` })
			.getByRole("button", { name: "Delete", exact: true })
			.click();
		await expect(done).toContainText("Platform deleted");
		await expect(page.locator(`[data-admin-platform="${platform}"]`)).toHaveCount(0);
	} finally {
		await new Promise((resolve) => lms.server.close(resolve));
	}
});

/** Monopane's own answer to a GET with the project's key: what the admin area's numbers must match. */
async function fromApi<T>(
	request: import("@playwright/test").APIRequestContext,
	path: string,
): Promise<T> {
	const response = await request.get(`${API_URL}/projects/${PROJECT}${path}`, {
		headers: { Authorization: `Bearer ${KEY}` },
	});
	expect(response.ok(), `GET ${path}`).toBe(true);
	return (await response.json()) as T;
}

/** Make something with the project's key, as a test's own setup. */
async function toApi<T>(
	request: import("@playwright/test").APIRequestContext,
	path: string,
	data: unknown,
): Promise<T> {
	const response = await request.post(`${API_URL}/projects/${PROJECT}${path}`, {
		headers: { Authorization: `Bearer ${KEY}` },
		data,
	});
	expect(response.ok(), `POST ${path}: ${await response.text()}`).toBe(true);
	return (await response.json()) as T;
}

test("an admin uses a module of another course, takes it out again, and sets what counts (#978)", async ({
	page,
	request,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const stamp = Date.now();
	const done = page.locator("[data-admin-done]");
	const home = await toApi<{ id: string }>(request, "/courses", {
		title: `Safety at work ${stamp}`,
		slug: `safety-at-work-${stamp}`,
	});
	const other = await toApi<{ id: string }>(request, "/courses", {
		title: `Induction ${stamp}`,
		slug: `induction-${stamp}`,
	});
	const module = `Fire drills ${stamp}`;
	const made = await toApi<{ id: string }>(request, `/courses/${home.id}/modules`, {
		title: module,
	});

	await signInAsAdmin(page);
	await page.goto(`/admin/courses/${other.id}`);
	await page.getByRole("link", { name: "Use a module from another course" }).click();
	await page
		.getByLabel("Module", { exact: true })
		.selectOption({ label: `${module} (Safety at work ${stamp})` });
	await page.getByRole("button", { name: "Use in this course" }).click();
	await expect(done).toHaveText("Module added at the end of this course.");
	await expect(page.locator("[data-module-shared]")).toHaveText(`Also in Safety at work ${stamp}`);

	// Taken out here, it stays in its own course.
	await page.getByLabel(`Actions for the module ${module}`, { exact: true }).click();
	await page
		.getByRole("button", { name: "Take out of this course (it stays in the others)" })
		.click();
	await expect(done).toHaveText(
		`Module taken out of this course. It stays in Safety at work ${stamp}.`,
	);
	await expect(page.locator(`[data-admin-module="${module}"]`)).toHaveCount(0);
	const kept = await fromApi<{ data: { id: string }[] }>(request, `/courses/${home.id}/modules`);
	expect(kept.data.map((item) => item.id)).toContain(made.id);

	// Which earlier completions count, shown back after a reload.
	await page.getByRole("link", { name: "Details", exact: true }).click();
	await expect(page).toHaveURL(/\/details$/);
	await page.getByLabel("Within a number of months").check();
	await page.getByLabel(/^Months/).fill("6");
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(done).toHaveText("Saved.");
	await page.reload();
	await expect(page.getByLabel("Within a number of months")).toBeChecked();
	await expect(page.getByLabel(/^Months/)).toHaveValue("6");
	const saved = await fromApi<{ acceptCompletionsWithinMonths: number | null }>(
		request,
		`/courses/${other.id}`,
	);
	expect(saved.acceptCompletionsWithinMonths).toBe(6);
});

test("an admin adds people, uploads a list, enrols and drops them, and ends access (#463)", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(120_000);
	const stamp = Date.now();
	const ada = `ada.${stamp}@example.com`;
	const grace = `grace.${stamp}@example.com`;
	const TOUR = "A tour of this site";
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	await signInAsAdmin(page);

	// --- One person, added before they ever sign in, enrolled ------------------
	await page.getByRole("link", { name: "People", exact: true }).click();
	await page.getByRole("link", { name: "Add a person" }).first().click();
	await expect(heading).toHaveText("Add a person");
	await page.getByLabel("Name").fill("Ada Lovelace");
	await page.getByLabel("Email address").fill(ada);
	await page.getByLabel("Enroll in").selectOption({ label: TOUR });
	// Demo sign-in sends nobody an email, so there is no invitation to send.
	await expect(page.getByLabel("Email them an invitation to sign in")).toHaveCount(0);
	await page.getByRole("button", { name: "Add person" }).click();
	await expect(heading).toHaveText("Ada Lovelace");
	await expect(done).toHaveText("Ada Lovelace added, enrolled.");
	const tour = page.locator(`[data-admin-enrollment="${TOUR}"]`);
	await expect(tour.locator("[data-state]")).toHaveText("In progress");
	const personUrl = page.url().split("?")[0] as string;

	// --- Dropping asks first, keeps their progress, and can be undone ---------
	await page.getByLabel(`Actions for ${TOUR}`, { exact: true }).click();
	await page.getByRole("button", { name: "Drop from course", exact: true }).click();
	const drop = page.getByRole("alertdialog", { name: `Drop Ada Lovelace from ${TOUR}?` });
	await expect(drop).toContainText("Their progress is kept");
	await expect(drop).not.toContainText("cannot be undone");
	await drop.getByRole("button", { name: "Cancel" }).click();
	await expect(tour.locator("[data-state]")).toHaveText("In progress");
	await page.getByLabel(`Actions for ${TOUR}`, { exact: true }).click();
	await page.getByRole("button", { name: "Drop from course", exact: true }).click();
	await drop.getByRole("button", { name: "Drop", exact: true }).click();
	await expect(done).toHaveText(`Dropped from ${TOUR}.`);
	await expect(tour.locator("[data-state]")).toHaveText("Dropped");
	await page.getByLabel(`Actions for ${TOUR}`, { exact: true }).click();
	await page.getByRole("button", { name: "Enroll again", exact: true }).click();
	await expect(done).toHaveText(`Enrolled again in ${TOUR}.`);
	await expect(tour.locator("[data-state]")).toHaveText("In progress");
	// And a path, from the same form.
	await page.getByLabel("Enroll in").selectOption({ label: "First steps (path)" });
	await page.getByRole("button", { name: "Enroll", exact: true }).click();
	await expect(done).toHaveText("Enrolled.");
	await expect(page.locator('[data-admin-path-enrollment="First steps"]')).toBeVisible();

	// --- They sign in for the first time and find what they were given --------
	const signInAs = async (email: string) => {
		const context = await browser.newContext();
		const user = await context.newPage();
		await user.goto("/sign-in?next=%2Fmy-learning");
		await user.getByLabel("Your name").fill("Ada Lovelace");
		await user.getByLabel("Email address").fill(email);
		await user.getByRole("button", { name: "Sign in", exact: true }).click();
		return { context, user };
	};
	const first = await signInAs(ada);
	await expect(first.user).toHaveURL(/\/my-learning$/);
	await expect(first.user.getByText(TOUR).first()).toBeVisible();
	await first.context.close();

	// --- Ending their access asks first; they cannot sign in again ------------
	await page.getByLabel("More actions for Ada Lovelace", { exact: true }).click();
	await page.getByRole("button", { name: "End their access", exact: true }).click();
	const end = page.getByRole("alertdialog", { name: "End Ada Lovelace's access?" });
	await expect(end).toContainText("Their progress and certificates are kept");
	await end.getByRole("button", { name: "End access", exact: true }).click();
	await expect(done).toHaveText("Ada Lovelace can no longer sign in.");
	await expect(page.locator("[data-person-state]")).toHaveText("Deactivated");
	const refused = await signInAs(ada);
	await expect(refused.user).toHaveURL(/\/signed-out\?ended$/);
	await expect(refused.user.getByRole("heading", { level: 1 })).toHaveText("Your access has ended");
	await refused.context.close();
	await page.getByRole("button", { name: "Let them sign in again" }).click();
	await expect(done).toHaveText("Ada Lovelace can sign in again.");
	await expect(page.locator("[data-person-state]")).toHaveCount(0);

	// --- A list from a spreadsheet: a bad file adds nobody, and says where -----
	await page.goto("/admin/users/import");
	const file = (text: string) => ({
		name: "people.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(text),
	});
	await page
		.getByLabel("CSV file")
		.setInputFiles(file(`name,email\nGrace Hopper,${grace}\nNobody,\nCy,not-an-address\n`));
	await page.getByRole("button", { name: "Upload", exact: true }).click();
	const problems = page.locator("[data-import-problems]");
	await expect(problems).toContainText("Nobody was added");
	await expect(problems.locator("[data-import-problem='3']")).toHaveText(
		"Line 3: No email address.",
	);
	await expect(problems.locator("[data-import-problem='4']")).toContainText("Line 4:");
	const none = await fromApi<{ data: unknown[] }>(
		page.request,
		`/users?q=${encodeURIComponent(grace)}`,
	);
	expect(none.data).toHaveLength(0);
	// A good one: Grace is added, Ada is found, and both are enrolled.
	await page
		.getByLabel("CSV file")
		.setInputFiles(file(`Email,Name\n${grace},Grace Hopper\n${ada},Ada Lovelace\n`));
	await page.getByLabel("Enroll everyone in").selectOption({ label: "Taking a path" });
	await page.getByRole("button", { name: "Upload", exact: true }).click();
	await expect(page.locator("[data-import-outcome]")).toHaveAttribute(
		"data-import-outcome",
		"1 added, 1 here already, 0 not added",
	);
	await expect(page.locator("[data-import-outcome]")).toContainText("Enrolled in Taking a path");
	await page.goto(personUrl);
	await expect(page.locator('[data-admin-enrollment="Taking a path"] [data-state]')).toHaveText(
		"In progress",
	);

	// --- Reports: Monopane's numbers, and every enrolment as a spreadsheet -----
	await page.getByRole("link", { name: "Reports", exact: true }).click();
	await expect(heading).toHaveText("Reports");
	const row = page.locator(`[data-report-course="${TOUR}"]`);
	const courseHref = (await row.getByRole("link", { name: TOUR }).getAttribute("href")) ?? "";
	const courseId = courseHref.split("/").pop();
	const stats = await fromApi<{
		totalEnrollments: number;
		completedEnrollments: number;
		completionRate: number;
	}>(page.request, `/courses/${courseId}/stats`);
	await expect(row.locator("[data-enrolled]")).toHaveText(String(stats.totalEnrollments));
	await expect(row.locator("[data-completed]")).toHaveText(String(stats.completedEnrollments));
	await expect(row.locator("[data-rate]")).toHaveText(`${Math.round(stats.completionRate * 100)}%`);
	await expect(page.locator('[data-report-path="First steps"]')).toBeVisible();
	const downloading = page.waitForEvent("download");
	await page.locator("[data-completions-csv]").click();
	const download = await downloading;
	expect(download.suggestedFilename()).toMatch(/^completions-\d{4}-\d{2}-\d{2}\.csv$/);
	const csv = (await (
		await import("node:fs/promises")
	).readFile((await download.path()) as string, "utf8")) as string;
	expect(csv.split("\r\n")[0]).toBe(
		"title,kind,displayName,email,status,enrolledAt,completedAt,externalId,userId,courseId,pathId,enrollmentId,importJobId,department,jobTitle,location,costCenter,employeeNumber,startDate,manager,managerId,clientCompany",
	);
	expect(csv).toContain(`${TOUR},course,Ada Lovelace,${ada},active`);

	// --- A draft, previewed as a learner: shown, and nothing recorded ----------
	const draft = await toApi<{ id: string }>(page.request, "/courses", {
		title: `Draft ${stamp}`,
		slug: `draft-${stamp}`,
	});
	const lesson = await toApi<{ id: string }>(page.request, `/courses/${draft.id}/lessons`, {
		title: "First steps",
	});
	const activities = `/courses/${draft.id}/lessons/${lesson.id}/activities`;
	await toApi(page.request, activities, {
		title: "Read this first",
		type: "reading",
		config: { content: "Everything here is still a draft." },
	});
	await toApi(page.request, activities, {
		title: "A first check",
		type: "quiz",
		config: {
			passingThreshold: 1,
			questions: [
				{
					id: "q1",
					type: "multiple_choice",
					text: "Is this a preview?",
					options: ["Yes", "No"],
					correctAnswer: "Yes",
				},
			],
		},
	});
	const before = await fromApi<{ totalUsers: number; totalEnrollments: number }>(
		page.request,
		"/stats",
	);
	await page.goto(`/admin/courses/${draft.id}`);
	await page.getByRole("link", { name: "Preview as a learner" }).click();
	await expect(page.locator("[data-preview-banner]")).toContainText(
		"Preview as a learner, drafts included. Nothing you do here is saved.",
	);
	await expect(heading).toHaveText(`Draft ${stamp}`);
	await page.locator("[data-preview-start]").click();
	await expect(page).toHaveURL(new RegExp(`/admin/courses/${draft.id}/preview/${lesson.id}$`));
	await expect(heading).toHaveText("First steps");
	await expect(page.getByText("Everything here is still a draft.")).toBeVisible();
	await expect(page.getByText("Is this a preview?")).toBeVisible();
	// The buttons a learner would press are there, and do nothing here.
	const buttons = page.locator("main section[data-activity] button[type=submit]");
	await expect(buttons).toHaveCount(2);
	await expect(buttons.nth(0)).toBeDisabled();
	await expect(buttons.nth(1)).toBeDisabled();
	// The page is the admin area's: never stored, never framed.
	const reply = await page.request.get(page.url());
	expect(reply.headers()["cache-control"]).toBe("private, no-store");
	// A form sent to it anyway changes nothing.
	await page.request.post(page.url(), {
		form: { activityId: "act_anything" },
		headers: { Origin: new URL(page.url()).origin },
	});
	const after = await fromApi<{ totalUsers: number; totalEnrollments: number }>(
		page.request,
		"/stats",
	);
	expect(after).toMatchObject({
		totalUsers: before.totalUsers,
		totalEnrollments: before.totalEnrollments,
	});
	const draftStats = await fromApi<{ totalEnrollments: number }>(
		page.request,
		`/courses/${draft.id}/stats`,
	);
	expect(draftStats.totalEnrollments).toBe(0);
	await page.getByRole("link", { name: "Back to the editor" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_[^/]+\/lessons\/lsn_/);
});

test("an admin updates work details from a file, checked first, and a manager sees their team (#455)", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(120_000);
	const stamp = Date.now();
	const boss = `boss.${stamp}@example.com`;
	const hire = `hire.${stamp}@example.com`;
	const department = `Engineering ${stamp}`;
	const heading = page.getByRole("heading", { level: 1 });
	await signInAsAdmin(page);

	// --- The file is checked first: what it would do, line by line -----------
	await page.getByRole("link", { name: "People", exact: true }).click();
	await page.locator("[data-details-link]").click();
	await expect(heading).toHaveText("Update details from a file");
	await page.getByLabel("CSV file").setInputFiles({
		name: "hr.csv",
		mimeType: "text/csv",
		buffer: Buffer.from(
			[
				"email,name,department,title,location,start date,manager,salary",
				`${boss},Grace Boss,${department},Director,Germany,2025-06-01,,100000`,
				`${hire},Ada Hire,${department},Engineer,Germany,2026-01-05,${boss},90000`,
				`nobody.${stamp}@example.com,Nobody,${department},,,2026-02-30,,1`,
			].join("\n"),
		),
	});
	await page.getByRole("button", { name: "Check the file" }).click();
	const check = page.locator("[data-details-check]");
	await expect(check).toContainText("Added");
	await expect(check).toContainText("Cannot be done");
	await expect(page.locator("[data-details-ignored]")).toContainText("salary");
	await expect(page.locator("[data-details-line='4']")).toContainText("Start date is not a day");
	await expect(page.locator("[data-details-line='3']")).toContainText("Adds them");
	// Nothing has changed yet.
	const before = await fromApi<{ data: unknown[] }>(
		page.request,
		`/users?q=${encodeURIComponent(hire)}`,
	);
	expect(before.data).toHaveLength(0);

	await page.getByRole("button", { name: "Make these changes" }).click();
	await expect(page.locator("[data-details-outcome]")).toContainText("Added");
	const made = await fromApi<{ data: { department: string; managerId: string | null }[] }>(
		page.request,
		`/users?q=${encodeURIComponent(hire)}`,
	);
	expect(made.data[0]?.department).toBe(department);
	expect(made.data[0]?.managerId).toBeTruthy();

	// --- The people list narrowed by department; a person's work and team -----
	await page.goto(`/admin/users?department=${encodeURIComponent(department)}`);
	await expect(page.locator("[data-admin-user]")).toHaveCount(2);
	await page.getByRole("link", { name: "Grace Boss" }).click();
	await expect(page.locator("[data-admin-user-work]")).toContainText("Director");
	await page.locator("[data-admin-user-team]").click();
	await expect(page.locator("[data-team-of]")).toContainText("Grace Boss");
	await expect(page.locator("[data-admin-user]")).toHaveCount(1);
	await page.getByRole("link", { name: "Ada Hire" }).click();
	await expect(page.locator("[data-admin-user-work]")).toContainText("Grace Boss");
	await page.locator("[data-edit-work]").click();
	await expect(heading).toHaveText("Work details");
	await expect(page.getByLabel("Manager's email address")).toHaveValue(boss);
	await page.getByLabel("Job title").fill("Senior engineer");
	const company = `Client ${stamp}`;
	await page.getByLabel(/^Company/).fill(company);
	await page.getByRole("button", { name: "Save", exact: true }).click();
	await expect(page.locator("[data-admin-done]")).toHaveText("Work details saved.");
	await expect(page.locator("[data-admin-user-work]")).toContainText("Senior engineer");

	// --- Their company: its people, and its reports narrowed to it (#1060) ----
	await expect(page.locator("[data-admin-user-work]")).toContainText(company);
	await page.locator("[data-admin-user-company]").click();
	await expect(page.locator("[data-company-of]")).toHaveAttribute("data-company-of", company);
	await expect(page.locator("[data-admin-user]")).toHaveCount(1);
	await page.locator("[data-company-reports]").click();
	await expect(heading).toHaveText("Reports");
	await expect(page.getByLabel("Client company")).toHaveValue(company);

	// --- The manager signs in and sees their team, and no one else's ---------
	const context = await browser.newContext();
	const manager = await context.newPage();
	await manager.goto("/sign-in?next=%2Fmy-learning");
	await manager.getByLabel("Your name").fill("Grace Boss");
	await manager.getByLabel("Email address").fill(boss);
	await manager.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(manager).toHaveURL(/\/my-learning$/);
	await manager.locator("[data-team-link]").click();
	await expect(manager.getByRole("heading", { level: 1 })).toHaveText("My team");
	await expect(manager.locator("[data-team-member]")).toHaveCount(1);
	await expect(manager.locator("[data-team-member]")).toHaveAttribute(
		"data-team-member",
		"Ada Hire",
	);
	await context.close();
});

test("an admin reads the trends, and narrows the reports to a department and a team (#602)", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(120_000);
	const stamp = Date.now();
	const department = `Field sales ${stamp}`;
	const TOUR = "A tour of this site";
	const heading = page.getByRole("heading", { level: 1 });

	// --- A manager and two of their team, who completed the tour a week apart --
	const manager = await toApi<{ id: string }>(page.request, "/users", {
		externalId: `trend-boss-${stamp}`,
		displayName: "Morgan Lead",
		email: `morgan.${stamp}@example.com`,
	});
	const people = [];
	for (const name of ["Rae", "Sam"]) {
		people.push(
			await toApi<{ id: string; email: string }>(page.request, "/users", {
				externalId: `trend-${name.toLowerCase()}-${stamp}`,
				displayName: `${name} Field`,
				email: `${name.toLowerCase()}.${stamp}@example.com`,
				department,
				managerId: manager.id,
			}),
		);
	}
	const courses = await fromApi<{ data: { id: string; slug: string }[] }>(
		page.request,
		"/courses?limit=100",
	);
	const tour = courses.data.find((course) => course.slug === "academy-tour");
	const daysAgo = (days: number) =>
		new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
	// Seven days apart: two weeks, each with one enrolment and one completion.
	const csv = [
		"email,course,completedAt",
		`${people[0]?.email},${tour?.id},${daysAgo(14)}`,
		`${people[1]?.email},${tour?.id},${daysAgo(7)}`,
	].join("\n");
	const dry = await toApi<{ plan: string }>(page.request, "/imports/completions", {
		csv,
		dryRun: true,
	});
	await toApi(page.request, "/imports/completions", {
		csv,
		dryRun: false,
		expectedPlan: dry.plan,
	});

	await signInAsAdmin(page);
	await page.getByRole("link", { name: "Reports", exact: true }).click();

	// --- Trends: both weeks in the chart's numbers, narrowed to the department --
	await page.getByRole("link", { name: "Trends", exact: true }).click();
	// Both tabs are headed "Reports", and the address changes before the client
	// router swaps the page in: wait for a chart, which only Trends has, or the
	// filter is filled and sent on the Completions tab.
	await expect(page).toHaveURL(/\/admin\/reports\/trends/);
	await expect(page.locator('[data-trend="Completed"]')).toBeVisible();
	await page.getByLabel("Department").fill(department);
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page).toHaveURL(/department=/);
	// The address changes before the page is swapped: the download's address carries the narrowing once it is.
	await expect(page.locator("[data-trends-csv]")).toHaveAttribute("href", /department=/);
	const completed = page.locator('[data-trend="Completed"]');
	await expect(completed.getByRole("img")).toHaveAttribute(
		"aria-label",
		/^Completions each week: /,
	);
	await completed.getByText("Show the numbers").click();
	const weeks = completed.locator("[data-trend-point] td:last-child");
	await expect(weeks).toHaveCount(12);
	expect((await weeks.allTextContents()).filter((cell) => cell === "1")).toHaveLength(2);
	const enrolled = page.locator('[data-trend="Enrolled"] [data-trend-point] td:last-child');
	expect((await enrolled.allTextContents()).filter((cell) => cell === "1")).toHaveLength(2);
	const downloading = page.waitForEvent("download");
	await page.locator("[data-trends-csv]").click();
	const trendsFile = await downloading;
	expect(trendsFile.suggestedFilename()).toMatch(/^trends-\d{4}-\d{2}-\d{2}\.csv$/);

	// --- Completions: the department narrows the counts and the spreadsheet ----
	await page.goto(`/admin/reports?department=${encodeURIComponent(department)}`);
	await expect(page.locator(`[data-report-course="${TOUR}"] [data-enrolled]`)).toHaveText("2");
	await expect(page.locator(`[data-report-course="${TOUR}"] [data-completed]`)).toHaveText("2");
	const saving = page.waitForEvent("download");
	await page.locator("[data-completions-csv]").click();
	const file = await saving;
	const text = (await (
		await import("node:fs/promises")
	).readFile((await file.path()) as string, "utf8")) as string;
	const lines = text.trim().split("\r\n");
	expect(lines).toHaveLength(3);
	for (const line of lines.slice(1)) expect(line).toContain(`,${department},`);

	// --- Assigned again after it ran out: the earlier completion stays on their page (#1408) --
	const olive = await toApi<{ id: string; email: string }>(page.request, "/users", {
		externalId: `earlier-${stamp}`,
		displayName: "Olive Field",
		email: `olive.${stamp}@example.com`,
	});
	const old = `email,course,completedAt,certificateNumber\n${olive.email},${tour?.id},2024-03-05,FS-${stamp}`;
	const plan = await toApi<{ plan: string }>(page.request, "/imports/completions", {
		csv: old,
		dryRun: true,
	});
	await toApi(page.request, "/imports/completions", {
		csv: old,
		dryRun: false,
		expectedPlan: plan.plan,
	});
	await toApi(page.request, "/assignments", {
		courseId: tour?.id,
		userIds: [olive.id],
		dueDays: 30,
		recurrenceMonths: 12,
	});
	await page.goto(`/admin/users/${olive.id}`);
	const row = page.locator(`[data-admin-enrollment="${TOUR}"]`);
	await expect(row.locator("[data-state]")).toHaveText("In progress");
	await expect(row.locator("[data-earlier]")).toHaveText(
		`Completed before, on 5 March 2024 in your old system, certificate FS-${stamp}`,
	);

	// --- The manager's page opens the reports narrowed to their team -----------
	await page.goto(`/admin/users/${manager.id}`);
	await page.locator("[data-admin-user-team-reports]").click();
	await expect(heading).toHaveText("Reports");
	await expect(page).toHaveURL(/manager=/);
	await expect(page.locator("[data-team-of]")).toContainText("Morgan Lead");
	await expect(page.locator(`[data-report-course="${TOUR}"] [data-enrolled]`)).toHaveText("2");
});

test("a viewer sees people and reports, and changes nothing (#463)", async ({ page }) => {
	test.skip(
		!VIEWER_EMAIL || !VIEWER_PASSWORD,
		"MONOPANE_VIEWER_EMAIL and MONOPANE_VIEWER_PASSWORD are not set",
	);
	await signInAsAdmin(page, { email: VIEWER_EMAIL, password: VIEWER_PASSWORD });

	// The people, and no button that adds or changes one.
	await page.getByRole("link", { name: "People", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("People");
	await expect(page.getByRole("link", { name: "Add a person" })).toHaveCount(0);
	await expect(page.getByRole("link", { name: "Upload a list" })).toHaveCount(0);
	await page.locator("[data-admin-user]").first().getByRole("link").click();
	await expect(page.locator("[data-admin-user-facts]")).toBeVisible();
	await expect(page.locator("[data-enrol-form]")).toHaveCount(0);
	await expect(page.getByLabel(/^More actions for /)).toHaveCount(0);
	await expect(page.getByLabel(/^Actions for /)).toHaveCount(0);
	const person = page.url().split("?")[0] as string;
	const userId = person.split("/").pop();

	// A change sent anyway is refused by Monopane, and nothing changes.
	await page.request.post(person, {
		form: { do: "deactivate", confirm: "yes" },
		headers: { Origin: new URL(person).origin },
	});
	if (KEY && PROJECT) {
		const user = await fromApi<{ deactivatedAt: string | null }>(page.request, `/users/${userId}`);
		expect(user.deactivatedAt).toBeNull();
	}
	await page.goto("/admin/users/new");
	await expect(page.getByText("Your role in this project lets you see people")).toBeVisible();
	await expect(page.getByRole("button", { name: "Add person" })).toHaveCount(0);

	// The reports are for anyone who may look.
	await page.getByRole("link", { name: "Reports", exact: true }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Reports");
	await expect(page.locator("[data-report-totals]")).toBeVisible();
	// And so is a preview, which records nothing whoever looks.
	await page.goto("/admin/courses");
	await page.locator("[data-admin-course=academy-tour]").getByRole("link").first().click();
	await page.getByRole("link", { name: "Preview as a learner" }).click();
	await expect(page.locator("[data-preview-banner]")).toContainText("Preview as a learner");
});

test("a viewer is offered no change on any admin page (#480)", async ({ page, request }) => {
	test.skip(
		!VIEWER_EMAIL || !VIEWER_PASSWORD,
		"MONOPANE_VIEWER_EMAIL and MONOPANE_VIEWER_PASSWORD are not set",
	);
	test.setTimeout(180_000);
	// Something waits on Certifications, whose forms show only then (#1428).
	if (KEY && PROJECT) {
		const exam = { type: "proof", name: "Viewer exam" };
		const made = await toApi<{ id: string }>(request, "/certifications", {
			name: "Waits for a lead",
			draft: {
				earn: { type: "group", need: "all", of: [exam, { type: "approval", reviewer: "Lead" }] },
				term: { type: "forever" },
			},
		});
		await toApi(request, `/certifications/${made.id}/publish`, { moves: "new" });
		const person = await toApi<{ id: string }>(request, "/users", {
			externalId: `viewer-waits-${Date.now()}`,
			displayName: "Wim Waiting",
		});
		const evidence = { kind: "proof", name: exam.name, happenedAt: "2026-12-01T00:00:00.000Z" };
		await toApi(request, `/users/${person.id}/evidence`, evidence);
		const { token } = await toApi<{ token: string }>(request, `/users/${person.id}/token`, {
			expiresIn: 300,
		});
		const sent = await request.post(`${API_URL}/projects/${PROJECT}/users/${person.id}/evidence`, {
			headers: { Authorization: `Bearer ${token}` },
			data: { ...evidence, note: "The second one." },
		});
		expect(sent.status()).toBe(201);
	}
	await signInAsAdmin(page, { email: VIEWER_EMAIL, password: VIEWER_PASSWORD });

	// The admin pages reachable by their links, two of each kind (a course, a
	// lesson, an activity...), read as the viewer. None may hold a form that
	// changes something (only signing out), nor a link to a page that makes
	// something.
	const origin = new URL(page.url()).origin;
	// The agent's page has forms for a viewer too: asking it changes nothing.
	const skip = /\/admin\/(sign-in|sign-out|callback|agent)|\/preview|\.csv$/;
	const kindOf = (path: string) => path.replace(/\/[a-z]{3}_[A-Za-z0-9]+/g, "/:id");
	const seen = new Set<string>(["/admin"]);
	const perKind = new Map<string, number>();
	const queue = ["/admin"];
	const offered: string[] = [];
	let read = 0;
	while (queue.length > 0 && read < 80) {
		const path = queue.shift() as string;
		const response = await page.request.get(`${origin}${path}`);
		read += 1;
		expect(response.status(), path).toBeLessThan(500);
		const html = await response.text();
		for (const form of html.match(/<form\b[^>]*>/g) ?? []) {
			if (!/method="post"/i.test(form)) continue;
			if (/action="\/admin\/sign-out"/.test(form)) continue;
			offered.push(`${path}: ${form}`);
		}
		for (const [, href] of html.matchAll(/href="(\/admin[^"#?]*)/g)) {
			if (!href) continue;
			if (/\/(new|assign)$/.test(href)) offered.push(`${path}: a link to ${href}`);
			if (seen.has(href) || skip.test(href)) continue;
			seen.add(href);
			const kind = kindOf(href);
			const count = perKind.get(kind) ?? 0;
			if (count >= 2) continue;
			perKind.set(kind, count + 1);
			queue.push(href);
		}
	}
	expect(read).toBeGreaterThan(10);
	expect(offered).toEqual([]);
	if (KEY && PROJECT) {
		await page.goto("/admin/certifications");
		await expect(
			page.getByRole("heading", { name: "People waiting for an approval" }),
		).toBeVisible();
		await expect(page.locator("[data-admin-read-only]")).toContainText("not decide it");
	}

	// Where the form would be, one plain line says why there is none.
	for (const path of ["/admin/courses", "/admin/courses/new", "/admin/paths/new"]) {
		await page.goto(path);
		await expect(page.getByText("Your role in this project lets you see")).toBeVisible();
	}
	// A viewer's search of the courses finds what an owner's does, drafts included (#604).
	await page.goto("/admin/courses?q=leaves");
	await expect(page.locator("[data-admin-course=academy-tour] [data-admin-found-in]")).toHaveText(
		"Found in a lesson: Unpublished lesson (you should never see this)",
	);
	await page.goto("/admin/courses");
	await page.locator("[data-admin-course=academy-tour]").getByRole("link").first().click();
	await expect(page.locator("[data-admin-read-only]")).toContainText("not change it");
	await expect(page.getByRole("button", { name: "Add module" })).toHaveCount(0);
	// Its prices are text: no Add price, no Archive, and a line saying who can.
	const prices = page.locator("#prices").locator("..");
	await expect(prices.getByRole("button", { name: "Add price" })).toHaveCount(0);
	await expect(prices.getByRole("link", { name: "Archive" })).toHaveCount(0);
	if ((await page.locator("[data-course-prices-admin]").count()) > 0) {
		await expect(page.locator("[data-prices-read-only]")).toContainText("owners and admins");
	}
});

test("removing an admin asks first, and a page with nothing to show says so (#582)", async ({
	page,
	browser,
}) => {
	test.skip(
		!EMAIL || !PASSWORD || !VIEWER_EMAIL || !VIEWER_PASSWORD || !KEY || !PROJECT,
		"MONOPANE_ADMIN_*, MONOPANE_VIEWER_* or the project's key are not set",
	);
	test.setTimeout(180_000);
	const stamp = Date.now();
	const email = `sam.${stamp}@example.com`;
	const person = await toApi<{ id: string }>(page.request, "/users", {
		externalId: `empty-${stamp}`,
		email,
		displayName: "Sam Example",
	});
	await signInAsAdmin(page);

	// Removing an admin asks first.
	await page.goto("/admin/users/admins");
	await page.getByLabel("Their email address").fill(email);
	await page.getByRole("button", { name: "Add admin" }).click();
	const row = page.locator(`[data-admin-local-admin="${email}"]`);
	const ask = page.getByRole("alertdialog", { name: "Remove Sam Example as an admin?" });
	const menu = row.getByLabel("Actions for Sam Example", { exact: true });
	// The company is asked only of a Recipient (#1076).
	await expect(page.getByLabel("Company", { exact: true })).toBeHidden();
	// A row's role changes in a form of its own, from its menu.
	await menu.click();
	await row.getByRole("link", { name: "Change role" }).click();
	const change = page.getByRole("region", { name: "Change the role of Sam Example" });
	await change.getByRole("radio", { name: /^Viewer/ }).check();
	await change.getByRole("button", { name: "Save" }).click();
	await expect(page.locator("[data-admin-done]")).toHaveText("Role changed.");
	await expect(row).toContainText("Viewer");
	await menu.click();
	await row.getByRole("button", { name: "Remove" }).click();
	await ask.getByRole("button", { name: "Cancel" }).click();
	await expect(row).toHaveCount(1);
	await menu.click();
	await row.getByRole("button", { name: "Remove" }).click();
	await ask.getByRole("button", { name: "Remove", exact: true }).click();
	await expect(page.locator("[data-admin-done]")).toHaveText("No longer an admin.");
	await expect(row).toHaveCount(0);

	// An address nobody has is added as a person, and made an admin, in one step.
	const fresh = `new.admin.${stamp}@example.com`;
	await page.getByLabel("Their email address").fill(fresh);
	await page.getByRole("button", { name: "Add admin" }).click();
	await expect(page.locator(`[data-admin-local-admin="${fresh}"]`)).toHaveCount(1);

	// A path with no courses, seen by a viewer.
	const path = await toApi<{ id: string }>(page.request, "/paths", {
		title: `Empty path ${stamp}`,
		slug: `empty-path-${stamp}`,
	});
	const viewer = await (await browser.newContext()).newPage();
	await signInAsAdmin(viewer, { email: VIEWER_EMAIL, password: VIEWER_PASSWORD });
	await viewer.goto(`/admin/paths/${path.id}`);
	await expect(viewer.getByText("No courses in this path yet")).toBeVisible();
	await viewer.context().close();

	// Nothing published: every course and path goes to draft for a moment, and back.
	const setStatus = async (what: string, status: "draft" | "published") => {
		const response = await page.request.patch(`${API_URL}/projects/${PROJECT}${what}`, {
			headers: { Authorization: `Bearer ${KEY}` },
			data: { status },
		});
		expect(response.ok(), `PATCH ${what} ${status}`).toBe(true);
	};
	const published: string[] = [];
	for (const kind of ["courses", "paths"]) {
		const all = await fromApi<{ data: { id: string; status: string }[]; hasMore: boolean }>(
			page.request,
			`/${kind}?limit=100`,
		);
		expect(all.hasMore).toBe(false);
		for (const item of all.data) {
			if (item.status === "published") published.push(`/${kind}/${item.id}`);
		}
	}
	try {
		for (const what of published) await setStatus(what, "draft");
		await page.goto(`/admin/users/${person.id}`);
		await expect(
			page.getByText("There is no published course or path to enroll them in yet."),
		).toBeVisible();
		await expect(page.getByRole("link", { name: "Create a course" })).toBeVisible();
		for (const [address, title] of [
			["/admin/training/assign", "Nothing to assign yet"],
			["/admin/training/rules/new", "Nothing to make a rule for yet"],
		] as const) {
			await page.goto(address);
			await expect(page.getByText(title)).toBeVisible();
			await expect(page.getByRole("link", { name: "Create a course" })).toBeVisible();
			await expect(page.getByLabel("Course or path")).toHaveCount(0);
		}
	} finally {
		for (const what of published) await setStatus(what, "published");
	}
});
