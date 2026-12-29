import { type Page, expect, test } from "@playwright/test";
import { scormPackage } from "../support/scorm-package.mjs";

/**
 * A SCORM activity: an admin uploads a package in the editor, and a user
 * plays it in the whole window, where what it reports completes the
 * activity. The package plays on the project's SCORM address, in a frame;
 * the page lets it be framed and nothing else of it.
 *
 * It needs Monopane's package storage. Against an API without it, the test
 * skips itself, unless SCORM_TEST=required (CI, where the API runs with a
 * bucket of its own: scripts/starter-local-api.sh).
 */

const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

test("an admin uploads a SCORM package, and a user plays it in the whole window", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const title = `Compliance ${Date.now()}`;
	const slug = title.toLowerCase().replace(/ /g, "-");
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);

	await page.getByRole("link", { name: "Create course" }).first().click();
	await page.getByLabel("Course title").fill(title);
	await page.getByLabel("What it covers").fill("A package bought from a library.");
	await page.getByRole("button", { name: "Create course" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
	const courseUrl = page.url().split("?")[0] ?? "";
	// A new course opens on its Lessons tab. Not clicked again: the router
	// would fetch the same page and swap it in after the lesson's name was
	// typed, and "Add lesson" would then send nothing.
	await expect(page.getByRole("link", { name: "Lessons", exact: true })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await page.getByLabel("New lesson").fill("The package");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(page).toHaveURL(/\/lessons\/lsn_/);
	const lessonId = page.url().split("?")[0]?.split("/").pop() ?? "";

	// A SCORM activity is made first, then given its package.
	await page.getByRole("link", { name: "Add SCORM package", exact: true }).click();
	await expect(heading).toHaveText("New SCORM package");
	await page.getByLabel("Title").fill("Hello package");
	await page.getByLabel("A line about it").fill("Bought from a course library.");
	await page.getByRole("button", { name: "Add SCORM package" }).click();
	await expect(done).toHaveText("SCORM package added as a draft. Upload its zip below.");
	await expect(heading).toHaveText("Hello package");
	const activityId = page.url().split("?")[0]?.split("/").pop() ?? "";

	const unavailable = page.locator("#package [data-admin-error], #package [role=alert]");
	if (await unavailable.count()) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no package storage");
	}
	await page.getByLabel("Zip file", { exact: true }).setInputFiles({
		name: "hello.zip",
		mimeType: "application/zip",
		buffer: scormPackage(),
	});
	await page.getByRole("button", { name: "Upload package" }).click();
	await expect(done).toHaveText("Package uploaded: SCORM 1.2.");
	await expect(page.locator("[data-admin-package]")).toContainText("Hello, SCORM");
	await expect(page.locator("[data-admin-package]")).toContainText("index.html");

	await page.goto(courseUrl);
	await page.getByRole("button", { name: "Publish everything" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Publish everything" }).click();
	await expect(done).toHaveText("The course and everything in it is published.");

	// A course of one package: its page shows the package and replaces it,
	// with no lesson page to open.
	const own = page.locator("[data-course-package]");
	await expect(
		page.getByRole("heading", { name: "This course is one SCORM package" }),
	).toBeVisible();
	await expect(own.locator("[data-admin-package]")).toContainText("Hello, SCORM");
	await own.getByLabel("A new zip file").setInputFiles({
		name: "hello.zip",
		mimeType: "application/zip",
		buffer: scormPackage(),
	});
	await own.getByRole("button", { name: "Replace package" }).click();
	await expect(done).toHaveText("Package uploaded: SCORM 1.2.");
	expect(page.url().split("?")[0]).toBe(courseUrl);

	// --- A user plays it ------------------------------------------------------
	const playUrl = `/courses/${slug}/${lessonId}/play/${activityId}`;
	const player = "iframe[data-scorm-player]";
	/** Someone new, enrolled in the course: one package, so its player opens, with no outline between. */
	const enrol = async (name: string) => {
		const user = await (await browser.newContext()).newPage();
		await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
		await user.getByLabel("Your name").fill(name);
		await user
			.getByLabel("Email address")
			.fill(`${name.split(" ")[0]?.toLowerCase()}-${Date.now()}@example.com`);
		await user.getByRole("button", { name: "Sign in", exact: true }).click();
		await user.getByRole("button", { name: "Enroll in this course" }).click();
		await expect(user).toHaveURL(new RegExp(`${playUrl}$`));
		const sco = user.frameLocator(player).frameLocator("#content");
		await expect(sco.getByRole("heading", { level: 1 })).toHaveText(`Hello, ${name}`);
		return { user, sco };
	};
	const { user, sco } = await enrol("Grace Hopper");
	const saves = user.getByRole("status");
	await expect(saves).toHaveText("Progress saved");
	await expect(user.locator("html")).not.toHaveAttribute("data-navigating");
	await expect(user.getByRole("heading", { level: 1 })).toHaveText("Hello package");
	await expect(user.getByRole("banner").getByRole("link")).toHaveText(["Back to course"]);

	// The window's width, and its height less the bar, on the tall slide and the
	// short one, with the package's own Next in view and nothing around it to scroll.
	for (const size of [
		{ width: 1440, height: 900 },
		{ width: 390, height: 844 },
	]) {
		await user.setViewportSize(size);
		await user.reload();
		const whole = async () => {
			const frame = await user.locator(player).boundingBox();
			const bar = await user.getByRole("banner").boundingBox();
			expect(frame).toMatchObject({ x: 0, y: bar?.height, width: size.width });
			expect((frame?.y ?? 0) + (frame?.height ?? 0)).toBe(size.height);
			expect(
				await user.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
			).toBeLessThanOrEqual(0);
		};
		const scrolled = () => sco.locator("html").evaluate((html) => html.scrollTop);
		const next = sco.getByRole("button", { name: "Next" });
		await expect(next).toBeInViewport();
		await expect(saves).toHaveText("Progress saved");
		await whole();
		await sco.locator("html").evaluate((html) => html.scrollTo(0, 1500));
		expect(await scrolled()).toBe(1500);
		await next.click();
		expect(await scrolled()).toBe(0);
		await whole();
	}

	// Left before it is finished: the course is under way, everywhere it is shown.
	await user.getByRole("link", { name: "Back to course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}$`));
	const standing = user.locator("[data-course-progress]");
	await expect(standing).toHaveText("In progress");
	await expect(user.locator("[data-lesson-state]")).toHaveCount(0);
	const resume = user.getByRole("link", { name: "Continue", exact: true });
	await expect(resume).toHaveAttribute("href", playUrl);
	await user.goto("/my-learning");
	const row = user.locator("[data-in-progress] li").filter({ hasText: title });
	await expect(row).toContainText("In progress");
	await expect(row.getByRole("link", { name: "Continue" })).toBeVisible();
	await user.goto("/");
	await expect(user.locator("[data-continue]")).toContainText(title);
	await expect(user.locator("[data-continue] [data-course-progress]")).toHaveText("In progress");
	await user.goto(playUrl);

	// By keyboard: Back is first, then the package, and back again.
	await user.reload();
	await expect(sco.getByRole("heading", { level: 1 })).toHaveText("Hello, Grace Hopper");
	const back = user.getByRole("link", { name: "Back to course" });
	await user.keyboard.press("Tab");
	await expect(back).toBeFocused();
	await user.keyboard.press("Tab");
	await expect(sco.getByRole("button", { name: "Finish" })).toBeFocused();
	await user.keyboard.press("Shift+Tab");
	await expect(back).toBeFocused();

	// Every page may frame the player's address, and the site itself, and video
	// hosts: the page above was swapped in, under the policy of the first.
	const playerUrl = new URL((await user.locator(player).getAttribute("src")) ?? "");
	expect(playerUrl.hostname).toMatch(/^(prj|tnt)-[a-z0-9]+--(content|scorm)\./);
	for (const path of ["/", playUrl]) {
		const policy = (await user.request.get(path)).headers()["content-security-policy"] ?? "";
		expect(policy).toContain(`frame-src 'self'`);
		expect(policy).toContain(playerUrl.origin);
	}

	// A save that fails is said, then sent again.
	let refused = 0;
	await user.route("**/state", (route) => (refused++ < 1 ? route.abort() : route.continue()));
	await sco.getByRole("button", { name: "Finish" }).click();
	await expect(sco.getByText("Finished: passed with 90.")).toBeVisible();
	await expect(saves).toHaveText("Not saved. Trying again…");
	await expect(saves).toHaveText("Progress saved");
	await back.click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}$`));
	await expect(standing).toHaveText("Completed");

	// The lesson's page plays nothing itself: it leads to the player, as Open again on the course page does.
	await user.goto(`/courses/${slug}/${lessonId}`);
	const activity = user.locator("[data-activity=scorm]");
	await expect(activity).toContainText("Bought from a course library.");
	await expect(activity.locator("[data-state]")).toHaveText("Done");
	await expect(activity.getByRole("link", { name: "Open again" })).toHaveAttribute("href", playUrl);
	// No "Mark as done": the package says when it is done.
	await expect(activity.getByRole("button", { name: /Mark as/ })).toHaveCount(0);
	await expect(user.locator("iframe")).toHaveCount(0);
	await user.goto(`/courses/${slug}`);
	await user.getByRole("link", { name: "Open again" }).click();
	await expect(user).toHaveURL(new RegExp(`${playUrl}$`));
	await expect(saves).toHaveText("Progress saved");
	await user.context().close();

	// Leaving saves what the package set and never saved itself, and the page
	// it leads to shows it at once: by the bar's link, and by the browser's Back.
	for (const [name, leave] of [
		["Ada Lovelace", (page: Page) => page.getByRole("link", { name: "Back to course" }).click()],
		["Alan Turing", (page: Page) => page.goBack()],
	] as const) {
		const left = await enrol(name);
		await left.sco.getByRole("button", { name: "Complete" }).click();
		await leave(left.user);
		await expect(left.user).toHaveURL(new RegExp(`/courses/${slug}$`));
		await expect(left.user.locator("[data-course-progress]")).toHaveText("Completed");
		await left.user.context().close();
	}

	// Its results: the 90 seconds the package recorded, the only time shown.
	await page.goto(`/admin/reports/activities/${activityId}`);
	await expect(heading).toHaveText("Hello package");
	const grace = page.locator('[data-results-person="Grace Hopper"]');
	// This package says "incomplete" each time it opens, and it was
	// opened again above: she has completed it all the same.
	await expect(grace).toContainText(/Passed|Completed/);
	await expect(grace).toContainText("90%");
	await expect(grace.locator("[data-results-time]")).toHaveText("2 min");
	await expect(page.locator('[data-stat="Time the package recorded"]')).toContainText("2 min");
});

test("an admin imports several packages at once, each a draft course or a reason", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	await page.goto("/admin/import");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin\/import$/);

	const stamp = Date.now();
	await page.getByLabel("Zip files").setInputFiles([
		{ name: `good-${stamp}.zip`, mimeType: "application/zip", buffer: scormPackage() },
		{ name: `broken-${stamp}.zip`, mimeType: "application/zip", buffer: Buffer.from("not a zip") },
	]);
	await page.getByRole("button", { name: "Upload packages" }).click();
	const progress = page.locator("[data-package-progress]");
	if ((await progress.textContent())?.includes("could not start")) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no package storage");
	}
	const outcome = page.getByRole("table", { name: "Packages sent" });
	await expect(outcome.locator("[data-package-outcome=added]")).toHaveCount(1);
	await expect(outcome.locator("[data-package-outcome=refused]")).toContainText(
		`broken-${stamp}.zip`,
	);
	await outcome.locator("[data-package-outcome=added] a").click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
});

test("an admin makes courses from SCORM zips where courses are made", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	await page.goto("/admin/courses");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin\/courses$/);
	const stamp = Date.now();
	const zip = (name: string, title: string) => ({
		name,
		mimeType: "application/zip",
		buffer: scormPackage(title),
	});
	const outcome = page.getByRole("table", { name: "Packages sent" });

	// One zip, one form: a published course titled from its package.
	await page.getByRole("link", { name: "Add a SCORM course" }).click();
	await page.getByLabel("Zip files").setInputFiles(zip(`intro-${stamp}.zip`, `Intro ${stamp}`));
	await page.getByRole("button", { name: "Upload" }).click();
	const progress = page.locator("[data-package-progress]");
	if ((await progress.textContent())?.includes("could not start")) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no package storage");
	}
	const added = outcome.locator("[data-package-outcome=added]");
	await expect(added).toHaveCount(1);
	await expect(added.getByRole("link", { name: `Intro ${stamp}` })).toBeVisible();
	await expect(added.locator("[data-package-status]")).toHaveText("Published");
	await expect(added.getByRole("link", { name: "Open as a learner" })).toHaveAttribute(
		"href",
		/^\/courses\//,
	);

	// Several zips, one module each, in the order chosen, taken in order.
	await page.goto("/admin/courses");
	await page.getByRole("link", { name: "Build a course from SCORM modules" }).click();
	await page.getByLabel("Course title").fill(`Built ${stamp}`);
	await page
		.getByLabel("Zip files")
		.setInputFiles([
			zip("02-second.zip", `Second ${stamp}`),
			zip("03-third.zip", `Third ${stamp}`),
			zip("01-first.zip", `First ${stamp}`),
		]);
	const order = page.locator("[data-package-order] [data-name]");
	await expect(order).toHaveText(["01-first.zip", "02-second.zip", "03-third.zip"]);
	// By keyboard: the third comes before the second.
	await page.getByRole("button", { name: "Move up 03-third.zip" }).focus();
	await page.keyboard.press("Enter");
	await expect(order).toHaveText(["01-first.zip", "03-third.zip", "02-second.zip"]);
	await expect(page.getByRole("button", { name: "Move up 03-third.zip" })).toBeFocused();
	await page.getByLabel("Learners take the modules in order").check();
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(outcome.locator("[data-package-outcome=added]")).toHaveCount(3);
	await outcome.getByRole("link", { name: `First ${stamp}` }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Built ${stamp}`);
	const builtUrl = page.url().split("#")[0] ?? "";
	expect(
		await page
			.locator("[data-admin-module]")
			.evaluateAll((rows) => rows.map((row) => row.getAttribute("data-admin-module"))),
	).toEqual([`First ${stamp}`, `Third ${stamp}`, `Second ${stamp}`]);
	await page.getByRole("link", { name: "Details", exact: true }).click();
	await expect(page.getByLabel(/^Lessons in order/)).toBeChecked();

	// A lesson from one zip, on the course's page.
	await page.goto(builtUrl);
	await page
		.getByRole("link", { name: `Add a lesson to Second ${stamp} from a SCORM package` })
		.click();
	await page
		.getByLabel("Zip file", { exact: true })
		.setInputFiles(zip("extra.zip", `Extra ${stamp}`));
	await page.getByRole("button", { name: "Upload" }).click();
	await expect(outcome.locator("[data-package-outcome=added]")).toHaveCount(1);
	await outcome.getByRole("link", { name: `Extra ${stamp}` }).click();
	await expect(page.locator(`[data-admin-lesson="Extra ${stamp}"]`)).toBeVisible();
});
