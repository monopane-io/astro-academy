import { type Page, expect, test } from "@playwright/test";

/**
 * The visual editor of the admin area (src/lib/admin/text-editor.ts): an
 * admin writes a reading with the toolbar and the keyboard only, never typing
 * Markdown; what is saved is Markdown, opening and saving it again changes
 * nothing, the text box works without JavaScript, and a user sees the reading
 * as it was written.
 *
 * Like admin.spec.ts it needs MONOPANE_ADMIN_EMAIL and
 * MONOPANE_ADMIN_PASSWORD; without them it is skipped.
 */

const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const VIDEO = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";

async function signInAsAdmin(page: Page) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

test("an admin writes a reading without Markdown, and a user sees it as written", async ({
	page,
	browser,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(120_000);
	const title = `Writing ${Date.now()}`;
	const slug = title.toLowerCase().replace(/ /g, "-");
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	const toolbar = page.getByRole("toolbar", { name: "Formatting" });
	const editor = page.getByRole("textbox", { name: "Text", exact: true });
	const box = page.locator("textarea[name=content]");
	const press = (name: string) => toolbar.getByRole("button", { name, exact: true }).click();

	await signInAsAdmin(page);
	await page.getByRole("link", { name: "Create course" }).first().click();
	await page.getByLabel("Course title").fill(title);
	await page.getByRole("button", { name: "Create course" }).click();
	await expect(page).toHaveURL(/\/admin\/courses\/crs_/);
	const courseUrl = page.url().split("?")[0] ?? "";
	await page.getByLabel("New lesson", { exact: true }).fill("Day one");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(heading).toHaveText("Day one");
	await page.getByRole("link", { name: "Add reading", exact: true }).click();
	await expect(heading).toHaveText("New reading");
	await page.getByLabel("Title").fill("Welcome");

	// --- The editor, in place of the text box ----------------------------------
	await expect(editor).toBeVisible();
	await expect(box).toBeHidden();
	const names = await toolbar
		.getByRole("button")
		.evaluateAll((buttons) =>
			buttons.map((button) => button.getAttribute("aria-label") ?? button.textContent?.trim()),
		);
	expect(names).toEqual([
		"Heading",
		"Subheading",
		"Bold",
		"Italic",
		"Code",
		"Link",
		"Bulleted list",
		"Numbered list",
		"Callout",
		"Block of code",
		"Picture",
		"Video",
		"Plain text",
	]);

	// --- Written from the keyboard ----------------------------------------------
	await editor.click();
	await page.keyboard.type("Welcome");
	// Alt+F10 goes to the toolbar; its first button makes a heading.
	await page.keyboard.press("Alt+F10");
	await expect(toolbar.getByRole("button", { name: "Heading", exact: true })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(editor.locator("h2")).toHaveText("Welcome");
	await expect(editor).toBeFocused();
	await page.keyboard.press("End");
	await page.keyboard.press("Enter");
	await page.keyboard.type("This is ");
	await page.keyboard.press("Control+B");
	await page.keyboard.type("bold");
	await page.keyboard.press("Control+B");
	await page.keyboard.type(" and ");
	await page.keyboard.press("Control+I");
	await page.keyboard.type("italic");
	await page.keyboard.press("Control+I");
	// Marks typed as text stay text.
	await page.keyboard.type(", and 2 * 3 is not *marked*.");
	await expect(editor.locator("p").first()).toContainText("is not *marked*.");
	await page.keyboard.press("Enter");
	// Each step below waits for its result before the next keystroke, so the
	// test does not depend on how fast the editor moves its caret.
	await expect(editor.locator("p")).toHaveCount(2);
	// The arrow keys move along the toolbar.
	await page.keyboard.press("Alt+F10");
	for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowRight");
	await expect(toolbar.getByRole("button", { name: "Bulleted list" })).toBeFocused();
	await page.keyboard.press("Enter");
	await expect(editor.locator("ul")).toHaveCount(1);
	await expect(editor).toBeFocused();
	await page.keyboard.type("One");
	await expect(editor.locator("ul li")).toHaveText(["One"]);
	await page.keyboard.press("Enter");
	await expect(editor.locator("ul li")).toHaveCount(2);
	await page.keyboard.type("Two");
	await expect(editor.locator("ul li")).toHaveText(["One", "Two"]);
	await page.keyboard.press("Enter");
	await expect(editor.locator("ul li")).toHaveCount(3);
	await page.keyboard.press("Enter");
	await expect(editor.locator("ul li")).toHaveCount(2);
	await expect(editor.locator("ul + p")).toHaveCount(1);
	await page.keyboard.type("Read ");
	await expect(editor.locator("ul + p")).toContainText("Read");
	// Control+K asks for a link's address.
	await page.keyboard.press("Control+K");
	const dialog = page.getByRole("dialog");
	await expect(dialog).toBeVisible();
	await page.keyboard.type("https://example.com/handbook");
	await dialog.getByLabel("Words to link").fill("the handbook");
	await dialog.getByLabel("Words to link").press("Enter");
	await expect(dialog).toBeHidden();
	await expect(editor.locator("a")).toHaveText("the handbook");

	// --- A picture, a video and a callout from the toolbar ------------------------
	await editor.press("End");
	await page.keyboard.press("Enter");
	await expect(editor.locator("p").last()).toBeEmpty();
	await press("Picture");
	await dialog.getByLabel("Address").fill("https://example.com/chart.png");
	await dialog.getByLabel("What it shows").fill("A chart of sign-ups");
	await dialog.getByLabel("Caption (optional)").fill("Sign-ups by week");
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(editor.locator("img")).toHaveAttribute("alt", "A chart of sign-ups");
	await press("Video");
	await expect(dialog.getByLabel("Caption (optional)")).toBeHidden();
	await dialog.getByRole("button", { name: "Cancel" }).click();
	await press("Video");
	await dialog.getByLabel("Address").fill("https://example.com/not-a-video");
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(dialog.getByRole("alert")).toContainText("does not play as a video");
	await dialog.getByLabel("Address").fill(VIDEO);
	await dialog.getByRole("button", { name: "Done" }).click();
	await expect(editor.locator("figure[data-video]")).toContainText("YouTube video");
	await editor.press("Control+End");
	await expect(editor).toBeFocused();
	await page.keyboard.type("Mind this.");
	await expect(editor.locator("p").last()).toHaveText("Mind this.");
	await press("Callout");
	await expect(editor.locator("blockquote")).toContainText("Mind this.");
	// A callout's kind is chosen at its start.
	await editor.getByLabel("Kind of callout").selectOption("tip");

	// What the form sends is Markdown.
	const markdown = await box.inputValue();
	expect(markdown).toMatch(/^# Welcome$/m);
	expect(markdown).toContain("This is **bold** and *italic*, and 2 \\* 3 is not \\*marked\\*.");
	expect(markdown).toContain("- One\n- Two");
	expect(markdown).toContain("Read [the handbook](https://example.com/handbook)");
	expect(markdown).toContain(
		'![A chart of sign-ups](https://example.com/chart.png "Sign-ups by week")',
	);
	expect(markdown).toMatch(new RegExp(`^${VIDEO.replace(/[.?]/g, "\\$&")}$`, "m"));
	expect(markdown).toMatch(/^> \[!TIP\]\n> Mind this\.$/m);
	await page.getByRole("button", { name: "Add reading" }).click();
	await expect(done).toHaveText("Reading added as a draft.");

	// --- Opened and saved again, nothing changes ---------------------------------
	await page.getByRole("link", { name: "Welcome" }).click();
	await expect(editor.locator("strong")).toHaveText("bold");
	await expect(editor.locator("h2")).toHaveText("Welcome");
	const stored = await box.inputValue();
	expect(stored).toBe(markdown);
	await page.getByRole("button", { name: "Save reading" }).click();
	await expect(done).toHaveText("Reading saved.");
	await page.getByRole("link", { name: "Welcome" }).click();
	await expect(box).toHaveValue(stored);
	const readingUrl = page.url().split("?")[0] ?? "";

	// "Plain text" shows the text box, and back.
	const visual = page.locator("[data-text-editor-area]");
	await press("Plain text");
	await expect(box).toBeVisible();
	await expect(visual).toBeHidden();
	await expect(toolbar.getByRole("button", { name: "Plain text" })).toHaveAttribute(
		"aria-pressed",
		"true",
	);
	await expect(toolbar.getByRole("button", { name: "Bold" })).toBeHidden();
	await press("Plain text");
	await expect(visual).toBeVisible();
	await expect(box).toBeHidden();

	// --- Without JavaScript, the text box works and saves ---------------------------
	const plain = await browser.newContext({
		javaScriptEnabled: false,
		storageState: await page.context().storageState(),
	});
	const noScript = await plain.newPage();
	await noScript.goto(readingUrl);
	await expect(noScript.getByRole("toolbar")).toBeHidden();
	const plainBox = noScript.getByRole("textbox", { name: "Text", exact: true });
	await expect(plainBox).toBeVisible();
	await expect(plainBox).toHaveValue(stored);
	await plainBox.fill(`${stored}\n\nWritten *without* script.`);
	await noScript.getByRole("button", { name: "Save reading" }).click();
	await expect(noScript.locator("[data-admin-done]")).toHaveText("Reading saved.");
	await plain.close();

	// --- A quiz question's explanation, written in the editor ----------------------
	await page.getByRole("link", { name: "Day one" }).click();
	await page.getByText("Add activity", { exact: true }).click();
	await page.getByRole("link", { name: "Quiz", exact: true }).click();
	await page.getByLabel("Title").fill("Check");
	await page.getByLabel("Score needed to pass, in percent").fill("100");
	await page.getByLabel("First question", { exact: true }).fill("Which day is this?");
	await page.getByLabel("Choices, one per line").fill("Day one\nDay two");
	await page.getByLabel("Right answers, one per line").fill("Day one");
	const explanation = page.getByRole("textbox", { name: "Explanation (optional)" });
	await expect(page.locator("[data-text-editor-toolbar]")).toBeVisible();
	await explanation.click();
	await page.keyboard.type("The lesson is ");
	await page.keyboard.press("Control+B");
	await page.keyboard.type("Day one");
	await page.getByRole("button", { name: "Add quiz" }).click();
	await expect(done).toHaveText("Quiz added as a draft.");
	await page.locator("[data-admin-question] a").first().click();
	await expect(page.locator("textarea[name=explanation]")).toHaveValue("The lesson is **Day one**");
	// Saving the question keeps its explanation.
	await page.getByRole("button", { name: "Save question" }).click();
	await expect(done).toHaveText("Question saved.");
	await page.locator("[data-admin-question] a").first().click();
	await expect(explanation.locator("strong")).toHaveText("Day one");

	// --- A user sees it as it was written ------------------------------------------
	await page.goto(courseUrl);
	await page.getByRole("button", { name: "Publish everything" }).click();
	await page.getByRole("alertdialog").getByRole("button", { name: "Publish everything" }).click();
	await expect(done).toHaveText("The course and everything in it is published.");
	const userContext = await browser.newContext();
	const user = await userContext.newPage();
	await user.goto(`/sign-in?next=${encodeURIComponent(`/courses/${slug}`)}`);
	await user.getByLabel("Your name").fill("Ada Lovelace");
	await user.getByLabel("Email address").fill(`ada-${Date.now()}@example.com`);
	await user.getByRole("button", { name: "Sign in", exact: true }).click();
	await user.getByRole("button", { name: "Enroll in this course" }).click();
	const reading = user.locator("[data-activity=reading]");
	await expect(reading.getByRole("heading", { name: "Welcome", level: 3 })).toBeVisible();
	await expect(reading.locator("strong")).toHaveText("bold");
	await expect(reading.locator("em").first()).toHaveText("italic");
	await expect(reading).toContainText("2 * 3 is not *marked*.");
	await expect(reading.locator("li")).toHaveText(["One", "Two"]);
	await expect(reading.getByRole("link", { name: "the handbook" })).toHaveAttribute(
		"href",
		"https://example.com/handbook",
	);
	await expect(reading.getByRole("img", { name: "A chart of sign-ups" })).toHaveAttribute(
		"src",
		"https://example.com/chart.png",
	);
	await expect(reading.locator("iframe")).toHaveAttribute(
		"src",
		"https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ",
	);
	await expect(reading.locator("figure figcaption")).toHaveText("Sign-ups by week");
	await expect(reading.locator("blockquote[data-kind=tip] p")).toHaveText(["Tip", "Mind this."]);
	await expect(reading.locator("em").last()).toHaveText("without");
	await userContext.close();
});

test("Enter on the dialog's Cancel cancels, and text typed after Plain text is what is saved", async ({
	page,
}) => {
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(60_000);
	const done = page.locator("[data-admin-done]");
	const heading = page.getByRole("heading", { level: 1 });
	const toolbar = page.getByRole("toolbar", { name: "Formatting" });
	const editor = page.getByRole("textbox", { name: "Text", exact: true });
	const box = page.locator("textarea[name=content]");
	const dialog = page.getByRole("dialog");

	await signInAsAdmin(page);
	await page.getByRole("link", { name: "Create course" }).first().click();
	await page.getByLabel("Course title").fill(`Switching ${Date.now()}`);
	await page.getByRole("button", { name: "Create course" }).click();
	await page.getByLabel("New lesson", { exact: true }).fill("Day one");
	await page.getByRole("button", { name: "Add lesson" }).click();
	await expect(heading).toHaveText("Day one");
	await page.getByRole("link", { name: "Add reading", exact: true }).click();
	await page.getByLabel("Title").fill("Notes");
	await expect(page.locator("[data-text-editor-toolbar]")).toBeVisible();
	await editor.click();
	await page.keyboard.type("Written in the editor.");

	// Enter on a button in the dialog presses that button.
	await page.keyboard.press("Control+K");
	await expect(dialog).toBeVisible();
	await dialog.getByLabel("Address").fill("https://example.com/not-wanted");
	await dialog.getByRole("button", { name: "Cancel" }).focus();
	await page.keyboard.press("Enter");
	await expect(dialog).toBeHidden();
	await expect(editor.locator("a")).toHaveCount(0);

	// Edited in the editor, then typed in the text box: the text box is saved.
	await toolbar.getByRole("button", { name: "Plain text", exact: true }).click();
	await expect(box).toBeVisible();
	await box.fill("Written in the editor.\n\nTyped as text.");
	await page.getByRole("button", { name: "Add reading" }).click();
	await expect(done).toHaveText("Reading added as a draft.");
	await page.getByRole("link", { name: "Notes" }).click();
	await expect(box).toHaveValue("Written in the editor.\n\nTyped as text.");
	// The editor again, for whoever uses this browser next.
	await toolbar.getByRole("button", { name: "Plain text", exact: true }).click();
	await expect(editor).toBeVisible();

	// A block of code's filename is a field at its top (#961).
	await toolbar.getByRole("button", { name: "Plain text", exact: true }).click();
	await box.fill('```sh title="setup.sh"\nnpm ci\n```');
	await toolbar.getByRole("button", { name: "Plain text", exact: true }).click();
	const filename = editor.getByLabel("Filename");
	await expect(filename).toHaveValue("setup.sh");
	await filename.fill("install.sh");
	await expect(box).toHaveValue('```sh title="install.sh"\nnpm ci\n```');
});
