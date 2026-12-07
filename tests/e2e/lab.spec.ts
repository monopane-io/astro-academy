import type { Server } from "node:http";
import { expect, test } from "@playwright/test";
import { labCheckHandler, serve } from "../../seed/lab-check-endpoint.mjs";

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
	await user.getByRole("button", { name: "Enrol in this course" }).click();
	await user.getByRole("link", { name: "Start the course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${first.id}$`));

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
