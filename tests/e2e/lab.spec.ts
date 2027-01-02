import type { Server } from "node:http";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { labCheckHandler, serve, verifyLabCheck } from "../../seed/lab-check-endpoint.mjs";

/**
 * Hands-on labs. A course with two labs, made through Monopane's API: one
 * whose two steps are checked by the project's own backend (here the sample
 * in seed/lab-check-endpoint.mjs, served by this test and told what to
 * answer), and one embedded from a lab provider.
 *
 * Monopane only calls public https addresses. The API this runs against is
 * started with LAB_CHECK_LOCAL_BASE, which sends every check to this machine
 * instead; the test serves its endpoint there. Without that setting the test
 * skips itself, unless LAB_TEST=required (CI: scripts/starter-local-api.sh says how).
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const LOCAL_BASE = process.env.LAB_CHECK_LOCAL_BASE ?? "";
const EMBED = "https://labs.example.com/embed/terminal?track=first-deploy";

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

/** What the backend has seen each user do, by external ID: the steps done. */
const done = new Map<string, Set<string>>();
let server: Server | undefined;

test.afterAll(async () => {
	await new Promise((resolve) => server?.close(resolve) ?? resolve(null));
});

test("a user checks each step of a lab, and an embedded lab is framed on its own page", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && LOCAL_BASE);
	test.skip(
		!configured && process.env.LAB_TEST !== "required",
		"Needs MONOPANE_API_URL, MONOPANE_SETUP_API_KEY, MONOPANE_PROJECT_ID and LAB_CHECK_LOCAL_BASE",
	);
	expect(configured, "LAB_TEST=required, but the settings above are missing").toBe(true);

	// The project's check secret, and its backend's endpoint.
	const { secret } = (await api("POST", "/check-secret")) as unknown as { secret: string };
	const seen: { externalId: string; stepId: string; attempt: number }[] = [];
	server = await serve(
		labCheckHandler({
			secrets: [secret],
			hasDone: async (check: { externalId: string; stepId: string; attempt: number }) => {
				seen.push(check);
				return done.get(check.externalId)?.has(check.stepId)
					? { passed: true, message: "Found it. Well done." }
					: { passed: false, message: "No API key yet. Make one under Settings, API keys." };
			},
		}),
		Number(new URL(LOCAL_BASE).port),
	);

	// The course: a lab of two steps done in order, then an embedded lab.
	const slug = `lab-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Labs ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	const first = await api("POST", lessons, {
		title: "Your first key",
		position: 0,
		moduleId: null,
	});
	const second = await api("POST", lessons, { title: "Deploy it", position: 1, moduleId: null });
	const step = (id: string, title: string) => ({
		id,
		title,
		instructions: `Open **Settings** and ${title.toLowerCase()}.`,
		checkUrl: `https://backend.example.com/labs/check?step=${id}`,
	});
	const lab = await api("POST", `${lessons}/${first.id}/activities`, {
		title: "Make an API key",
		type: "lab",
		config: {
			mode: "check",
			description: "Done in the product, checked by it.",
			sequential: true,
			steps: [step("api-key", "Make an API key"), step("first-call", "Make your first call")],
		},
	});
	const embedded = await api("POST", `${lessons}/${second.id}/activities`, {
		title: "Deploy in the sandbox",
		type: "lab",
		config: { mode: "embed", embedUrl: EMBED, height: 640 },
	});
	await api("PATCH", `${lessons}/${first.id}/activities/${lab.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${second.id}/activities/${embedded.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${first.id}`, { status: "published" });
	await api("PATCH", `${lessons}/${second.id}`, { status: "published" });
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	// --- A user does the lab ----------------------------------------------------
	const context = await browser.newContext();
	const user = await context.newPage();
	const email = `ada-${Date.now()}@example.com`;
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ada Lovelace");
	await user.getByLabel("Email address").fill(email);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${first.id}(\\?enrolled=1)?$`));

	const activity = user.locator("[data-activity=lab]");
	await expect(activity).toContainText("Done in the product, checked by it.");
	await expect(activity).toContainText("0 of 2 steps passed");
	// No "Mark as done": the checks say when a lab is done.
	await expect(activity.getByRole("button", { name: /Mark as/ })).toHaveCount(0);
	const keyStep = activity.locator("[data-lab-step=api-key]");
	const callStep = activity.locator("[data-lab-step=first-call]");
	await expect(keyStep.locator("[data-step-state]")).toHaveText("Not checked");
	await expect(keyStep.locator("strong")).toHaveText("Settings");
	// In order: the second step waits for the first.
	await expect(callStep.getByRole("button", { name: "Check my work" })).toBeDisabled();

	// The page stays where it is while the check runs: no reload.
	await user.evaluate(() => {
		(window as unknown as { stayed: boolean }).stayed = true;
	});
	await keyStep.getByRole("button", { name: "Check my work" }).click();
	await expect(keyStep.locator("[data-step-state]")).toHaveText("Not passed yet");
	await expect(keyStep.locator("[data-lab-message]")).toHaveText(
		"No API key yet. Make one under Settings, API keys.",
	);
	expect(await user.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);

	// The backend was asked about this user, by the site's own ID for them.
	expect(seen).toHaveLength(1);
	expect(seen[0]).toMatchObject({ stepId: "api-key", attempt: 1 });
	const externalId = seen[0]?.externalId ?? "";

	// The user does it in the product; checking again passes.
	done.set(externalId, new Set(["api-key", "first-call"]));
	await keyStep.getByRole("button", { name: "Check my work" }).click();
	await expect(keyStep.locator("[data-step-state]")).toHaveText("Passed");
	await expect(keyStep.locator("[data-lab-message]")).toHaveText("Found it. Well done.");
	await expect(keyStep.getByRole("button", { name: "Check my work" })).toHaveCount(0);
	await callStep.getByRole("button", { name: "Check my work" }).click();
	await expect(callStep.locator("[data-step-state]")).toHaveText("Passed");
	await expect(activity).toContainText("2 of 2 steps passed");
	await expect(activity.locator("[data-state]").first()).toHaveText("Done");
	expect(await user.evaluate(() => (window as unknown as { stayed?: boolean }).stayed)).toBe(true);

	// --- The embedded lab ---------------------------------------------------------
	const lessonUrl = user.url();
	await user.getByRole("link", { name: /^Next: Deploy it/ }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${second.id}$`));
	// Loaded whole, so the browser applies this page's own policy.
	expect(
		await user.evaluate(() => (window as unknown as { stayed?: boolean }).stayed),
	).toBeUndefined();
	const frame = user.locator("[data-activity=lab] iframe[data-lab-frame]");
	await expect(frame).toHaveAttribute("src", EMBED);
	await expect(frame).toHaveAttribute("sandbox", /allow-scripts/);
	await expect(frame).toHaveAttribute("sandbox", /allow-same-origin/);
	await expect(frame).not.toHaveAttribute("sandbox", /allow-top-navigation/);
	await expect(frame).toHaveAttribute("allow", "clipboard-read; clipboard-write; fullscreen");
	await expect(frame).toHaveAttribute("style", /height: 640px/);
	// No "Mark as done": the project's backend reports an embedded lab done.
	await expect(user.getByRole("button", { name: /Mark as/ })).toHaveCount(0);

	// Its page may frame the lab's address; no other page may.
	const policy = async (path: string) =>
		(await user.request.get(path)).headers()["content-security-policy"] ?? "";
	const here = await policy(user.url());
	expect(here).toContain("https://labs.example.com");
	expect(here.match(/https:\/\/labs\.example\.com/g)).toHaveLength(1);
	for (const path of ["/", lessonUrl, `/courses/${slug}`]) {
		expect(await policy(path)).not.toContain("labs.example.com");
	}
	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});

