import AxeBuilder from "@axe-core/playwright";
import { type Page, expect, test } from "@playwright/test";

/**
 * The whole user journey against a real Monopane API, in demo mode:
 * catalogue, sign in, enrol, reading, quiz, completion, credential, and a
 * learning path of two courses with its own credential.
 *
 * The API key (if the test is told it) and the quiz answers must never reach
 * the browser, and the browser must never call the Monopane API. Both are
 * checked on every page the journey visits.
 */

const API_KEY = process.env.MONOPANE_API_KEY ?? "";
const API_URL = process.env.MONOPANE_API_URL ?? "https://api.monopane.io";
const COURSE = "/courses/academy-tour";
const PATH = "/paths/academy-basics";

/** Text that only exists in the quiz's answer keys (see seed/demo-course.mjs). */
const ANSWER_KEY_FIELDS = [
	"correctAnswer",
	"correctAnswers",
	"acceptedAnswers",
	"acceptedPatterns",
];

const requests: string[] = [];
const pagesSeen: { url: string; html: string }[] = [];

function watch(page: Page) {
	page.on("request", (request) => requests.push(request.url()));
	// The site swaps pages in place: after the first, a page arrives as a
	// response to a request the page made, with no "load". Every HTML response
	// is read, so each page is checked exactly as the server sent it.
	page.on("response", async (response) => {
		if (!(response.headers()["content-type"] ?? "").includes("text/html")) return;
		const html = await response.text().catch(() => null);
		if (html) pagesSeen.push({ url: response.url(), html });
	});
	page.on("load", async () => {
		// A page that is left the moment it loads (a redirect after a form post)
		// cannot be read: it is skipped, and the page it led to is read instead.
		const html = await page.content().catch(() => null);
		if (html !== null) pagesSeen.push({ url: page.url(), html });
	});
}

/**
 * The paths of the responses that came from the server, not from the
 * browser's cache: a page fetched ahead and then used is counted once.
 */
async function fromServer(page: Page): Promise<() => string[]> {
	const cdp = await page.context().newCDPSession(page);
	await cdp.send("Network.enable");
	const paths: string[] = [];
	cdp.on("Network.responseReceived", ({ response }) => {
		if (response.fromDiskCache || response.fromPrefetchCache || response.fromServiceWorker) return;
		paths.push(new URL(response.url).pathname);
	});
	return () => paths;
}

/** The page the router swapped in is all in: until then no link's page is fetched ahead. */
const settled = (page: Page) =>
	expect(page.locator("html")).not.toHaveAttribute("data-navigating", /.*/);

test.describe.configure({ mode: "serial" });

test("a signed-out page fetched ahead on hover is used on click, not fetched again", async ({
	page,
}) => {
	const home = await page.goto("/");
	expect(home?.headers()["cache-control"]).toBe("public, max-age=10, s-maxage=10");
	const served = await fromServer(page);
	const link = page
		.locator("[data-course-tile]")
		.getByRole("link", { name: "A tour of this academy" });
	const ahead = page.waitForResponse((response) => new URL(response.url()).pathname === COURSE);
	await link.hover();
	const prefetched = await ahead;
	expect(prefetched.headers()["cache-control"]).toBe("public, max-age=10, s-maxage=10");
	expect(prefetched.headers().vary).toContain("Cookie");

	await link.click();
	await expect(page).toHaveURL(COURSE);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("A tour of this academy");
	expect(served().filter((path) => path === COURSE)).toHaveLength(1);
});

