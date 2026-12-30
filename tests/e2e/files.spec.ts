import { readFileSync } from "node:fs";
import { expect, test, webkit } from "@playwright/test";

/**
 * Files kept with Monopane: an admin uploads a course's cover picture, adds
 * a picture and a PDF to a reading, finds them on the Files page and deletes
 * one after being asked. The files are served from the project's content
 * address, never from this site, and a user sees the picture in the lesson.
 * And a quiz's questions of each kind, made and changed in the editor, one
 * with a picture sent with its form. And a video uploaded to a lesson, which
 * plays in an iPhone's kind of browser.
 *
 * It needs Monopane's file storage (the bucket SCORM packages are kept in).
 * Against an API without it, the test skips itself, unless
 * SCORM_TEST=required (CI, where the API runs with a bucket of its own:
 * scripts/starter-local-api.sh).
 */

const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

// A 2 by 2 PNG, and a PDF of one page.
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4zwAE/xkgFAAb8gP91pbyKwAAAABJRU5ErkJggg==",
	"base64",
);
const PDF = Buffer.from(
	"%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n",
);

/** The reading's text as Markdown: the editor remembers the choice in this browser. */
async function inMarkdown(page: import("@playwright/test").Page) {
	const button = page.getByRole("button", { name: "Plain text" });
	await expect(button).toBeVisible();
	if ((await button.getAttribute("aria-pressed")) !== "true") await button.click();
	await expect(page.locator("textarea[name=content]")).toBeVisible();
}

