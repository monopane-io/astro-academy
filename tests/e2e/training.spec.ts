import { type Page, expect, test } from "@playwright/test";

/**
 * Required training, against a real Monopane API. Two courses are made
 * through the API, one of them holding an acknowledgement; both are assigned
 * to a user who has signed in, one due next week and one past its due date.
 * The user sees them first on "My learning", the overdue one first, and
 * confirms the acknowledgement, which completes its course. Then an admin
 * finds overdue training from the Overview, opens the people behind the
 * report's overdue count, reminds the person, excuses the overdue one with a
 * reason, assigns a course by email address, makes and deletes a rule, and
 * downloads the report.
 *
 * The user's part needs the API settings (MONOPANE_API_URL,
 * MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID); the admin's part also
 * MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD. Without them the test
 * skips itself, unless TRAINING_TEST=required (the CI's starter job).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const STATEMENT = "I have read and understood the data protection policy, version 3.";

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

/** A published course with one published lesson and one published activity. */
async function course(title: string, activity: { title: string; type: string; config: unknown }) {
	const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${Date.now()}`;
	const made = await api("POST", "/courses", { title, slug });
	const lessons = `/courses/${made.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "The policy", position: 0, moduleId: null });
	const act = await api("POST", `${lessons}/${lesson.id}/activities`, activity);
	await api("PATCH", `${lessons}/${lesson.id}/activities/${act.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${made.id}`, { status: "published" });
	return { id: made.id, title, slug };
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

