import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Access codes, against a real Monopane API: an admin makes two codes of one
 * person each for a course with a price; a user redeems one at /redeem
 * (signing in on the way, the code kept) and opens the course without
 * paying; a second user is refused the code already used; the code's page
 * shows who used it; and Take back access ends the first user's access.
 *
 * It needs what the selling test needs (a project that can take payments,
 * MONOPANE_SETUP_API_KEY to put a price on the course) and the admin to
 * sign in as. Without them it is skipped (SELLING_TEST=required makes that
 * a failure instead).
 */

const SETUP_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/$/, "");
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

const stamp = Date.now().toString(36);
const SLUG = `coded-course-${stamp}`;
const TITLE = `Course with codes ${stamp}`;
const COURSE = `/courses/${SLUG}`;
const COMPANY = `Acme ${stamp}`;
const FIRST = { name: "Ada Lovelace", email: `ada-${stamp}@example.com` };
const SECOND = { name: "Alan Turing", email: `alan-${stamp}@example.com` };

let ready = false;

async function api(request: APIRequestContext, method: string, path: string, data?: unknown) {
	const response = await request.fetch(`${API_URL}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${SETUP_KEY}`, "Content-Type": "application/json" },
		data: data === undefined ? undefined : JSON.stringify(data),
	});
	const body = await response.json().catch(() => null);
	return { status: response.status(), body };
}

/**
 * A user signs in (demo sign-in) on their way to `next`, and lands there.
 * `sentThere`: `next` itself sends a signed-out visitor to sign in.
 */