test("an admin uploads a cover, a picture and a PDF, and deletes one from Files", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const stamp = Date.now();
	const title = `Photography ${stamp}`;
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
	await page.getByLabel("What it covers").fill("Seeing light.");
	await page.getByRole("button", { name: "Create course" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
	const courseUrl = page.url().split("?")[0] ?? "";
	await expect(page.getByRole("link", { name: "Lessons", exact: true })).toHaveAttribute(
		"aria-current",
		"page",
	);
	await page.getByLabel("New lesson").fill("Light");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(page).toHaveURL(/\/lessons\/lsn_/);
	const lessonId = page.url().split("?")[0]?.split("/").pop() ?? "";

	// --- A reading with a picture, then a PDF --------------------------------
	await page.getByRole("link", { name: "Add reading", exact: true }).click();
	await expect(heading).toHaveText("New reading");
	await page.getByLabel("Title").fill("Exposure");
	await inMarkdown(page);
	const text = page.locator("textarea[name=content]");
	await text.fill("Light makes the picture.");
	await page.getByLabel("Add a picture or PDF").setInputFiles({
		name: "light-diagram.png",
		mimeType: "image/png",
		buffer: PNG,
	});
	await page.getByRole("button", { name: "Add reading" }).click();
	const unavailable = page.getByText("Uploads are not available yet");
	await expect(done.or(unavailable)).toBeVisible();
	if (await unavailable.count()) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no file storage");
	}
	await expect(done).toHaveText(
		"Reading added as a draft, with the picture at the end of its text.",
	);
	await expect(heading).toHaveText("Exposure");
	await inMarkdown(page);
	const picture =
		/!\[light diagram\]\((https?:\/\/[^)]+--content\.[^)]+\/f\/[0-9a-f]{32}\/light-diagram\.png)\)/;
	await expect(text).toHaveValue(new RegExp(`^Light makes the picture\\.\\n\\n${picture.source}$`));
	const pictureUrl = picture.exec(await text.inputValue())?.[1] ?? "";

	// Served from the content address, as a file that can run nothing. Opened
	// in a tab of its own: only the browser finds *.localhost on this machine.
	const tab = await page.context().newPage();
	const served = await tab.goto(pictureUrl);
	expect(served?.status()).toBe(200);
	const headers = (await served?.allHeaders()) ?? {};
	expect(headers["content-type"]).toBe("image/png");
	expect(headers["x-content-type-options"]).toBe("nosniff");
	expect(headers["content-security-policy"]).toContain("sandbox");
	expect(headers["set-cookie"]).toBeUndefined();

	await page.getByLabel("Add a picture or PDF").setInputFiles({
		name: "Week 1 worksheet.pdf",
		mimeType: "application/pdf",
		buffer: PDF,
	});
	await page.getByRole("button", { name: "Save reading" }).click();
	await expect(done).toHaveText("Reading saved, with the PDF at the end of its text.");
	await inMarkdown(page);
	const document =
		/\[Week 1 worksheet \(PDF\)\]\((https?:\/\/[^)]+\/f\/[0-9a-f]{32}\/Week-1-worksheet\.pdf)\)$/;
	await expect(text).toHaveValue(document);
	const pdfUrl = document.exec(await text.inputValue())?.[1] ?? "";
	// A PDF is downloaded, under its name.
	const [download] = await Promise.all([
		tab.waitForEvent("download"),
		tab.goto(pdfUrl).catch(() => null),
	]);
	expect(download.suggestedFilename()).toBe("Week-1-worksheet.pdf");

	// An SVG is refused, and the reading keeps what was typed.
	await text.fill("Changed, not saved.");
	await page.getByLabel("Add a picture or PDF").setInputFiles({
		name: "logo.svg",
		mimeType: "image/svg+xml",
		buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
	});
	await page.getByRole("button", { name: "Save reading" }).click();
	await expect(page.locator("[data-admin-error]")).toContainText("An SVG cannot be uploaded");

	// --- The course's cover ---------------------------------------------------
	await page.goto(`${courseUrl}/details`);
	await expect(page.locator("[data-admin-cover]")).toHaveCount(0);
	await page.getByLabel("Cover picture").setInputFiles({
		name: "cover.png",
		mimeType: "image/png",
		buffer: PNG,
	});
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(done).toHaveText("Course saved, with its new cover picture.");
	const cover = page.locator("[data-admin-cover]");
	await expect(cover).toHaveAttribute("src", /--content\.[^/]+\/f\/[0-9a-f]{32}\/cover\.png$/);
	await expect
		.poll(() => cover.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth))
		.toBe(2);
	// Saving the form again keeps it: its address is the uploaded one.
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(done).toHaveText("Course saved.");
	await expect(page.locator("[data-admin-cover]")).toHaveCount(1);
	// What it keeps in view when cropped goes in its address, and the content
	// address answers it smaller, cropped there, in AVIF or WebP (#960).
	await page.getByLabel("What the cover keeps in view when it is cropped").selectOption("The top");
	await page.getByRole("button", { name: "Save course" }).click();
	await expect(done).toHaveText("Course saved.");
	await expect(cover).toHaveAttribute("src", /\/cover\.png\?focus=0\.5,0$/);
	await expect(page.getByLabel("What the cover keeps in view when it is cropped")).toHaveValue(
		"0.5,0",
	);
	// Opened in a tab: only the browser resolves the content address's *.localhost name.
	const viewer = await page.context().newPage();
	const sized = await viewer.goto(`${await cover.getAttribute("src")}&w=320&ar=16:9`);
	expect(sized?.status()).toBe(200);
	expect(sized?.headers()["content-type"]).toMatch(/^image\/(avif|webp)$/);
	await viewer.close();

	// --- The Files page: the three files, and one deleted after asking --------
	await page.getByRole("link", { name: "Files", exact: true }).first().click();
	await expect(heading).toHaveText("Files");
	await expect(page.locator("[data-admin-storage]")).toContainText("Pictures, PDFs and videos");
	const rows = page.locator(
		'[data-admin-file="light-diagram.png"], [data-admin-file="Week-1-worksheet.pdf"], [data-admin-file="cover.png"]',
	);
	await expect(rows.filter({ hasText: title })).toHaveCount(3);
	// The newest first: this test's own.
	await page.getByLabel("Actions for Week-1-worksheet.pdf", { exact: true }).first().click();
	await page.getByRole("button", { name: "Delete file" }).click();
	await page
		.getByRole("alertdialog", { name: "Delete Week-1-worksheet.pdf?" })
		.getByRole("button", { name: "Delete", exact: true })
		.click();
	await expect(done).toHaveText("File deleted.");
	await expect(rows.filter({ hasText: title })).toHaveCount(2);
	// Asked past the tab's cache, which keeps a file an hour.
	expect((await tab.goto(`${pdfUrl}?after-deleting`))?.status()).toBe(404);
	await tab.close();

	// --- A user sees the picture in the lesson ---------------------------------
	await page.goto(courseUrl);
	await page.getByRole("button", { name: "Publish everything" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Publish everything" }).click();
	await expect(done).toHaveText("The course and everything in it is published.");
	const userContext = await browser.newContext();
	const user = await userContext.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ansel Adams");
	await user.getByLabel("Email address").fill(`ansel-${stamp}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	await expect(user).toHaveURL(new RegExp(`/courses/${slug}/${lessonId}(\\?enrolled=1)?$`));
	const shown = user.locator("[data-activity=reading] img[alt='light diagram']");
	await expect(shown).toHaveAttribute("src", pictureUrl);
	// It comes at a width from its srcset (#960); a width descriptor scales naturalWidth.
	await expect
		.poll(() =>
			shown.evaluate(
				(img: HTMLImageElement) => img.complete && img.naturalWidth > 0 && img.currentSrc,
			),
		)
		.toMatch(/\/light-diagram\.png\?w=\d+$/);
	await userContext.close();
});

test("an admin makes and changes a question of each kind, one with a picture", async ({ page }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	const rows = page.locator("[data-admin-question]");

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.getByRole("link", { name: "Create course" }).first().click();
	await page.getByLabel("Course title").fill(`Kinds of question ${Date.now()}`);
	await page.getByLabel("What it covers").fill("Every kind.");
	await page.getByRole("button", { name: "Create course" }).click();
	await page.getByLabel("New lesson").fill("Check");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(page).toHaveURL(/\/lessons\/lsn_/);

	// The first question: true or false, its two choices filled in.
	await page.getByRole("link", { name: "Add quiz", exact: true }).click();
	await page.getByLabel("Title").fill("Every kind");
	await page.getByLabel("Kind of first question").selectOption("true_false");
	await page.getByLabel("First question", { exact: true }).fill("Water is wet.");
	await page.getByLabel("Right answers, one per line").fill("True");
	await page.getByRole("button", { name: "Add quiz" }).click();
	await expect(done).toHaveText("Quiz added as a draft.");
	await expect(rows).toHaveCount(1);
	await expect(rows.first()).toContainText("One right answer");
	const quizUrl = page.url().split("?")[0] ?? "";

	/** Adds a question of a kind from the editor's new-question page. */
	const add = async (kind: string, text: string, answers: string, more?: () => Promise<void>) => {
		await page.getByRole("link", { name: "Add question" }).click();
		await expect(heading).toHaveText("New question");
		await page.getByLabel("Kind of question").selectOption(kind);
		await page.getByLabel("Question", { exact: true }).fill(text);
		await page.getByLabel("Right answers, one per line").fill(answers);
		await more?.();
		await page.getByRole("button", { name: "Add question" }).click();
		await expect(done).toHaveText("Question added.");
	};

	// Matching, with a picture: refused without saying what it shows.
	await page.getByRole("link", { name: "Add question" }).click();
	await page.getByLabel("Kind of question").selectOption("matching");
	await page.getByLabel("Question", { exact: true }).fill("Match the codes.");
	await page.getByLabel("Right answers, one per line").fill("404 = Not found\n500 = Server error");
	await page.getByLabel("Choices, one per line").fill("Teapot");
	await page
		.getByLabel("Picture (optional)", { exact: true })
		.setInputFiles({ name: "codes.png", mimeType: "image/png", buffer: PNG });
	await page.getByRole("button", { name: "Add question" }).click();
	await expect(page.locator("[data-admin-error]")).toContainText("Say what the picture shows");
	await page
		.getByLabel("Picture (optional)", { exact: true })
		.setInputFiles({ name: "codes.png", mimeType: "image/png", buffer: PNG });
	await page.getByLabel("What the picture shows").fill("A table of status codes.");
	await page.getByRole("button", { name: "Add question" }).click();
	const unavailable = page.getByText("Uploads are not available yet");
	await expect(done.or(unavailable)).toBeVisible();
	if (await unavailable.count()) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no file storage");
	}
	await expect(done).toHaveText("Question added.");

	await add("ordering", "Put the steps in order.", "Plug it in\nSwitch it on\nLog in");
	await add("numeric", "How many sides has a square?", "4", async () => {
		await page.getByLabel("Unit").fill("sides");
	});
	await expect(rows).toHaveCount(4);
	await expect(rows.nth(1)).toContainText("Matching");
	await expect(rows.nth(2)).toContainText("Ordering");
	await expect(rows.nth(3)).toContainText("Number");

	// Changed: the matching question keeps its picture and pairs, the number gets a margin.
	await rows.nth(1).getByRole("link").first().click();
	await expect(heading).toHaveText("Question");
	await expect(
		page.getByLabel("Pairs, one per line: the item, then = and what it matches"),
	).toHaveValue("404 = Not found\n500 = Server error");
	await expect(page.getByLabel("Extra matches that fit no item, one per line")).toHaveValue(
		"Teapot",
	);
	await expect(page.getByLabel("What the picture shows")).toHaveValue("A table of status codes.");
	await expect(page.getByLabel("Remove the picture")).not.toBeChecked();
	await page.getByLabel("Question", { exact: true }).fill("Match each code.");
	await page.getByRole("button", { name: "Save question" }).click();
	await expect(done).toHaveText("Question saved.");
	await rows.nth(3).getByRole("link").first().click();
	await expect(page.getByLabel("The right number")).toHaveValue("4");
	await page.getByLabel("How far off still counts as right").fill("0,5");
	await page.getByRole("button", { name: "Save question" }).click();
	await expect(done).toHaveText("Question saved.");
	await rows.nth(3).getByRole("link").first().click();
	await expect(page.getByLabel("How far off still counts as right")).toHaveValue("0.5");
	await expect(page.getByLabel("Unit")).toHaveValue("sides");
	// The picture is still there after its question was changed.
	await page.goto(quizUrl);
	await rows.nth(1).getByRole("link").first().click();
	await expect(page.getByLabel("Remove the picture")).toBeVisible();
});

test("an admin uploads a video, and a user plays it in the lesson", async ({ page, browser }) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	const stamp = Date.now();
	const slug = `moving-pictures-${stamp}`;
	const done = page.locator("[data-admin-done]");
	const clip = readFileSync(new URL("../support/clip.mp4", import.meta.url));

	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	await page.getByRole("link", { name: "Create course" }).first().click();
	await page.getByLabel("Course title").fill(`Moving pictures ${stamp}`);
	await page.getByLabel("What it covers").fill("Watching.");
	await page.getByRole("button", { name: "Create course" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
	const courseUrl = page.url().split("?")[0] ?? "";
	await page.getByLabel("New lesson").fill("Watch");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(page).toHaveURL(/\/lessons\/lsn_/);

	await page.getByRole("link", { name: "Add video", exact: true }).click();
	await expect(page).toHaveURL(/type=video/);
	const addVideoUrl = page.url();
	await page.getByLabel("Title").fill("The clip");
	const file = page.getByLabel("Or upload the video");
	const add = page.getByRole("button", { name: "Add video" });
	const progress = page.locator("[data-send-progress]");
	// One that is no MP4 is refused before it is sent, and the form stays.
	await file.setInputFiles({ name: "clip.mov", mimeType: "video/quicktime", buffer: clip });
	await add.click();
	await expect(progress).toContainText("Choose an MP4 file");
	await file.setInputFiles({ name: "clip.mp4", mimeType: "video/mp4", buffer: clip });
	await page.getByLabel("Or upload a caption file").setInputFiles({
		name: "english.vtt",
		mimeType: "text/vtt",
		buffer: Buffer.from("WEBVTT\n\n00:00.000 --> 00:02.000\nHello.\n"),
	});
	await page.getByLabel("Language of the caption file").fill("en");
	await add.click();
	const unavailable = page.getByText("Uploads are not available yet");
	await expect(done.or(unavailable)).toBeVisible();
	if (await unavailable.count()) {
		test.skip(process.env.SCORM_TEST !== "required", "This Monopane has no file storage");
	}
	await expect(done).toHaveText("Video added as a draft.");

	// An upload started whose file never comes: listed apart, with where it goes.
	const started = await page.request.post(addVideoUrl, {
		headers: { Origin: new URL(page.url()).origin },
		multipart: {
			do: "video-address",
			type: "video",
			fileName: `cut-off-${stamp}.mp4`,
			size: "2048",
		},
	});
	expect(started.ok()).toBe(true);
	await page.goto("/admin/files");
	await expect(page.locator('[data-admin-file="clip.mp4"]').first()).toContainText("clip.mp4");
	await expect(page.locator("[data-admin-files-missing]")).toContainText(`cut-off-${stamp}.mp4`);
	await expect(page.locator(`[data-admin-file="cut-off-${stamp}.mp4"]`)).toHaveCount(0);
	await page.goto(courseUrl);
	await page.getByRole("button", { name: "Publish everything" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Publish everything" }).click();
	await expect(done).toHaveText("The course and everything in it is published.");

	const userContext = await browser.newContext();
	const user = await userContext.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ansel Adams");
	await user.getByLabel("Email address").fill(`ansel-video-${stamp}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	// The page asks for the video by itself, a range of it.
	const asked = user.waitForResponse((response) => response.url().endsWith("/clip.mp4"));
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	const shown = user.locator("[data-activity=video] video");
	await expect(shown).toHaveAttribute("src", /--content\.[^/]+\/f\/[0-9a-f]{32}\/clip\.mp4$/);
	const src = (await shown.getAttribute("src")) ?? "";
	expect((await asked).status()).toBe(206);
	// Its captions are read from the project's content address (2 is loaded).
	const track = shown.locator("track");
	await expect(track).toHaveAttribute("src", /--content\.[^/]+\/f\/[0-9a-f]{32}\/english\.vtt$/);
	await expect
		.poll(() => track.evaluate((element) => (element as HTMLTrackElement).readyState))
		.toBe(2);
	await userContext.close();

	// Played to its end by WebKit, as an iPhone would; the Chromium of these
	// tests may have no H.264. Only CI installs it.
	if (process.env.SCORM_TEST === "required") {
		const phone = await webkit.launch();
		const tab = await phone.newPage();
		await tab.setContent(`<video src="${src}" muted></video>`);
		await expect
			.poll(() =>
				tab.evaluate(async () => {
					const video = document.querySelector("video");
					if (!video) return "no video";
					if (video.error) return video.error.message || video.error.code;
					if (video.paused && !video.ended) await video.play().catch(() => {});
					return video.ended;
				}),
			)
			.toBe(true);
		await phone.close();
	}
});
