import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Live sessions, against a real Monopane API. An admin schedules a session
 * with two places; three people register from the lesson (the third waits);
 * one cancels and the third gets the place; the admin marks attendance from
 * the meeting tool's file, after its check, and the course completes. A
 * session that is over shows its recording to everyone enrolled.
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
	const userId = found.data[0]?.id;
	// The demo sign-in keeps no address (it is not verified); a company's sign-in would.
	await api("PATCH", `/users/${userId}`, { email });
	await api("POST", `/courses/${courseId}/enrollments`, { userId });
	await page.goto(lessonHref);
	return { page, email };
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

test("an admin schedules a session, three people register, one waits, and attendance completes the course", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD);
	test.skip(!configured && !process.env.CI, "Needs the API settings and an admin");
	expect(configured, "In CI the API settings and the admin must be given").toBe(true);
	test.setTimeout(300_000);

	// A published course whose one lesson holds a live session.
	const stamp = Date.now();
	const slug = `live-${stamp}`;
	const course = await api("POST", "/courses", { title: `Workshop ${stamp}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "The workshop", position: 0, moduleId: null });
	const activities = `${lessons}/${lesson.id}/activities`;
	const activity = await api("POST", activities, {
		title: "Onboarding workshop",
		type: "live_session",
		config: { description: "Bring **one question**.", emails: false },
	});
	await api("PATCH", `${activities}/${activity.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });
	const lessonHref = `/courses/${slug}/${lesson.id}`;

	// The admin schedules it, ten days ahead, with two places.
	const admin = await (await browser.newContext()).newPage();
	await signInAsAdmin(admin);
	await admin.goto("/admin/live-sessions");
	await admin.getByRole("link", { name: "Schedule a session" }).click();
	// The page is swapped in place: choose once it is the new one.
	await expect(admin).toHaveURL(/\/admin\/live-sessions\/new$/);
	await admin.getByLabel("Course", { exact: true }).selectOption({ label: `Workshop ${stamp}` });
	await admin.getByRole("button", { name: "Choose", exact: true }).click();
	await expect(admin).toHaveURL(new RegExp(`course=${course.id}`));
	const form = admin.locator("[data-schedule-session]");
	await expect(form.getByLabel("Live session")).toHaveValue(`${lesson.id}:${activity.id}`);
	const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10);
	await form.getByLabel("Date").fill(day);
	await form.getByLabel("Start time").fill("15:00");
	await form.getByLabel("Time zone").selectOption("Europe/London");
	await form.getByLabel("Length in minutes").fill("60");
	await form.getByLabel("Places").fill("2");
	await form.getByLabel("Meeting link").fill("https://meet.example.com/workshop");
	await form.getByRole("button", { name: "Schedule" }).click();
	await expect(admin.getByText("Session scheduled")).toBeVisible();
	const sessionPath = new URL(admin.url()).pathname;
	expect(sessionPath).toMatch(/^\/admin\/live-sessions\/lvs_/);
	await expect(admin.locator("[data-session-facts]")).toContainText("0 of 2 places taken");

	// Ada and Bo take the two places; Cy is offered only the waiting list.
	const ada = await learner(browser, "Ada", course.id, lessonHref);
	await expect(ada.page.locator(".reading strong")).toHaveText("one question");
	await ada.page.locator("[data-session-times]").getByRole("button", { name: "Register" }).click();
	const mine = ada.page.locator("[data-my-session]");
	await expect(mine).toHaveAttribute("data-my-session", "registered");
	await expect(mine).toContainText("London time");
	await expect(ada.page.locator("[data-live-done]")).toHaveText(/registration is saved/);
	await expect(ada.page.getByText("You have a place")).toHaveCount(1);
	// The room is not open days ahead: a line says when Join appears instead of the link.
	await expect(mine.getByRole("link", { name: "Join" })).toHaveCount(0);
	await expect(mine.locator("[data-join-opens]")).toContainText("15 minutes before");
	// The calendar file comes through the site; Monopane's address is never in the page.
	const calendar = mine.getByRole("link", { name: "Add to calendar" });
	const calendarHref = (await calendar.getAttribute("href")) as string;
	expect(calendarHref).toMatch(new RegExp(`^${lessonHref}/sessions/lvs_[^/]+\\.ics$`));
	const ics = await ada.page.request.get(calendarHref);
	expect(ics.status()).toBe(200);
	expect(ics.headers()["content-type"]).toContain("text/calendar");
	expect(await ics.text()).toContain("BEGIN:VCALENDAR");
	expect(await ada.page.content()).not.toContain(new URL(API).host);

	const bo = await learner(browser, "Bo", course.id, lessonHref);
	await bo.page.locator("[data-session-times]").getByRole("button", { name: "Register" }).click();
	await expect(bo.page.locator("[data-my-session]")).toHaveAttribute(
		"data-my-session",
		"registered",
	);

	const cy = await learner(browser, "Cy", course.id, lessonHref);
	const times = cy.page.locator("[data-session-times]");
	await expect(times).toContainText("Full");
	await expect(times.getByRole("button", { name: "Register" })).toHaveCount(0);
	await times.getByRole("button", { name: "Join the waiting list" }).click();
	const waiting = cy.page.locator("[data-my-session]");
	await expect(waiting).toHaveAttribute("data-my-session", "waitlisted");
	await expect(waiting).toContainText("On the waiting list: number 1");
	await expect(waiting.getByRole("link", { name: "Join" })).toHaveCount(0);

	// Bo cancels, after being asked; Cy gets the place.
	await bo.page.locator("[data-cancel-place]").click();
	await bo.page.getByRole("alertdialog").getByRole("button", { name: "Cancel my place" }).click();
	await expect(bo.page.locator("[data-my-session]")).toHaveCount(0);
	await cy.page.reload();
	await expect(cy.page.locator("[data-my-session]")).toHaveAttribute(
		"data-my-session",
		"registered",
	);

	// My learning lists the session under Coming up.
	await ada.page.goto("/my-learning");
	const coming = ada.page.locator("[data-coming-up]");
	await expect(coming.locator("[data-coming-session]")).toHaveCount(1);
	await expect(coming).toContainText("Onboarding workshop");
	await expect(coming).toContainText(`Workshop ${stamp}`);
	await expect(coming.getByRole("link", { name: "Add to calendar" })).toBeVisible();

	// The admin marks attendance from the meeting tool's file: checked first, then marked.
	await admin.goto(sessionPath);
	await expect(admin.locator("[data-session-person]")).toHaveCount(2);
	await admin
		.locator("[data-check-attendance]")
		.getByLabel("Attendance file")
		.setInputFiles({
			name: "attendance.csv",
			mimeType: "text/csv",
			buffer: Buffer.from(
				`Name,Email\nAda,${ada.email}\nCy,${cy.email}\nGuest,guest@example.dev\n`,
			),
		});
	await admin.getByRole("button", { name: "Check the file" }).click();
	const check = admin.locator("[data-attendance-check]");
	await expect(check).toContainText("guest@example.dev");
	await expect(admin.locator("[data-attendance='attended']")).toHaveCount(0);
	await check.getByRole("button", { name: "Mark these people attended" }).click();
	await expect(admin.getByText("Attendance marked: 2 attended, 0 absent")).toBeVisible();
	await expect(admin.locator("[data-attendance='attended']")).toHaveCount(2);
	const download = await admin.request.get(`${sessionPath}/registrations.csv`);
	expect(download.status()).toBe(200);
	expect(await download.text()).toContain(ada.email);

	// Ada's lesson says she attended, and the course is complete.
	await ada.page.goto(lessonHref);
	await expect(ada.page.locator("[data-my-session]")).toHaveAttribute(
		"data-my-session",
		"attended",
	);
	await expect(ada.page.locator("[data-my-session]")).toContainText("You attended");
	await expect(ada.page.locator("[data-outline=open] [data-lesson-state=done]")).toHaveCount(1);
	await expect(ada.page.locator("[data-course-complete]")).toBeVisible();

	// A session that is over: its recording, set by the admin, shows to everyone enrolled.
	const past = await api("POST", `${activities}/${activity.id}/live-sessions`, {
		startsAt: new Date(Date.now() - 2 * 86_400_000).toISOString(),
		timeZone: "Europe/London",
		durationMinutes: 60,
		joinUrl: "https://meet.example.com/earlier",
	});
	await admin.goto(`/admin/live-sessions/${past.id}`);
	await admin.getByLabel("Address of the recording").fill("https://video.example.com/earlier");
	await admin.getByRole("button", { name: "Save recording" }).click();
	await expect(admin.getByText("Recording saved")).toBeVisible();
	await bo.page.goto(lessonHref);
	await expect(
		bo.page.locator("[data-recordings]").getByRole("link", { name: "Watch the recording" }),
	).toHaveAttribute("href", "https://video.example.com/earlier");
});