test("a signed-out visitor can browse, and is asked to sign in for a lesson", async ({ page }) => {
	watch(page);
	await page.goto("/");
	await expect(page.getByRole("heading", { level: 2, name: "Courses" })).toBeVisible();
	// "My learning" is for signed-in users, and so is the course in the header.
	await expect(page.getByRole("link", { name: "My learning" })).toHaveCount(0);
	await expect(page.locator("[data-continue]")).toHaveCount(0);
	await expect(
		page.locator("[data-course-tile]").getByRole("link", { name: "A tour of this academy" }),
	).toBeVisible();
	// Drafts are not listed.
	await expect(page.getByText("Unpublished")).toHaveCount(0);
	// The tile shows the course's topic and how long it takes.
	const tile = page.locator("[data-course-tile]").filter({ hasText: "A tour of this academy" });
	await expect(tile.locator("[data-course-duration]")).toHaveText("10 min");
	// Its level and languages, as the course states them (#361): its own and the French it is translated into (#610).
	await expect(tile.locator("[data-course-level]")).toHaveText("Beginner");
	await expect(tile.locator("[data-course-language]")).toHaveText("English and French");
	await expect(tile.getByRole("link", { name: "Getting started" })).toBeVisible();
	// The catalogue can be narrowed to a topic; an unknown topic shows everything.
	await page
		.getByRole("navigation", { name: "Filter courses by topic" })
		.getByRole("link", { name: "Getting started" })
		.click();
	await expect(page).toHaveURL(/\?tag=Getting(%20|\+)started/);
	await expect(page.getByRole("heading", { level: 2 })).toHaveText("Courses: Getting started");
	await expect(page.locator("[data-course-tile]")).toHaveCount(1);
	await page.goto("/?tag=No-such-topic");
	await expect(page.getByRole("heading", { level: 2 }).first()).toHaveText("Courses");
	// The whole catalogue lists the learning paths too.
	await expect(
		page.locator("[data-paths-list]").getByRole("link", { name: "Academy basics" }),
	).toBeVisible();
	await page.goto("/");
	// Demo mode says so on every page.
	await expect(page.locator("[data-demo-notice]")).toContainText("Not for production");

	await page
		.locator("[data-course-tile]")
		.getByRole("link", { name: "A tour of this academy" })
		.click();
	await expect(page).toHaveURL(COURSE);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("A tour of this academy");
	await expect(page.getByText("Welcome", { exact: true })).toBeVisible();
	await expect(page.getByText("Quizzes", { exact: true })).toBeVisible();
	await expect(page.getByText("Unpublished")).toHaveCount(0);
	await expect(page.locator("[data-demo-notice]")).toBeVisible();
	// Who it is for and what it teaches.
	await expect(page.locator("[data-course-audience]")).toHaveText("For anyone new to this academy");
	await expect(
		page.getByRole("region", { name: "What you'll learn" }).getByRole("listitem"),
	).toHaveCount(3);

	// Enrolling needs an account: the visitor is sent to sign in and brought back.
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("every page shares a picture: the academy's card, and each course's own with its title (#1158)", async ({
	page,
	request,
}) => {
	await page.goto("/");
	const home = page.locator('meta[property="og:image"]');
	await expect(home).toHaveAttribute("content", /\/card\.png$/);
	await expect(page.locator('meta[name="twitter:card"]')).toHaveAttribute(
		"content",
		"summary_large_image",
	);
	// A course without a picture is drawn on a cover of the brand's colours.
	await expect(
		page
			.locator("[data-course-tile]")
			.filter({ hasText: "A tour of this academy" })
			.locator("[data-cover]"),
	).toBeVisible();
	await page.goto(COURSE);
	const card = await page.locator('meta[property="og:image"]').getAttribute("content");
	expect(card).toMatch(/\/courses\/academy-tour\/card\.png$/);
	await page.goto("/paths/academy-basics");
	const path = await page.locator('meta[property="og:image"]').getAttribute("content");
	expect(path).toMatch(/\/paths\/academy-basics\/card\.png$/);
	for (const address of [
		card as string,
		path as string,
		(await home.getAttribute("content")) ?? "",
	]) {
		const picture = await request.get(new URL(address).pathname);
		expect(picture.status(), address).toBe(200);
		expect(picture.headers()["content-type"]).toBe("image/png");
		const png = await picture.body();
		// A PNG, 1200 by 630.
		expect(png.subarray(1, 4).toString()).toBe("PNG");
		expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
	}
	expect((await request.get("/courses/no-such-course/card.png")).status()).toBe(404);
});

test("drafts are not reachable by address", async ({ page }) => {
	const course = await page.goto("/courses/unpublished-course");
	expect(course?.status()).toBe(404);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Page not found");

	const lesson = await page.goto(`${COURSE}/lsn_doesnotexist000000000000`);
	expect(lesson?.status()).toBe(404);
});

test("the user flow, from sign-in to a verified credential", async ({ page, browser }) => {
	watch(page);
	// A new user each run, so the test can be repeated against one project.
	const email = `user-${Date.now()}@example.com`;

	// --- Sign in (demo mode) -------------------------------------------------
	await page.goto(`/sign-in?next=${encodeURIComponent(COURSE)}`);
	await expect(page.locator("[data-demo-notice]")).toBeVisible();
	await page.getByLabel("Your name").fill("Ada Lovelace");
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(COURSE);
	await expect(page.locator("[data-signed-in-as]")).toHaveText("Ada Lovelace");

	// --- Enrol, twice --------------------------------------------------------
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	// A free course opens at its first lesson, the enrolment said in a toast.
	await expect(page).toHaveURL(new RegExp(`${COURSE}/[^/?]+\\?enrolled=1$`));
	await expect(page.locator("[data-enrolled]")).toBeVisible();
	await page.goto(COURSE);
	await expect(page.locator("[data-course-progress]")).toContainText("0 of 6 activities done");
	// Posting the enrol form again (a double click, a resubmitted form) is harmless.
	const again = await page.request.post(COURSE, {
		headers: { Origin: new URL(page.url()).origin },
		form: {},
	});
	expect(again.ok()).toBe(true);
	await page.reload();
	await expect(page.locator("[data-course-progress]")).toContainText("0 of 6 activities done");

	// --- A reading -----------------------------------------------------------
	await page.getByRole("link", { name: "Start the course" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Welcome");
	// What the lesson teaches, and how long it takes (#361).
	await expect(page.getByRole("region", { name: "In this lesson" })).toContainText(
		"Tell readings, videos, links and quizzes apart",
	);
	await expect(page.locator("[data-lesson-duration]")).toHaveText("About 4 min");
	const reading = page.locator("[data-activity=reading]").first();
	await expect(reading.locator("[data-state]")).toHaveText("Not done");
	await expect(reading).toContainText("This site is an academy");
	await reading.getByRole("button", { name: "Mark as read" }).click();
	await expect(reading.locator("[data-state]")).toHaveText("Done");
	// It is recorded in Monopane, not in the page: a reload still shows it done.
	await page.reload();
	await expect(reading.locator("[data-state]")).toHaveText("Done");
	await expect(reading.getByRole("button", { name: "Mark as read" })).toHaveCount(0);
	// The user's reads carry their bookmark (lib/bookmark.ts), kept in a cookie
	// that holds nothing else and that scripts cannot read.
	const bookmark = (await page.context().cookies()).find((c) => c.name.endsWith("site_bookmark"));
	expect(bookmark?.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}$/);
	expect(bookmark?.httpOnly).toBe(true);
	expect(bookmark?.sameSite).toBe("Lax");

	// --- A video -------------------------------------------------------------
	const video = page.locator("[data-activity=video]");
	await expect(video.locator("[data-state]")).toHaveText("Not watched");
	// A YouTube address is shown in YouTube's no-cookie player, on the page.
	await expect(video.locator("iframe")).toHaveAttribute(
		"src",
		"https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
	);
	// Its transcript is under it, closed until asked for (#361).
	const transcript = video.getByRole("region", {
		name: "Transcript of A video, to show how one looks",
	});
	await expect(transcript).toBeHidden();
	await video.locator("summary", { hasText: "Transcript" }).click();
	await expect(transcript).toContainText("This film has no dialogue");
	// So are its chapters; a host's player cannot be moved from the page, so they are times only.
	await video.locator("summary", { hasText: "Chapters" }).click();
	const chapters = video.getByRole("list", { name: "Chapters of A video, to show how one looks" });
	await expect(chapters.getByRole("listitem")).toHaveCount(3);
	await expect(chapters.getByRole("listitem").nth(1)).toContainText("2:00");
	await expect(chapters.getByRole("listitem").nth(1)).toContainText("The meadow");
	await video.getByRole("button", { name: "Mark as watched" }).click();
	await expect(video.locator("[data-state]")).toHaveText("Watched");

	// --- A link --------------------------------------------------------------
	// The course page is fetched ahead while the pointer rests on its link,
	// before the activity is done. Sending a form drops the page kept for the
	// click, so the click fetches it again and it shows the progress made in
	// between.
	const served = await fromServer(page);
	await settled(page);
	const toCourse = page
		.getByRole("navigation", { name: "Course contents" })
		.getByRole("link", { name: "A tour of this academy" });
	const ahead = page.waitForResponse((response) => new URL(response.url()).pathname === COURSE);
	await toCourse.hover();
	expect((await ahead).headers()["cache-control"]).toBe("private, no-store");

	const link = page.locator("[data-activity=external_link]");
	await expect(link.getByRole("link", { name: "https://monopane.io" })).toBeVisible();
	await link.getByRole("button", { name: "Mark as done" }).click();
	await expect(link.locator("[data-state]")).toHaveText("Done");

	await toCourse.click();
	await expect(page).toHaveURL(COURSE);
	await expect(page.locator("[data-course-progress]")).toContainText("3 of 6 activities done");
	await expect(page.locator("[data-lesson-state=done]")).toHaveCount(1);
	expect(served().filter((path) => path === COURSE)).toHaveLength(2);

	// --- My learning, part way through ---------------------------------------
	// With no form sent in between, the page fetched ahead is the one shown:
	// asked for once, though the browser keeps nothing of a signed-in page.
	const myLearning = page
		.getByRole("navigation", { name: "Main" })
		.getByRole("link", { name: "My learning" });
	await settled(page);
	const fetched = page.waitForResponse(
		(response) => new URL(response.url()).pathname === "/my-learning",
	);
	await myLearning.hover();
	expect((await fetched).headers()["cache-control"]).toBe("private, no-store");
	await myLearning.click();
	await expect(page).toHaveURL("/my-learning");
	expect(served().filter((path) => path === "/my-learning")).toHaveLength(1);
	const inProgress = page.locator("[data-in-progress]");
	await expect(inProgress).toContainText("A tour of this academy");
	await expect(inProgress).toContainText("3 of 6 activities done");
	await expect(page.locator("[data-completed]")).toHaveCount(0);
	// The course's tile on the home page says the same, with a ring.
	await page.goto("/");
	const tourTile = page.locator("[data-course-tile]").filter({ hasText: "A tour of this academy" });
	await expect(tourTile.locator("[data-course-progress]")).toHaveText("3 of 6 done");
	await expect(tourTile.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "50");
	// The header holds it as well, with Continue to the first lesson not finished.
	const current = page.locator("[data-continue]");
	await expect(current.getByRole("heading", { level: 2 })).toHaveText("A tour of this academy");
	await expect(current.locator("[data-course-progress]")).toHaveText("3 of 6 activities done");
	await current.getByRole("link", { name: "Continue" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quizzes");
	await page.goto("/my-learning");
	// "Continue" goes to the first lesson that is not finished.
	await inProgress.getByRole("link", { name: "Continue" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Quizzes");
	// The curriculum beside the lesson shows where the user is and what is done.
	const curriculum = page.getByRole("navigation", { name: "Course contents" });
	await expect(curriculum.getByRole("link", { name: "Quizzes" })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await expect(curriculum.locator("[data-outline=open] [data-lesson-state=done]")).toHaveCount(1);
	await page.goto(COURSE);

	// --- The quiz: fail, then pass -------------------------------------------
	await page.getByRole("link", { name: "Quizzes" }).click();
	const quizReading = page.locator("[data-activity=reading]");
	await quizReading.getByRole("button", { name: "Mark as read" }).click();
	// The page is swapped in place, so wait for it before filling in the quiz.
	await expect(quizReading.locator("[data-state]")).toHaveText("Done");
	const quiz = page.locator("[data-activity=quiz]");
	await expect(quiz.locator("[data-state]")).toHaveText("Not attempted");
	// Every kind of question is drawn, and the picture with its description.
	for (const kind of [
		"multiple_choice",
		"multi_select",
		"short_answer",
		"matching",
		"ordering",
		"numeric",
	]) {
		await expect(quiz.locator(`[data-question=${kind}]`)).toHaveCount(1);
	}
	await expect(quiz.locator("[data-question=fill_in_blank]")).toHaveCount(2);
	await expect(quiz.getByRole("img", { name: /The Monopane logo/ })).toBeVisible();

	// Explanations come only with a result.
	await expect(quiz.locator("[data-explanation]")).toHaveCount(0);

	// A wrong attempt.
	await quiz.getByLabel("Modules").check();
	await quiz.getByLabel("Webinar").check();
	await quiz.getByRole("textbox", { name: /A course is complete/ }).fill("module");
	await quiz.getByRole("textbox", { name: /In a few words/ }).fill("Nothing at all");
	await quiz.getByRole("button", { name: "Submit answers" }).click();
	await expect(quiz.locator("[data-quiz-result=failed]")).toContainText("You scored 0%");
	await expect(quiz.locator("[data-quiz-result=failed]")).toContainText("You need 75% to pass");
	await expect(quiz.locator("[data-state]").first()).toHaveText("Not passed yet");
	// Each question that has one says why the answer is what it is.
	await expect(quiz.locator("[data-question=multiple_choice] [data-explanation]")).toContainText(
		"A lesson is a list of activities",
	);
	await expect(quiz.locator("[data-question=short_answer] [data-explanation] strong")).toHaveText(
		"credential",
	);
	await expect(quiz.locator("[data-explanation]")).toHaveCount(2);
	// No limit on this quiz: nothing counts attempts or asks to wait.
	await expect(quiz.locator("[data-quiz-attempts], [data-quiz-blocked]")).toHaveCount(0);
	// The attempt is still in the form, ready to be corrected.
	await expect(quiz.getByLabel("Modules")).toBeChecked();
	await expect(quiz.getByLabel("Webinar")).toBeChecked();
	await expect(quiz.getByRole("textbox", { name: /A course is complete/ })).toHaveValue("module");
	await expect(quiz.getByRole("textbox", { name: /In a few words/ })).toHaveValue("Nothing at all");
	await quiz.getByLabel("Webinar").uncheck();

	// It can be taken again.
	await quiz.getByLabel("Activities").check();
	for (const option of ["Reading", "Quiz", "Link"])
		await quiz.getByLabel(option, { exact: true }).check();
	await quiz.getByRole("textbox", { name: /A course is complete/ }).fill("Activity");
	await quiz
		.getByRole("textbox", { name: /In a few words/ })
		.fill("You get a credential with a code");
	await quiz.getByRole("combobox", { name: "A module" }).selectOption("Lessons");
	await quiz.getByRole("combobox", { name: "A lesson" }).selectOption("Activities");
	await quiz.getByRole("combobox", { name: "A quiz" }).selectOption("Questions");
	for (const [place, item] of [
		"Enroll in the course",
		"Work through its lessons",
		"Get your credential",
	].entries()) {
		await quiz.getByRole("combobox", { name: item }).selectOption({ index: place + 1 });
	}
	await quiz.getByRole("textbox", { name: /What score do you need/ }).fill("75");
	await quiz.getByRole("textbox", { name: /What is it called/ }).fill("Monopane");
	await quiz.getByRole("button", { name: "Submit answers again" }).click();
	await expect(quiz.locator("[data-quiz-result=passed]")).toContainText("You scored 100%");
	await expect(quiz.locator("[data-state]").first()).toHaveText("Passed");

	// --- The last activity completes the course ------------------------------
	await page.getByRole("link", { name: "Next: Your credential" }).click();
	await page.getByRole("button", { name: "Mark as read" }).click();
	await expect(page.locator("[data-course-complete]")).toBeVisible();
	await expect(page.locator("[data-course-complete] [data-button=primary]")).toHaveText(
		"See your certificate",
	);

	// --- Completion and the credential ---------------------------------------
	await page.getByRole("link", { name: "See your certificate" }).click();
	await expect(page).toHaveURL(`${COURSE}/complete`);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(
		"You completed A tour of this academy",
	);
	const code = (await page.locator("[data-credential-code]").innerText()).trim();
	expect(code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
	// Coming back gives the same credential, not a second one.
	await page.reload();
	await expect(page.locator("[data-credential-code]")).toHaveText(code);

	// The certificate carries the share actions, not a raw address.
	await expect(
		page.locator("[data-credential-share]").getByRole("link", { name: "Add to LinkedIn" }),
	).toBeVisible();
	await expect(page.getByRole("button", { name: "Copy link" })).toBeVisible();

	// The certificate names the user and the course.
	await expect(page.locator("[data-credential]")).toContainText("Ada Lovelace");
	await expect(page.locator("[data-credential]")).toContainText("A tour of this academy");

	await page.goto(COURSE);
	await expect(page.locator("[data-course-progress]")).toContainText(
		"You have completed this course",
	);
	await expect(page.locator("[data-lesson-state=done]")).toHaveCount(3);

	// --- My learning, finished -----------------------------------------------
	await page.goto("/my-learning");
	await expect(page.locator("[data-in-progress]")).toHaveCount(0);
	const finished = page.locator("[data-completed]");
	await expect(finished).toContainText("A tour of this academy");
	await expect(finished.getByRole("link", { name: "See your certificate" })).toHaveAttribute(
		"href",
		`${COURSE}/complete`,
	);
	// The home page marks it too, and its header no longer offers it.
	await page.goto("/");
	await expect(
		page.locator("[data-course-tile]").filter({ hasText: "A tour of this academy" }),
	).toContainText("Completed");
	await expect(
		page.locator("[data-continue]").filter({ hasText: "A tour of this academy" }),
	).toHaveCount(0);

	// --- Anyone can verify it, signed out ------------------------------------
	const stranger = await browser.newContext();
	const verifyPage = await stranger.newPage();
	watch(verifyPage);
	await verifyPage.goto(`/credentials/${code}`);
	const valid = verifyPage.locator("[data-credential-valid]");
	await expect(valid).toContainText("A tour of this academy");
	await expect(valid).toContainText("Ada Lovelace");
	await expect(valid).toContainText(code);
	await expect(verifyPage.getByRole("heading", { level: 1 })).toHaveText(
		"This credential is valid",
	);
	// The stranger learns the name and nothing else.
	expect(await verifyPage.content()).not.toContain(email);

	// It can be shared: added to a LinkedIn profile, downloaded as a signed
	// Open Badge, and checked by a verifier that is not this site.
	const share = verifyPage.locator("[data-credential-share]");
	const linkedIn = new URL(
		(await share.getByRole("link", { name: "Add to LinkedIn" }).getAttribute("href")) ?? "",
	);
	expect(linkedIn.origin + linkedIn.pathname).toBe("https://www.linkedin.com/profile/add");
	const issued = new Date();
	expect(Object.fromEntries(linkedIn.searchParams)).toEqual({
		startTask: "CERTIFICATION_NAME",
		name: "A tour of this academy",
		organizationName: await valid
			.locator("dt", { hasText: "Issued by" })
			.locator("xpath=following-sibling::dd")
			.innerText(),
		issueYear: String(issued.getUTCFullYear()),
		issueMonth: String(issued.getUTCMonth() + 1),
		certUrl: new URL(`/credentials/${code}`, verifyPage.url()).href,
		certId: code,
	});
	expect(linkedIn.searchParams.get("organizationName")).not.toBe("");
	await expect(share.getByRole("link", { name: "Verify" })).toHaveAttribute(
		"href",
		/^https:\/\/verifybadge\.org\//,
	);
	// The download is the signed file itself, from this site: a compact JWS
	// whose middle part is the credential.
	const downloadHref = await share.getByRole("link", { name: "Download" }).getAttribute("href");
	expect(downloadHref).toBe(`/credentials/${code}/open-badge.jwt`);
	const file = await verifyPage.request.get(downloadHref ?? "");
	expect(file.status()).toBe(200);
	expect(file.headers()["content-disposition"]).toBe(
		`attachment; filename="a-tour-of-this-academy-${code}.jwt"`,
	);
	const parts = (await file.text()).split(".");
	expect(parts).toHaveLength(3);
	const badge = JSON.parse(Buffer.from(parts[1] ?? "", "base64url").toString("utf8"));
	expect(badge.type).toEqual(["VerifiableCredential", "OpenBadgeCredential"]);
	expect(badge.name).toBe("A tour of this academy");
	expect(badge.credentialSubject.identifier[0].identityHash).toBe("Ada Lovelace");
	expect(JSON.stringify(badge)).not.toContain(email);
	// A link to the page previews as the credential.
	await expect(verifyPage.locator('meta[property="og:title"]')).toHaveAttribute(
		"content",
		"A tour of this academy: credential",
	);
	await expect(verifyPage.locator('meta[property="og:description"]')).toHaveAttribute(
		"content",
		/^Ada Lovelace completed A tour of this academy\. Issued by .+ on \d+ \w+ \d{4}\.$/,
	);
	const picture = badge.credentialSubject.achievement.image?.id;
	if (picture) {
		await expect(verifyPage.locator('meta[property="og:image"]')).toHaveAttribute(
			"content",
			picture,
		);
	}

	const unknown = await verifyPage.goto("/credentials/AAAA-BBBB-CCCC-DDDD");
	expect(unknown?.status()).toBe(404);
	await expect(verifyPage.locator("[data-credential-invalid]")).toBeVisible();
	// Nothing to share, and no file, for a code that is not a credential's.
	await expect(verifyPage.locator("[data-credential-share]")).toHaveCount(0);
	await expect(verifyPage.getByRole("link", { name: "Add to LinkedIn" })).toHaveCount(0);
	const noFile = await verifyPage.request.get("/credentials/AAAA-BBBB-CCCC-DDDD/open-badge.jwt");
	expect(noFile.status()).toBe(404);
	await stranger.close();

	// --- A learning path, after its first course -----------------------------
	await page.goto("/");
	await page.locator("[data-paths-list]").getByRole("link", { name: "Academy basics" }).click();
	await expect(page).toHaveURL(PATH);
	await expect(page.locator("[data-path-step]")).toHaveCount(2);
	await page.getByRole("button", { name: "Enroll in this path" }).click();
	await expect(page).toHaveURL(PATH);
	// The tour is completed already, so the second course is open and the user is enrolled in it.
	await expect(page.locator("[data-path-progress]")).toContainText("1 of 2 courses completed");
	await expect(page.locator("[data-path-step=done]")).toHaveCount(1);
	await expect(page.locator("[data-path-step=started]")).toHaveCount(1);
	await page.getByRole("link", { name: "Continue" }).click();
	await expect(page).toHaveURL("/courses/taking-a-path");
	await page.getByRole("link", { name: "Start the course" }).click();
	await page.getByRole("button", { name: "Mark as read" }).click();
	await expect(page.locator("[data-course-complete]")).toBeVisible();

	await page.goto(PATH);
	await expect(page.locator("[data-path-progress]")).toContainText("You have completed this path");
	await page.getByRole("link", { name: "See your certificate" }).click();
	await expect(page).toHaveURL(`${PATH}/complete`);
	await expect(page.locator("[data-credential]")).toContainText("Academy basics");
	await expect(page.locator("[data-credential]")).toContainText("Ada Lovelace");
	const pathCode = (await page.locator("[data-credential-code]").innerText()).trim();
	expect(pathCode).not.toBe(code);

	await page.goto("/my-learning");
	await expect(page.locator("[data-paths]")).toContainText("Academy basics");
	await expect(page.locator("[data-paths]")).toContainText("Completed on");

	const checker = await browser.newContext();
	const checkPage = await checker.newPage();
	watch(checkPage);
	await checkPage.goto(`/credentials/${pathCode}`);
	const pathValid = checkPage.locator("[data-credential-valid]");
	await expect(pathValid).toContainText("Path");
	await expect(pathValid).toContainText("Academy basics");
	await checker.close();

	// --- Sign out ------------------------------------------------------------
	// Signing out is in the account menu, behind the avatar.
	// The header holds the visible name in its accessible name (WCAG 2.5.3).
	expect(
		(
			await new AxeBuilder({ page })
				.include("header")
				.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
				.analyze()
		).violations,
	).toEqual([]);
	await page.locator("summary:has([data-signed-in-as])").click();
	await page.getByRole("button", { name: "Sign out" }).click();
	// It says so, on the same block as "not found", and offers a way back in.
	await expect(page).toHaveURL(/\/signed-out$/);
	await expect(page.locator("[data-signed-out]")).toContainText("You are signed out");
	// The bookmark went with the session.
	expect((await page.context().cookies()).map((c) => c.name)).not.toContainEqual(
		expect.stringMatching(/site_bookmark$/),
	);
	await expect(page.getByRole("link", { name: "Sign in again" })).toHaveAttribute(
		"href",
		"/sign-in",
	);
	await expect(page.getByRole("banner").getByRole("link", { name: "Sign in" })).toBeVisible();
	await page.goto(`${COURSE}/complete`);
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	await page.goto("/my-learning");
	await expect(page).toHaveURL(/\/sign-in\?next=/);
});

test("the header holds the course worked on last, not the one enrolled in last", async ({
	page,
}) => {
	await page.goto(`/sign-in?next=${encodeURIComponent(COURSE)}`);
	await page.getByLabel("Your name").fill("Grace Hopper");
	await page.getByLabel("Email address").fill(`two-${Date.now()}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(page).toHaveURL(/\/courses\/[^/]+\/[^/?]+\?enrolled=1$/);
	// Timestamps are kept to the second: each step has to land in a later one.
	await page.waitForTimeout(1100);
	await page.goto("/courses/taking-a-path");
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(page).toHaveURL(/\/courses\/[^/]+\/[^/?]+\?enrolled=1$/);
	const current = page.locator("[data-continue]").getByRole("heading", { level: 2 });
	await page.goto("/");
	await expect(current).toHaveText("Taking a path");
	await page.waitForTimeout(1100);
	await page.goto(COURSE);
	await page.getByRole("link", { name: "Start the course" }).click();
	const reading = page.locator("[data-activity=reading]").first();
	await reading.getByRole("button", { name: "Mark as read" }).click();
	await expect(reading.locator("[data-state]")).toHaveText("Done");
	await page.goto("/");
	await expect(current).toHaveText("A tour of this academy");
});

test("nothing secret reached the browser", async () => {
	expect(pagesSeen.length).toBeGreaterThan(10);

	// The browser only ever talked to the site itself.
	const apiHost = new URL(API_URL).host;
	const offSite = requests.filter((url) => new URL(url).host === apiHost);
	expect(offSite, "the browser must never call the Monopane API").toEqual([]);

	for (const { url, html } of pagesSeen) {
		expect(html, `an API key in ${url}`).not.toMatch(/mpk_(live|test)_/);
		if (API_KEY) expect(html, `the API key in ${url}`).not.toContain(API_KEY);
		for (const field of ANSWER_KEY_FIELDS) {
			expect(html, `quiz answer keys in ${url}`).not.toContain(field);
		}
	}
});
