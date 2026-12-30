import { expect, test } from "@playwright/test";

/**
 * Activities that live somewhere else: a link presented as a template (a
 * card with a picture and a button), a bare link, and a page hosted
 * elsewhere shown in a frame. A course of each is made through Monopane's
 * API, and a user takes it. Without the API's settings the test skips
 * itself, except in CI.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMBED = "https://play.example.com/quest?level=1";
const TEMPLATE = "https://templates.example.com/tracker";
const LINK = "https://docs.example.com/guide";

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

test("a link shows as a template card, and an embedded page is framed on its own page", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && !process.env.CI,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "In CI, but the settings above are missing").toBe(true);

	const slug = `embed-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Elsewhere ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const first = await api("POST", lessons, { title: "Templates", position: 0, moduleId: null });
	const second = await api("POST", lessons, { title: "Play", position: 1, moduleId: null });
	const made = [
		await api("POST", `${lessons}/${first.id}/activities`, {
			title: "A project tracker",
			type: "external_link",
			config: { url: TEMPLATE, buttonLabel: "Make your own copy" },
		}),
		await api("POST", `${lessons}/${first.id}/activities`, {
			title: "The guide",
			type: "external_link",
			config: { url: LINK },
		}),
	];
	const embed = await api("POST", `${lessons}/${second.id}/activities`, {
		title: "The bug hunt",
		type: "embed",
		config: { url: EMBED, height: 480, description: "Find the three bugs." },
	});
	for (const activity of made) {
		await api("PATCH", `${lessons}/${first.id}/activities/${activity.id}`, { status: "published" });
	}
	await api("PATCH", `${lessons}/${second.id}/activities/${embed.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${first.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${second.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const context = await browser.newContext();
	const user = await context.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Grace Hopper");
	await user.getByLabel("Email address").fill(`grace-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${first.id}(\\?enrolled=1)?$`));

	// A link with a button label is a card with that button; one without is the bare address.
	const [template, plain] = made.map((activity) => user.locator(`[id="${activity.id}"]`));
	const button = template?.getByRole("link", { name: "Make your own copy" });
	await expect(button).toHaveAttribute("href", TEMPLATE);
	await expect(button).toHaveAttribute("target", "_blank");
	await expect(template?.locator("[data-link-card]")).toContainText("templates.example.com");
	await expect(plain?.locator("[data-link-card]")).toHaveCount(0);
	await expect(plain?.getByRole("link", { name: LINK })).toHaveAttribute("href", LINK);
	// Marked done as any link.
	await template?.getByRole("button", { name: "Mark as done" }).click();
	await expect(template?.locator("[data-state]").first()).toHaveText("Done");
	await expect(template?.locator("[data-link-card]")).toHaveCount(1);

	// --- The embedded page --------------------------------------------------------
	const lessonUrl = user.url();
	await user.evaluate(() => {
		(window as unknown as { stayed: boolean }).stayed = true;
	});
	await user.getByRole("link", { name: /^Next: Play/ }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${second.id}$`));
	// Loaded whole, so the browser applies this page's own policy.
	expect(
		await user.evaluate(() => (window as unknown as { stayed?: boolean }).stayed),
	).toBeUndefined();
	const activity = user.locator("[data-activity=embed]");
	await expect(activity).toContainText("Find the three bugs.");
	const frame = activity.getByTitle("The bug hunt");
	await expect(frame).toHaveAttribute("src", EMBED);
	await expect(frame).toHaveAttribute("sandbox", /allow-scripts/);
	await expect(frame).not.toHaveAttribute("sandbox", /allow-top-navigation/);
	await expect(frame).toHaveAttribute("allow", "fullscreen");
	await expect(frame).toHaveAttribute("referrerpolicy", "no-referrer");
	await expect(frame).toHaveAttribute("style", /height: 480px/);
	// Nothing about the user in its address.
	expect(await frame.getAttribute("src")).not.toMatch(/grace|usr_|enr_|token/i);
	const open = activity.getByRole("link", { name: "Open in a new tab" });
	await expect(open).toHaveAttribute("href", EMBED);
	await expect(open).toHaveAttribute("target", "_blank");

	// Its page may frame the embed's address; no other page may.
	const policy = async (path: string) =>
		(await user.request.get(path)).headers()["content-security-policy"] ?? "";
	expect(await policy(user.url())).toContain("https://play.example.com");
	for (const path of ["/", lessonUrl, `/courses/${slug}`]) {
		expect(await policy(path)).not.toContain("play.example.com");
	}

	// The user marks it done, as a link.
	await activity.getByRole("button", { name: "Mark as done" }).click();
	await expect(activity.locator("[data-state]").first()).toHaveText("Done");
	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});

test("enrolling into a lesson with an embedded page loads it whole, and its first answers are graded", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT);
	test.skip(
		!configured && !process.env.CI,
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
	);
	expect(configured, "In CI, but the settings above are missing").toBe(true);

	const slug = `embed-first-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Play first ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const lesson = await api("POST", lessons, { title: "Play", position: 0, moduleId: null });
	const activities = `${lessons}/${lesson.id}/activities`;
	for (const activity of [
		{ title: "The bug hunt", type: "embed", config: { url: EMBED } },
		{
			title: "What you found",
			type: "quiz",
			config: {
				questions: [
					{
						id: "q1",
						type: "multiple_choice",
						text: "How many bugs?",
						options: ["Three", "Four"],
						correctAnswer: "Three",
					},
				],
			},
		},
	]) {
		const { id } = await api("POST", activities, activity);
		await api("PATCH", `${activities}/${id}`, { status: "published" });
	}
	await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const context = await browser.newContext();
	const user = await context.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Grace Hopper");
	await user.getByLabel("Email address").fill(`grace-first-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	const enroll = user.getByRole("button", { name: "Enroll in this course" });
	await expect(enroll).toBeVisible();

	const blocked: string[] = [];
	user.on("console", (message) => {
		if (message.text().includes("frame-src")) blocked.push(message.text());
	});
	const enrolled: string[] = [];
	user.on("request", (request) => {
		if (request.method() === "POST" && new URL(request.url()).pathname === `/courses/${slug}`) {
			enrolled.push(request.url());
		}
	});
	await user.evaluate(() => {
		(window as unknown as { stayed: boolean }).stayed = true;
	});
	await enroll.click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lesson.id}\\?enrolled=1$`));
	await expect(user.getByTitle("The bug hunt")).toHaveAttribute("src", EMBED);
	// Loaded whole, so its own policy applies; the form that led here was sent once.
	expect(
		await user.evaluate(() => (window as unknown as { stayed?: boolean }).stayed),
	).toBeUndefined();
	expect(enrolled).toHaveLength(1);

	// The first answers sent here are graded.
	const quiz = user.locator("[data-activity=quiz]");
	await quiz.getByLabel("Three").check();
	await quiz.getByRole("button", { name: "Submit answers" }).click();
	await expect(quiz.locator("[data-quiz-result=passed]")).toBeVisible();
	expect(blocked).toEqual([]);

	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});