test("a user sees required training first and confirms an acknowledgement; an admin reports, excuses and assigns", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && process.env.TRAINING_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "TRAINING_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	const stamp = Date.now();
	const policy = await course(`Data protection ${stamp}`, {
		title: "Data protection policy",
		type: "acknowledgement",
		config: { statement: STATEMENT, description: "Read the policy before you confirm it." },
	});
	const safety = await course(`Fire safety ${stamp}`, {
		title: "Fire exits",
		type: "reading",
		config: { content: "Know where the exits are." },
	});

	// --- The user signs in, and is required to take both ---------------------
	const email = `trainee-${stamp}@example.com`;
	const userContext = await browser.newContext();
	const user = await userContext.newPage();
	await user.goto("/sign-in?next=%2Fmy-learning");
	await user.getByLabel("Your name").fill("Katherine Johnson");
	await user.getByLabel("Email address").fill(email);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(user).toHaveURL(/\/my-learning$/);
	await expect(user.locator("[data-training]")).toHaveCount(0);

	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	const userId = found.data[0]?.id as string;
	expect(userId).toBeTruthy();
	await api("POST", "/assignments", { courseId: policy.id, userIds: [userId], dueDays: 7 });
	const late = (await api("POST", "/assignments", {
		courseId: safety.id,
		userIds: [userId],
		dueAt: "2026-01-01",
	})) as unknown as { data: { id: string }[] };
	const lateId = late.data[0]?.id as string;

	// Required training comes first on the page, the overdue one first in it.
	// The site keeps the list of published courses for 30 seconds, and these
	// two were just made: the page shows them once it reads the list again.
	const training = user.locator("[data-training]");
	const rows = training.locator("li");
	await expect(async () => {
		await user.reload();
		await expect(rows).toHaveCount(2, { timeout: 1_000 });
	}).toPass({ timeout: 45_000, intervals: [2_000] });
	await expect(
		user.locator("[data-training], [data-paths], [data-in-progress], [data-completed]").first(),
	).toHaveAttribute("data-training");
	await expect(rows.nth(0)).toHaveAttribute("data-training-state", "overdue");
	await expect(rows.nth(0)).toContainText(safety.title);
	await expect(rows.nth(0).locator("[data-state]")).toHaveText("Overdue");
	await expect(rows.nth(0)).toContainText("Overdue since 1 January 2026");
	await expect(rows.nth(1)).toHaveAttribute("data-training-state", "assigned");
	await expect(rows.nth(1).locator("[data-state]")).toHaveText("To do");
	await expect(rows.nth(1)).toContainText(/Due \d+ \w+ \d{4}/);

	// The course itself says it is required, and since when.
	await user.goto(`/courses/${safety.slug}`);
	await expect(user.locator("[data-course-required]")).toHaveText(
		"Required training. Overdue since 1 January 2026",
	);
	await user.goto("/my-learning");

	// --- The acknowledgement -------------------------------------------------
	await rows.nth(1).getByRole("link", { name: "Start" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${policy.slug}`));
	if (!/\/courses\/[^/]+\/[^/]+$/.test(new URL(user.url()).pathname)) {
		await user
			.getByRole("link", { name: /^(Start|Continue)/ })
			.first()
			.click();
	}
	const ack = user.locator("[data-activity=acknowledgement]");
	await expect(ack.locator("[data-statement]")).toHaveText(STATEMENT);
	await expect(ack).toContainText("Not confirmed");
	await ack.getByRole("button", { name: "I confirm" }).click();
	await expect(ack).toContainText(/Confirmed on \d+ \w+ \d{4}/);
	await expect(ack.getByRole("button", { name: "I confirm" })).toHaveCount(0);
	const recorded = (await api("GET", `/acknowledgements?userId=${userId}`)) as unknown as {
		data: { statement: string }[];
	};
	expect(recorded.data[0]?.statement).toBe(STATEMENT);

	// Completed, it leaves the list; the overdue one stays.
	await user.goto("/my-learning");
	await expect(user.locator("[data-training] li")).toHaveCount(1);
	await expect(user.locator("[data-training] li").first()).toContainText(safety.title);
	await userContext.close();

	// --- The admin -------------------------------------------------------------
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const adminContext = await browser.newContext();
	const page = await adminContext.newPage();
	await signInAsAdmin(page);
	await expect(page.locator("[data-admin-overdue]")).toContainText("overdue");
	await page.getByRole("link", { name: "Required training", exact: true }).first().click();
	await expect(page).toHaveURL(/\/admin\/training$/);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Required training");
	const policyRow = page.locator(`[data-training-row="${policy.title}"]`);
	await expect(policyRow.locator("[data-count=onTime]")).toHaveText("1");
	const safetyRow = page.locator(`[data-training-row="${safety.title}"]`);
	await expect(safetyRow.locator("[data-count=overdue]")).toHaveText("1");
	await expect(page.locator("[data-remind-overdue]")).toHaveCount(0);

	// The person's page lists the training required of them.
	await page.goto(`/admin/users/${userId}`);
	await expect(page.locator(`[data-admin-required="${safety.title}"]`)).toBeVisible();

	// The overview's notice opens the people overdue, who can all be reminded after a question.
	await page.goto("/admin");
	await page.locator("[data-admin-overdue]").getByRole("link").click();
	await expect(page).toHaveURL(/\/admin\/training\/assignments\?state=overdue$/);
	await page.locator("[data-remind-overdue]").click();
	await expect(page.getByRole("alertdialog")).toContainText("An email cannot be taken back");
	await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
	await expect(page.getByRole("alertdialog")).toBeHidden();
	await page.goto("/admin/training");

	// The overdue count opens the people behind it, each saying when last reminded.
	await safetyRow.getByRole("link", { name: `1 overdue: ${safety.title}` }).click();
	await expect(page).toHaveURL(/\/admin\/training\/assignments\?state=overdue&target=course/);
	const overdueRow = page.locator(`[data-admin-assignment="${safety.title}"]`);
	await expect(overdueRow).toHaveCount(1);
	await expect(overdueRow.locator("[data-reminded]")).toHaveText("Not reminded yet");
	await overdueRow.getByRole("link", { name: "Katherine Johnson" }).click();
	await expect(page).toHaveURL(new RegExp(`/admin/training/assignments/${lateId}$`));
	await expect(page.locator("[data-assignment-facts]")).toContainText("Not reminded yet");
	// Reminded (sent, or not where this Monopane sends no email).
	await page.locator("[data-remind]").click();
	// Sent, or said why not where this Monopane sends no email.
	await expect(page.locator("[data-admin-done], [data-admin-error]")).toContainText(
		/Reminded 1 person|Nobody was emailed/,
	);

	// The report as CSV: a header line, and a row per person and course.
	const csv = await page.request.get("/admin/training/report.csv");
	expect(csv.status()).toBe(200);
	expect(csv.headers()["content-type"]).toContain("text/csv");
	const text = await csv.text();
	expect(text.split("\r\n")[0]).toContain("assignmentId,userId,externalId");
	expect(text).toContain(email);

	// Excusing the overdue one: a reason, and the state.
	await page.goto(`/admin/training/assignments/${lateId}`);
	await expect(page.locator("[data-state]").first()).toHaveText("Overdue");
	await page.getByLabel("Why").fill("Trained at the previous site");
	await page.locator("[data-excuse]").click();
	await expect(page.locator("[data-admin-done]")).toContainText("Excused");
	await expect(page.locator("[data-state]").first()).toHaveText("Excused");
	await expect(page.locator("[data-assignment-facts]")).toContainText(
		"Trained at the previous site",
	);
	await page.goto("/admin/training");
	await expect(safetyRow.locator("[data-count=excused]")).toHaveText("1");

	// Assigning by email address, from the form.
	const third = await course(`Security awareness ${stamp}`, {
		title: "Phishing",
		type: "reading",
		config: { content: "Check the sender." },
	});
	await page.getByRole("link", { name: "Assign training" }).click();
	await page.getByLabel("Course or path").selectOption({ label: third.title });
	await page.getByLabel("These people").check();
	await expect(page.getByLabel("Group field")).toBeHidden();
	await page.getByLabel("A group").check();
	await expect(page.getByLabel("Group field")).toBeVisible();
	await expect(page.getByLabel("Email addresses or references")).toBeHidden();
	await page.getByLabel("These people").check();
	await page
		.getByLabel("Email addresses or references")
		.fill(`${email}\nnobody-${stamp}@example.dev`);
	await page.getByLabel("Due by the end of").fill("2099-06-30");
	await page.getByRole("button", { name: "Assign", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/training\/assignments/);
	await expect(page.locator("[data-admin-done]")).toContainText("1 person assigned");
	await expect(page.locator("[data-admin-keep]")).toContainText(`nobody-${stamp}@example.dev`);
	await expect(page.locator(`[data-admin-assignment="${third.title}"]`)).toHaveCount(1);

	// A rule for a group no one is in yet, then deleted.
	await page.getByRole("link", { name: "Rules", exact: true }).click();
	await page.getByRole("link", { name: "New rule" }).first().click();
	await page.getByLabel("Rule name").fill(`Team ${stamp}`);
	await page.getByLabel("Course or path").selectOption({ label: third.title });
	await page.getByLabel("A group").check();
	await page.getByLabel("Group field").fill("team");
	await page.getByLabel("Group value").fill(`t-${stamp}`);
	await page.getByLabel("Due within (days)").fill("14");
	await page.getByRole("button", { name: "Make rule" }).click();
	await expect(page).toHaveURL(/\/admin\/training\/rules/);
	const rule = page.locator(`[data-admin-rule="Team ${stamp}"]`);
	await expect(rule).toContainText(`Everyone whose team is t-${stamp}`);
	await expect(rule.locator("[data-rule-reach]")).toHaveText("Has assigned nobody yet");
	await expect(page.locator("[data-admin-keep]")).toContainText("assigned nobody");
	await rule.getByLabel(`Actions for the rule Team ${stamp}`).click();
	await page.getByRole("button", { name: "Delete rule" }).click();
	await page
		.getByRole("alertdialog", { name: `Delete the rule Team ${stamp}?` })
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(page.locator(`[data-admin-rule="Team ${stamp}"]`)).toHaveCount(0);

	// A rule by work details, due within 30 days of each person's start date, then deleted.
	await page.getByRole("link", { name: "New rule" }).first().click();
	await page.getByLabel("Rule name").fill(`Starters ${stamp}`);
	await page.getByLabel("Course or path").selectOption({ label: third.title });
	await page.getByLabel("By work details").check();
	await page.getByLabel("Work detail", { exact: true }).selectOption({ label: "Department" });
	// Sent without its value: the refusal is beside that field, which takes focus (#1078).
	await page.getByLabel("Due within (days)").fill("30");
	await page.getByRole("button", { name: "Make rule" }).click();
	await expect(page.locator("[id$='-error']")).toContainText("Give the department");
	await expect(page.locator("[data-admin-error]")).toHaveCount(0);
	await expect(page.getByLabel("Work detail value")).toBeFocused();
	await expect(page.getByLabel("Work detail value")).toHaveAttribute("aria-invalid", "true");
	await page.getByLabel("Work detail value").fill(`Dept ${stamp}`);
	await page.getByLabel("Count from each person's start date").check();
	await page.getByRole("button", { name: "Make rule" }).click();
	await expect(page).toHaveURL(/\/admin\/training\/rules/);
	const starters = page.locator(`[data-admin-rule="Starters ${stamp}"]`);
	await expect(starters).toContainText(`Everyone whose department is Dept ${stamp}`);
	await expect(starters).toContainText("Within 30 days of starting");
	await starters.getByLabel(`Actions for the rule Starters ${stamp}`).click();
	await page.getByRole("button", { name: "Delete rule" }).click();
	await page
		.getByRole("alertdialog", { name: `Delete the rule Starters ${stamp}?` })
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(page.locator(`[data-admin-rule="Starters ${stamp}"]`)).toHaveCount(0);

	// Reminders: turned off with a sender's name, saved without script, then back on.
	// The switch's box is hidden behind its drawing: its label is what is pressed.
	await page.getByRole("link", { name: "Reminders", exact: true }).click();
	await expect(page).toHaveURL(/\/admin\/training\/reminders$/);
	await expect(page.locator("[data-reminder-limit]")).toContainText(
		"All of Monopane's customers together",
	);
	const reminders = page.locator("[data-reminders-form]");
	const enabled = reminders.getByRole("switch", { name: /Email reminders/ });
	await expect(enabled).toBeChecked();
	await reminders.getByText("Email reminders", { exact: true }).click();
	await expect(enabled).not.toBeChecked();
	await reminders.getByLabel("From").fill(`Training team ${stamp}`);
	await reminders.getByLabel("Days before the due date").fill("5");
	await reminders.getByRole("button", { name: "Save" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Saved");
	await expect(enabled).not.toBeChecked();
	await expect(reminders.getByLabel("From")).toHaveValue(`Training team ${stamp}`);
	await expect(reminders.getByLabel("Days before the due date")).toHaveValue("5");
	// A day count Monopane would refuse is said in the form, with what was typed kept.
	await reminders.getByLabel("Days before the due date").fill("61");
	await reminders.getByLabel("Days before the due date").evaluate((input) => {
		input.removeAttribute("max");
	});
	await reminders.getByRole("button", { name: "Save" }).click();
	await expect(page.locator("[data-admin-error]")).toContainText("from 1 to 60");
	await expect(reminders.getByLabel("Days before the due date")).toHaveValue("61");
	await reminders.getByText("Email reminders", { exact: true }).click();
	await expect(enabled).toBeChecked();
	await reminders.getByLabel("From").fill("");
	await reminders.getByLabel("Days before the due date").fill("7");
	await reminders.getByRole("button", { name: "Save" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Saved");
	await expect(enabled).toBeChecked();
	await adminContext.close();
});

test("a manager finds My team in the navigation, sees who is behind and reminds them; someone else does not (#629)", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && process.env.TRAINING_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	test.setTimeout(120_000);
	const stamp = Date.now();
	const email = `lead-${stamp}@example.com`;
	const signIn = async () => {
		const context = await browser.newContext();
		const page = await context.newPage();
		await page.goto("/sign-in?next=%2Fmy-learning");
		await page.getByLabel("Your name").fill("Grace Lead");
		await page.getByLabel("Email address").fill(email);
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await expect(page).toHaveURL(/\/my-learning$/);
		return { context, page };
	};
	const myTeam = (page: Page) =>
		page.getByRole("navigation", { name: "Main" }).first().getByRole("link", { name: "My team" });

	// Managing no one: no My team.
	const before = await signIn();
	await expect(myTeam(before.page)).toHaveCount(0);
	await before.context.close();

	// Two people come to report to them: one overdue, one deactivated.
	const found = (await api("GET", `/users?q=${encodeURIComponent(email)}`)) as unknown as {
		data: { id: string }[];
	};
	const lead = found.data[0]?.id as string;
	const report = (name: string) =>
		api("PUT", `/users/by-external-id/team-${name.toLowerCase()}-${stamp}`, {
			displayName: `${name} ${stamp}`,
			email: `${name.toLowerCase()}-${stamp}@example.com`,
			managerId: lead,
		});
	const ada = await report("Ada");
	const cy = await report("Cy");
	const safety = await course(`Team safety ${stamp}`, {
		title: "Exits",
		type: "reading",
		config: { content: "Know where the exits are." },
	});
	await api("POST", "/assignments", {
		courseId: safety.id,
		userIds: [ada.id, cy.id],
		dueAt: "2026-01-01",
	});
	await api("PATCH", `/users/${cy.id}`, { deactivated: true });

	// Signed in again, they manage someone: My team is in the navigation.
	const { context, page } = await signIn();
	await myTeam(page).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("My team");
	const adaList = page.locator(`[data-team-member="Ada ${stamp}"]`);
	const cyList = page.locator(`[data-team-member="Cy ${stamp}"]`);
	await expect(adaList.locator("[data-team-standing]")).toContainText("1 overdue");
	// Deactivated is not overdue, and is not reminded.
	await expect(cyList.locator("[data-team-standing]")).toContainText("Deactivated");
	await expect(cyList.locator("[data-remind]")).toHaveCount(0);

	// Everyone overdue is reminded (sent, or held where this Monopane sends no email).
	await page.locator("[data-remind-overdue]").click();
	await expect(page.locator("[data-admin-done]")).toHaveText(
		/^(Reminder sent to 1 person\.|1 person not reminded: .*)$/,
	);
	await page.locator("[data-team-indirect]").click();
	await expect(page).toHaveURL(/include=indirect/);
	await expect(page.locator("[data-team-member]")).toHaveCount(2);
	await context.close();
});