async function signIn(
	page: Page,
	next: string,
	person: { name: string; email: string },
	sentThere = true,
) {
	await page.goto(sentThere ? next : `/sign-in?next=${encodeURIComponent(next)}`);
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	await page.getByLabel("Your name").fill(person.name);
	await page.getByLabel("Email address").fill(person.email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${next.replace(/[/?.]/g, "\\$&")}$`));
}

/** Sign in to the admin area as the person who runs the project, landing on `path`. */
async function adminSignIn(page: Page, path: string) {
	await page.goto(path);
	await expect(page).toHaveURL(new RegExp(`^${API_URL.replace(/[.]/g, "\\.")}/oauth/authorize`));
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(new RegExp(`${path.replace(/[/]/g, "\\/")}$`));
}

async function freshPage(browser: Browser): Promise<Page> {
	return (await browser.newContext()).newPage();
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
	const required = process.env.SELLING_TEST === "required";
	if (!SETUP_KEY || !PROJECT || !EMAIL || !PASSWORD) {
		if (required) throw new Error("The setup key, project or admin to sign in as is not set");
		return;
	}
	const payments = await api(request, "GET", "/payments");
	if (payments.status !== 200 || payments.body?.ready !== true) {
		if (required)
			throw new Error(`The project cannot take payments: ${JSON.stringify(payments.body)}`);
		return;
	}
	// A published course of one lesson with one reading, and a price on it.
	const course = await api(request, "POST", "/courses", { title: TITLE, slug: SLUG });
	expect(course.status, JSON.stringify(course.body)).toBe(201);
	const courseId = course.body.id;
	const lesson = await api(request, "POST", `/courses/${courseId}/lessons`, { title: "One" });
	const lessonPath = `/courses/${courseId}/lessons/${lesson.body.id}`;
	const activity = await api(request, "POST", `${lessonPath}/activities`, {
		type: "reading",
		title: "Read this",
		config: { content: "Welcome, Acme." },
	});
	const published = { status: "published" };
	await api(request, "PATCH", `${lessonPath}/activities/${activity.body.id}`, published);
	await api(request, "PATCH", lessonPath, published);
	expect((await api(request, "PATCH", `/courses/${courseId}`, published)).status).toBe(200);
	const offer = await api(request, "POST", "/offers", {
		courseId,
		name: "Lifetime access",
		amount: 4900,
		currency: "usd",
	});
	expect(offer.status, JSON.stringify(offer.body)).toBe(201);
	ready = true;
});

let codes: string[] = [];
let codePage = "";

test("an admin makes a code for each person, for a course with a price", async ({ page }) => {
	test.skip(!ready, "No project that can take payments, or no admin to sign in as");
	await adminSignIn(page, "/admin/access-codes");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Access codes");
	const form = page.locator("[data-admin-make-codes]");
	await form.getByLabel("Who they are for").fill(COMPANY);
	await form.getByLabel("Course or path").selectOption({ label: TITLE });
	await form.getByRole("radio", { name: /A code for each person/ }).check();
	await form.getByLabel("Number of codes").fill("2");
	await form.getByRole("button", { name: "Make codes" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(COMPANY);
	codePage = new URL(page.url()).pathname;
	const rows = page.locator("[data-admin-code]");
	await expect(rows).toHaveCount(2);
	codes = await rows.evaluateAll((items) =>
		items.map((row) => row.getAttribute("data-admin-code") ?? ""),
	);
	for (const code of codes)
		expect(code).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
	await expect(page.locator("[data-admin-code-facts]")).toContainText(TITLE);
	// The list shows it, none of its seats used.
	await page.goto("/admin/access-codes");
	await expect(page.locator(`[data-admin-access-code="${COMPANY}"] [data-seats]`)).toHaveText(
		"0 of 2",
	);
});

test("a user redeems a code from a link and opens the course without paying", async ({
	browser,
}) => {
	test.skip(!ready || codes.length !== 2, "No codes were made");
	const page = await freshPage(browser);
	// The course's page offers the way in, beside its price.
	await page.goto(COURSE);
	await expect(page.locator("[data-redeem-link]")).toBeVisible();
	// Signed out, the link with the code goes through signing in and back, the code kept.
	const link = `/redeem?code=${encodeURIComponent((codes[0] as string).toLowerCase())}`;
	await signIn(page, link, FIRST);
	await expect(page.getByLabel("Access code")).toHaveValue((codes[0] as string).toLowerCase());
	await page.getByRole("button", { name: "Redeem" }).click();
	await expect(page).toHaveURL(new RegExp(`${COURSE}$`));
	await expect(page.getByRole("link", { name: "Start the course" })).toBeVisible();
	await expect(page.locator("[data-course-prices]")).toHaveCount(0);
});

test("a second user is refused the code already used", async ({ browser }) => {
	test.skip(!ready || codes.length !== 2, "No codes were made");
	const page = await freshPage(browser);
	await signIn(page, "/redeem", SECOND);
	await page.getByLabel("Access code").fill(codes[0] as string);
	await page.getByRole("button", { name: "Redeem" }).click();
	await expect(page.locator("[data-redeem-error]")).toContainText(
		"already been used by someone else",
	);
	await page.getByLabel("Access code").fill("NOT-A-REAL-CODE");
	await page.getByRole("button", { name: "Redeem" }).click();
	await expect(page.locator("[data-redeem-error]")).toContainText("no such access code");
});

test("the code's page shows who used it, and Take back access ends it", async ({
	page,
	browser,
}) => {
	test.skip(!ready || !codePage, "No codes were made");
	await adminSignIn(page, codePage);
	await expect(page.locator(`[data-admin-redemption="${FIRST.name}"]`)).toContainText("Enrolled");
	await expect(page.locator(`[data-admin-code="${codes[0]}"]`)).toHaveAttribute("data-used", "yes");
	await expect(page.locator(`[data-admin-code="${codes[1]}"]`)).toHaveAttribute("data-used", "no");

	await page.getByLabel(`Actions for ${COMPANY}`, { exact: true }).click();
	await page.getByRole("link", { name: "Take back access" }).click();
	const asking = page.locator("[data-admin-take-back]");
	await expect(asking).toBeVisible();
	await asking.getByRole("button", { name: "Take back access" }).click();
	await expect(page.getByText("Access taken back from 1 person")).toBeVisible();
	await expect(page.locator(`[data-admin-redemption="${FIRST.name}"]`)).toContainText(
		"Access taken back",
	);
	await expect(page.locator("[data-state]").first()).toHaveText("Off");

	// The first user is back to the price.
	const user = await freshPage(browser);
	await signIn(user, COURSE, FIRST, false);
	await expect(user.locator("[data-course-prices]")).toBeVisible();
});