test("a lab with a place is practised in a run, and the same as an exam tells only the areas", async ({
	browser,
}) => {
	const configured = Boolean(API && KEY && PROJECT && LOCAL_BASE);
	test.skip(!configured && process.env.LAB_TEST !== "required", "Needs the settings above");
	test.slow();

	const { secret } = (await api("POST", "/check-secret")) as unknown as { secret: string };
	// The backend: a place for each run, slow to be ready, and what is done in it.
	const places = new Map<string, { asked: number; done: Set<string>; state?: "broken" }>();
	let down = false;
	await new Promise((resolve) => server?.close(resolve) ?? resolve(null));
	server = await serve(
		async (request: Request) => {
			const text = await request.text();
			if (!verifyLabCheck(request.headers.get("Monopane-Signature"), text, [secret])) {
				return new Response("Not signed by Monopane", { status: 401 });
			}
			const sent = JSON.parse(text) as { action?: string; runId: string; stepId: string };
			const place = places.get(sent.runId) ?? { asked: 0, done: new Set<string>() };
			places.set(sent.runId, place);
			if (!sent.action) {
				if (down) return new Response("Down", { status: 500 });
				return Response.json(
					place.state
						? { passed: false, state: place.state, message: "The inbox is gone." }
						: {
								passed: place.done.has(sent.stepId),
								message: place.done.has(sent.stepId) ? "Found it." : "No answer yet.",
							},
				);
			}
			if (sent.action === "end") return Response.json({ status: "done" });
			if (sent.action === "reset") {
				place.done.clear();
				place.state = undefined;
			}
			place.asked += 1;
			if (place.asked === 1) return Response.json({ status: "preparing" });
			return Response.json({
				status: "ready",
				url: "https://desk.example.com/open",
				values: [{ name: "User name", value: "ada-17" }],
				endsAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
			});
		},
		Number(new URL(LOCAL_BASE).port),
	);
	const newest = () => [...places.values()].at(-1) as { done: Set<string>; state?: "broken" };

	const slug = `lab-runs-${Date.now()}`;
	const course = await api("POST", "/courses", { title: `Desk ${Date.now()}`, slug });
	const lessons = `/courses/${course.id}/lessons`;
	// An activity is made as a draft, and published after.
	const addLab = async (lessonId: string, title: string, position: number, config: object) => {
		const activities = `${lessons}/${lessonId}/activities`;
		const made = await api("POST", activities, {
			title,
			type: "lab",
			position,
			config: {
				mode: "check",
				environmentUrl: "https://backend.example.com/labs/place",
				...config,
			},
		});
		return api("PATCH", `${activities}/${made.id}`, { status: "published" });
	};
	const lesson = async (title: string, position: number, config: object) => {
		const made = await api("POST", lessons, { title, position, moduleId: null });
		const activity = await addLab(made.id, title, 0, config);
		await api("PATCH", `${lessons}/${made.id}`, { status: "published" });
		return { id: made.id, activityId: activity.id };
	};
	const step = (id: string, title: string, area: string, hints?: string[]) => ({
		id,
		title,
		instructions: `${title} in the desk.`,
		checkUrl: "https://backend.example.com/labs/check",
		area,
		...(hints ? { hints } : {}),
	});
	const practice = await lesson("Practise the desk", 0, {
		testSchedule: "never",
		steps: [step("find", "Find the ticket", "Finding", ["Look under **Inbox**.", "It is red."])],
	});
	const exam = await lesson("The desk exam", 1, {
		testSchedule: "never",
		exam: { timeLimitMinutes: 30, maxAttempts: 2 },
		steps: [
			step("find", "Find the ticket", "Finding tickets"),
			step("answer", "Answer it", "Answering customers"),
		],
	});
	// A lesson of two, side by side.
	const config = { testSchedule: "never", steps: [step("find", "Find the ticket", "Finding")] };
	const pair = await lesson("Two desks", 2, config);
	await addLab(pair.id, "The second desk", 1, config);
	await api("PATCH", `/courses/${course.id}`, { status: "published" });

	const context = await browser.newContext({ viewport: { width: 375, height: 800 } });
	const page = await context.newPage();
	await page.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await page.getByLabel("Your name").fill("Grace Hopper");
	await page.getByLabel("Email address").fill(`grace-${Date.now()}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(page).toHaveURL(new RegExp(`/courses/${slug}/${practice.id}`));

	const fits = async () =>
		expect(
			await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
		).toBeLessThanOrEqual(0);
	const accessible = async () => {
		const found = await new AxeBuilder({ page })
			.include("[data-activity=lab]")
			.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
			.analyze();
		expect(found.violations).toEqual([]);
	};
	const lab = page.locator("[data-activity=lab]");
	const phase = (name: string) =>
		expect(lab.locator("[data-lab-phase]")).toHaveAttribute("data-lab-phase", name, {
			timeout: 30_000,
		});

	// --- Practice ------------------------------------------------------------------
	await expect(lab.getByRole("button", { name: "Start the lab" })).toBeVisible();
	await expect(lab.getByRole("button", { name: "Check my work" })).toHaveCount(0);
	await accessible();
	// By keyboard alone.
	await lab.getByRole("button", { name: "Start the lab" }).focus();
	await page.keyboard.press("Enter");
	await expect(lab.getByText("Your place is being set up.").first()).toBeVisible();
	await expect(page.locator("[data-lab-said]")).toContainText("Your place is being set up.");
	// It moves on by itself.
	await phase("ready");
	await expect(page.locator("[data-lab-said]")).toHaveText("Your place is ready.");
	await expect(lab.getByRole("link", { name: "Open your place" })).toHaveAttribute(
		"href",
		"https://desk.example.com/open",
	);
	await expect(lab.locator("code")).toHaveText("ada-17");
	await expect(lab.locator("[data-lab-seconds]")).toHaveText("120 minutes left");
	await expect(lab.locator("[data-lab-almost]")).toBeHidden();
	await context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await lab.getByRole("button", { name: "Copy User name" }).click();
	await expect(lab.getByRole("button", { name: "Copied" })).toBeVisible();
	expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("ada-17");

	const message = lab.locator("[data-lab-message]");
	const state = lab.locator("[data-step-state]");
	const check = lab.getByRole("button", { name: "Check my work" });
	await check.click();
	await expect(state).toHaveText("Not passed yet");
	await expect(message).toHaveText("No answer yet.");
	newest().state = "broken";
	await check.click();
	await expect(state).toHaveText("Place not as it should be");
	await expect(message).toContainText("The inbox is gone. Start over");
	await accessible();
	await lab.getByRole("button", { name: "Show a hint" }).click();
	await expect(lab.locator("[data-lab-hint]")).toContainText("Look under Inbox.");
	await lab.getByRole("button", { name: "Show the next hint" }).click();
	await expect(lab.locator("[data-lab-hint]")).toHaveCount(2);
	await expect(lab.getByRole("button", { name: /hint/ })).toHaveCount(0);

	// Starting over asks first.
	const dialog = page.getByRole("alertdialog", { name: "Start over?" });
	// Refused until ten seconds after the place was asked for, and then pressed again.
	await expect(async () => {
		await lab.getByRole("button", { name: "Start over" }).click();
		await dialog.getByRole("button", { name: "Start over" }).click();
		await expect(dialog).toBeHidden();
		await expect.poll(() => newest().state, { timeout: 2000 }).toBeUndefined();
	}).toPass({ timeout: 40_000 });
	await phase("ready");
	down = true;
	await check.click();
	await expect(state).toHaveText("Could not check");
	await expect(message).toContainText("could not be checked just now");
	down = false;
	newest().done.add("find");
	await check.click();
	await expect(state).toHaveText("Passed");
	await expect(lab.locator("[data-state]")).toHaveText("Done");
	await fits();
	await lab.getByRole("button", { name: "End the lab" }).click();
	await page
		.getByRole("alertdialog", { name: "End the lab?" })
		.getByRole("button", { name: "End the lab" })
		.click();
	await expect(lab.getByRole("button", { name: "Start again" })).toBeVisible();

	// --- The exam ------------------------------------------------------------------
	const examUrl = new URL(`/courses/${slug}/${exam.id}`, page.url()).href;
	await page.goto(examUrl);
	await expect(lab).toContainText("You have 30 minutes.");
	await expect(lab).toContainText("This is attempt 1 of 2.");
	await expect(lab).toContainText("This exam is not supervised");
	// What it asks is shown once it has started.
	await expect(lab.locator("[data-lab-step]")).toHaveCount(0);
	await accessible();

	// Without JavaScript: the forms and a link do it.
	const plain = await browser.newContext({
		javaScriptEnabled: false,
		storageState: await context.storageState(),
	});
	const noScript = await plain.newPage();
	await noScript.goto(examUrl);
	await noScript.getByRole("button", { name: "Start the exam" }).click();
	await expect(async () => {
		const again = noScript.getByRole("link", { name: "Look again" });
		if (await again.isVisible()) await noScript.goto(examUrl);
		await expect(noScript.locator("[data-lab-step]")).toHaveCount(2, { timeout: 1000 });
	}).toPass({ timeout: 30_000 });
	await expect(noScript.locator("[data-lab-seconds]")).toHaveText("30 minutes left");
	await expect(noScript.getByRole("button", { name: /Check my work|hint|Start over/ })).toHaveCount(
		0,
	);
	newest().done.add("find");
	await noScript.getByRole("button", { name: "Hand in the exam" }).click();
	await expect(noScript.locator("[data-lab-phase=ready]")).toHaveCount(0);
	await plain.close();

	// The first tab says how it went: what to work on, and no check's words.
	await page.reload();
	await phase("start");
	await expect(lab).toContainText("You did not pass the exam this time.");
	await expect(lab.locator("[data-lab-areas] li")).toHaveText(["Answering customers"]);
	await expect(lab).not.toContainText("No answer yet.");
	await expect(lab.locator("[data-lab-step]")).toHaveCount(0);
	await accessible();

	// The second attempt, with the time almost up: the browser's clock only shows it.
	await page.clock.install();
	await lab.getByRole("button", { name: "Take the exam again" }).click();
	await expect(async () => {
		await page.clock.runFor(5000);
		await expect(lab.locator("[data-lab-phase]")).toHaveAttribute("data-lab-phase", "ready", {
			timeout: 1000,
		});
	}).toPass({ timeout: 30_000 });
	await page.clock.fastForward("26:00");
	await expect(lab.locator("[data-lab-almost]")).toBeVisible();
	await expect(lab.locator("[data-lab-almost]")).toContainText("left. Your work is then checked");
	await expect(page.locator("[data-lab-said]")).toContainText("left. Your work is then checked");
	await accessible();
	// More time, given while the page is open, shows there by itself.
	const { data: runs } = (await api(
		"GET",
		`/lab-runs?activityId=${exam.activityId}`,
	)) as unknown as {
		data: { enrollmentId: string }[];
	};
	await api(
		"POST",
		`/enrollments/${runs[0]?.enrollmentId}/activities/${exam.activityId}/allowances`,
		{ minutes: 30, reason: "Agreed beforehand" },
	);
	await expect(async () => {
		await page.clock.runFor(60_000);
		await expect(lab.locator("[data-lab-seconds]")).toHaveText(/^(59|60) minutes left$/, {
			timeout: 1000,
		});
	}).toPass({ timeout: 30_000 });
	await expect(lab.locator("[data-lab-almost]")).toBeHidden();
	await page.clock.fastForward("59:00");
	await page.clock.fastForward("10:00");
	// Ten minutes past the end by this browser's clock: the exam goes on.
	await page.reload();
	await expect(lab.locator("[data-lab-seconds]")).toHaveText(/^(59|60) minutes left$/);
	newest().done.add("find").add("answer");
	await lab.getByRole("button", { name: "Hand in the exam" }).click();
	await page
		.getByRole("alertdialog", { name: "Hand in the exam?" })
		.getByRole("button", { name: "Hand in the exam" })
		.click();
	await expect(async () => {
		await page.clock.runFor(5000);
		await expect(lab).toContainText("You passed the exam.", { timeout: 1000 });
	}).toPass({ timeout: 30_000 });
	await expect(lab.locator("[data-state]")).toHaveText("Done");
	await expect(lab.getByRole("button", { name: /exam/ })).toHaveCount(0);

	// One lab moving on by itself leaves the other's clock as it was.
	await page.goto(new URL(`/courses/${slug}/${pair.id}`, page.url()).href);
	const start = async (at: number, ready: () => Promise<unknown>) => {
		await lab.nth(at).getByRole("button", { name: "Start the lab" }).click();
		await expect(lab.nth(at).locator("[data-lab-phase=preparing]")).toBeVisible();
		await ready();
		await expect(async () => {
			await page.clock.runFor(5000);
			await expect(lab.nth(at).locator("[data-lab-phase=ready]")).toBeVisible({ timeout: 1000 });
		}).toPass({ timeout: 30_000 });
	};
	await start(0, async () => {});
	await start(1, () => page.clock.fastForward("30:00"));
	await expect(lab.nth(1).locator("[data-lab-seconds]")).toHaveText(/^1(19|20) minutes left$/);
	await expect(lab.nth(0).locator("[data-lab-seconds]")).toHaveText(/^(8[5-9]|90) minutes left$/);
	await context.close();
	await api("DELETE", `/courses/${course.id}`);
});
