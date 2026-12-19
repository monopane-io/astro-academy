import AxeBuilder from "@axe-core/playwright";
import { type Browser, type Locator, type Page, expect, test } from "@playwright/test";
import type { Messages } from "../../src/lib/i18n";
import en from "../../src/messages/en";
import fr from "../../src/messages/fr";

/**
 * The user pages in other languages (#605), against a real Monopane API:
 *
 * - every user page in French, with `lang="fr"`, and no WCAG 2.2 AA finding
 *   in French that it does not have in English;
 * - choosing a language (`?lang=`), kept in a cookie; the browser's own
 *   languages; a language not offered never shown;
 * - a course written in Spanish says so (`lang="es"`) on an English page;
 * - a right-to-left language turns the pages around;
 * - a course in several languages (#610): the demo course in French but for
 *   its last lesson; a course read in French, each part marked with its
 *   language, a quiz graded and kept in the language it was shown in, and
 *   switching to English keeping what was done; a course in a language the
 *   academy has no words for.
 *
 * The academy must offer French and the right-to-left test language
 * `ar-XB` (English words under that tag, never shipped): the `starter` job
 * copies `src/messages/en.ts` to `src/messages/ar-XB.ts` and lists every
 * language in `academy.json` before it builds. Without them, and without
 * the API settings (MONOPANE_API_URL, MONOPANE_SETUP_API_KEY,
 * MONOPANE_PROJECT_ID), the tests skip themselves, unless
 * LANGUAGES_TEST=required.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.LANGUAGES_TEST === "required";
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];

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

/**
 * A published course of two lessons, a reading then a quiz of one question,
 * written in `language` when given; and a published path holding it.
 */
async function course(title: string, language?: string) {
	const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
	const slug = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${stamp}`;
	const made = await api("POST", "/courses", { title, slug, ...(language ? { language } : {}) });
	const lessons = `/courses/${made.id}/lessons`;
	const first = await api("POST", lessons, {
		title: `${title}: first`,
		position: 0,
		moduleId: null,
	});
	const reading = await api("POST", `${lessons}/${first.id}/activities`, {
		title: "Read this",
		type: "reading",
		config: { content: "The first thing to know." },
	});
	const second = await api("POST", lessons, {
		title: `${title}: second`,
		position: 1,
		moduleId: null,
	});
	const quiz = await api("POST", `${lessons}/${second.id}/activities`, {
		title: "Check",
		type: "quiz",
		config: {
			passingThreshold: 1,
			questions: [
				{
					id: "q1",
					type: "multiple_choice",
					text: "Two and two?",
					options: ["Four", "Five"],
					correctAnswer: "Four",
				},
			],
		},
	});
	for (const [lesson, activity] of [
		[first, reading],
		[second, quiz],
	] as const) {
		await api("PATCH", `${lessons}/${lesson.id}/activities/${activity.id}`, {
			status: "published",
		});
		await api("PATCH", `${lessons}/${lesson.id}`, { status: "published" });
	}
	await api("PATCH", `/courses/${made.id}`, { status: "published" });
	const path = await api("POST", "/paths", { title: `${title} path`, slug: `${slug}-path` });
	await api("PUT", `/paths/${path.id}/courses`, {
		courses: [{ courseId: made.id, required: true }],
	});
	await api("PATCH", `/paths/${path.id}`, { status: "published" });
	return {
		title,
		href: `/courses/${slug}`,
		first: `/courses/${slug}/${first.id}`,
		second: `/courses/${slug}/${second.id}`,
		path: `/paths/${slug}-path`,
		lessons: [`${title}: first`, `${title}: second`],
	};
}

/**
 * A published course written in English, of three lessons: a reading; a
 * quiz and a second quiz; a reading. French is published with the first two
 * lessons translated, all but the second quiz; Italian with the course's
 * title only.
 */
async function bilingual() {
	const stamp = `${Date.now()}-${Math.round(Math.random() * 1e6)}`;
	const slug = `bilingual-${stamp}`;
	const title = `Bilingual ${stamp}`;
	const made = await api("POST", "/courses", { title, slug, language: "en" });
	const course = `/courses/${made.id}`;
	const lesson = (name: string, position: number) =>
		api("POST", `${course}/lessons`, { title: name, position, moduleId: null });
	const quiz = (text: string, options: string[]) => ({
		passingThreshold: 1,
		questions: [{ id: "q1", type: "multiple_choice", text, options, correctAnswer: options[0] }],
	});
	const lessons = [
		await lesson("Getting ready", 0),
		await lesson("Checking", 1),
		await lesson("Wrapping up", 2),
	];
	const [first, second, third] = lessons as [
		(typeof lessons)[0],
		(typeof lessons)[0],
		(typeof lessons)[0],
	];
	const activity = (on: { id: string }, body: unknown) =>
		api("POST", `${course}/lessons/${on.id}/activities`, body);
	const reading = await activity(first, {
		title: "Read this",
		type: "reading",
		config: { content: "The first thing to know." },
	});
	const translatedQuiz = await activity(second, {
		title: "Check",
		type: "quiz",
		config: quiz("Two and two?", ["Four", "Five"]),
	});
	const englishQuiz = await activity(second, {
		title: "Check again",
		type: "quiz",
		config: quiz("Three and three?", ["Six", "Seven"]),
	});
	const last = await activity(third, {
		title: "Read this last",
		type: "reading",
		config: { content: "The last thing to know." },
	});
	for (const [on, item] of [
		[first, reading],
		[second, translatedQuiz],
		[second, englishQuiz],
		[third, last],
	] as const) {
		await api("PATCH", `${course}/lessons/${on.id}/activities/${item.id}`, { status: "published" });
	}
	for (const on of lessons)
		await api("PATCH", `${course}/lessons/${on.id}`, { status: "published" });
	await api("PUT", `${course}/lessons/${first.id}/translations/fr`, { title: "Se préparer" });
	await api("PUT", `${course}/lessons/${first.id}/activities/${reading.id}/translations/fr`, {
		title: "Lisez ceci",
		config: { content: "La première chose à savoir." },
	});
	await api("PUT", `${course}/lessons/${second.id}/translations/fr`, { title: "Vérifier" });
	await api(
		"PUT",
		`${course}/lessons/${second.id}/activities/${translatedQuiz.id}/translations/fr`,
		{
			title: "Vérification",
			config: {
				questions: [
					{
						id: "q1",
						text: "Deux et deux ?",
						options: ["Quatre", "Cinq"],
						correctAnswer: "Quatre",
					},
				],
			},
		},
	);
	const french = `Bilingue ${stamp}`;
	const italian = `Bilingue in italiano ${stamp}`;
	await api("PUT", `${course}/translations/fr`, { title: french, published: true });
	await api("PUT", `${course}/translations/it`, { title: italian, published: true });
	await api("PATCH", course, { status: "published" });
	return {
		id: made.id,
		title,
		french,
		italian,
		href: `/courses/${slug}`,
		first: `/courses/${slug}/${first.id}`,
		second: `/courses/${slug}/${second.id}`,
		third: `/courses/${slug}/${third.id}`,
		quizzes: { fr: translatedQuiz.id, en: englishQuiz.id },
	};
}

/** The language an element is read in: its own `lang`, else its nearest ancestor's. */
const langOf = (locator: Locator) =>
	locator.evaluate((element) => element.closest("[lang]")?.getAttribute("lang"));

/** Opens `path` once the academy lists a course made a moment ago (it keeps its list about a minute). */
async function open(page: Page, path: string) {
	await expect(async () => {
		const res = await page.goto(path);
		expect(res?.status()).toBe(200);
	}).toPass({ timeout: 90_000 });
}

/** A new person, signed in (demo mode) in a browser that asks for `locale`. */
async function signedIn(browser: Browser, locale: string, words: Messages): Promise<Page> {
	const context = await browser.newContext({ locale });
	const page = await context.newPage();
	await page.goto("/sign-in");
	await page.getByLabel(words["signIn.name"]).fill("Ada Lovelace");
	await page.getByLabel(words["signIn.email"]).fill(`languages-${Date.now()}@example.com`);
	await page.getByRole("button", { name: words["signIn.demoSubmit"], exact: true }).click();
	await expect(page.locator("[data-signed-in-as]")).toBeVisible();
	return page;
}

/** The WCAG 2.2 AA rules `page`'s current page breaks, by rule. */
async function axeRules(page: Page): Promise<string[]> {
	const { violations } = await new AxeBuilder({ page })
		.options({ resultTypes: ["violations"] })
		.withTags(WCAG_22_AA)
		.exclude("iframe")
		.analyze();
	return violations.map((violation) => violation.id).sort();
}

/**
 * `path` in French says so and is French, and breaks no rule of WCAG 2.2 AA
 * that it does not break in English: the language rules included.
 */
async function inFrench(page: Page, path: string, french: string) {
	await page.goto(`${path}${path.includes("?") ? "&" : "?"}lang=en`);
	await expect(page.locator("html")).toHaveAttribute("lang", "en");
	const english = await axeRules(page);
	await page.goto(`${path}${path.includes("?") ? "&" : "?"}lang=fr`);
	await expect(page).toHaveURL(new RegExp(`${path.replace(/[?]/g, "\\?")}$`));
	await expect(page.locator("html")).toHaveAttribute("lang", "fr");
	await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
	await expect(page.locator("body")).toContainText(french);
	const found = await axeRules(page);
	expect(found, `${path} in French`).toEqual(english);
	for (const rule of ["html-has-lang", "html-lang-valid", "valid-lang", "html-xml-lang-mismatch"]) {
		expect(found, `${path}: ${rule}`).not.toContain(rule);
	}
}

let offered = false;

test.describe("the user pages in other languages", () => {
	test.describe.configure({ mode: "serial" });

	test.beforeAll(async ({ request }) => {
		const home = await (await request.get("/")).text();
		offered = home.includes('hreflang="fr"') && home.includes('hreflang="ar-XB"');
		const configured = Boolean(API && KEY && PROJECT);
		if (REQUIRED) {
			expect(offered, "LANGUAGES_TEST=required: the academy offers French and ar-XB").toBe(true);
			expect(configured, "LANGUAGES_TEST=required: the API settings are set").toBe(true);
		}
		offered &&= configured;
	});

	test.beforeEach(() => {
		test.skip(
			!offered,
			"The academy offers no French and ar-XB here, or the API settings are missing",
		);
	});

	test("a language chosen is kept in a cookie, and one not offered is never shown", async ({
		page,
		request,
	}) => {
		const chosen = await request.get("/?q=reading&lang=de", { maxRedirects: 0 });
		expect(chosen.status()).toBe(303);
		expect(chosen.headers().location).toBe("/?q=reading");
		expect(chosen.headers()["set-cookie"]).toMatch(/^lang=de;/);
		expect(chosen.headers()["set-cookie"]).toMatch(/HttpOnly/i);
		const notOffered = await request.get("/?lang=ja", { maxRedirects: 0 });
		expect(notOffered.status()).toBe(303);
		expect(notOffered.headers().location).toBe("/");
		expect(notOffered.headers()["set-cookie"]).toBeUndefined();

		// Chosen from the list at the foot of a page, in its own language.
		await page.goto("/");
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		const list = page.locator("[data-languages]");
		await expect(list.getByRole("link", { name: "Deutsch" })).toHaveAttribute("hreflang", "de");
		await list.getByRole("link", { name: "Deutsch" }).click();
		await expect(page).toHaveURL(/\/$/);
		await expect(page.locator("html")).toHaveAttribute("lang", "de");
		await expect(
			page.getByRole("contentinfo").getByRole("link", { name: "Deutsch" }),
		).toHaveAttribute("aria-current", "true");
		await page.goto("/");
		await expect(page.locator("html")).toHaveAttribute("lang", "de");

		// A cookie naming a language the academy does not offer changes nothing.
		await page.context().addCookies([{ name: "lang", value: "ja", url: page.url() }]);
		await page.goto("/");
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		// A page that may be kept varies on the browser's languages.
		expect((await request.get("/")).headers().vary).toContain("Accept-Language");
	});

	test("the browser's own languages choose, the academy's when it offers none of them", async ({
		browser,
	}) => {
		for (const [locale, lang] of [
			["fr-CA", "fr"],
			["pt-PT", "pt-BR"],
			["ja-JP", "en"],
		] as const) {
			const context = await browser.newContext({ locale });
			const page = await context.newPage();
			await page.goto("/");
			await expect(page.locator("html"), locale).toHaveAttribute("lang", lang);
			await context.close();
		}
	});

	test("every user page is in French", async ({ browser }) => {
		test.setTimeout(300_000);
		const made = await course(`Languages ${Date.now()}`);
		// Signing in is for a visitor: someone signed in is sent on from it.
		const visitor = await (await browser.newContext({ locale: "fr-FR" })).newPage();
		await inFrench(visitor, "/sign-in", fr["signIn.title"]);
		await visitor.context().close();
		const page = await signedIn(browser, "fr-FR", fr);
		await expect(page.locator("html")).toHaveAttribute("lang", "fr");
		await inFrench(page, "/", fr["nav.myLearning"]);

		// The course: enrol, read, pass the quiz.
		await open(page, made.href);
		await inFrench(page, made.href, fr["courseAction.enrol"]);
		await page.getByRole("button", { name: fr["courseAction.enrol"] }).click();
		await expect(page).toHaveURL(/\?enrolled=1$/);
		await page.goto(made.first);
		await page.getByRole("button", { name: fr["activity.markRead"] }).click();
		await expect(page.locator("[data-activity=reading] [data-state]")).toHaveText(
			fr["activity.done"],
		);
		await inFrench(page, made.second, fr["lessonPage.quizSubmit"]);
		const day = () => new Date().toLocaleDateString("fr", { dateStyle: "long", timeZone: "UTC" });
		const passedOn = day();
		await page.getByLabel("Four").check();
		await page.getByRole("button", { name: fr["lessonPage.quizSubmit"] }).click();
		// "Vous avez obtenu 100 %": the score written the French way.
		await expect(page.locator("[data-activity=quiz]")).toContainText(
			fr["quizResult.passed"].split("{score}")[0] as string,
		);
		await expect(page.locator("[data-activity=quiz]")).toContainText(
			fr["quizResult.passed"].replace(
				"{score}",
				new Intl.NumberFormat("fr", { style: "percent" }).format(1),
			),
		);

		// What comes of it: the certificate, its credential, the path, My learning.
		await inFrench(page, `${made.href}/complete`, fr["nav.myLearning"]);
		const code = (await page.locator("[data-credential-code]").first().textContent())?.trim() ?? "";
		expect(code).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/);
		await inFrench(page, `/credentials/${code}`, fr["credential.valid"]);
		await open(page, made.path);
		await inFrench(page, made.path, fr["nav.myLearning"]);
		// My learning lists the courses the academy has published, which it keeps about a minute.
		await expect(async () => {
			await page.goto("/my-learning");
			await expect(page.locator("main")).toContainText(made.title, { timeout: 5_000 });
		}).toPass({ timeout: 90_000 });
		await inFrench(page, "/my-learning", fr["myLearning.title"]);
		// Dates are written in French: "9 décembre 2026", the day the quiz was passed.
		await expect(page.locator("main")).toContainText(new RegExp(`${passedOn}|${day()}`));
		await page.context().close();
	});

	test("a course written in Spanish says so on an English page", async ({ browser }) => {
		test.setTimeout(240_000);
		const made = await course(`Curso ${Date.now()}`, "es");
		const page = await signedIn(browser, "en-US", en);
		await expect(async () => {
			await page.goto("/");
			const tile = page.locator("[data-course-tile]", { hasText: made.title });
			await expect(tile.locator('[lang="es"]', { hasText: made.title }).first()).toBeVisible();
		}).toPass({ timeout: 90_000 });
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await open(page, made.href);
		await expect(page.locator('main [lang="es"]', { hasText: made.title }).first()).toBeVisible();
		// Named in the page's language.
		await expect(page.locator("main")).toContainText("Spanish");
		await page.getByRole("button", { name: en["courseAction.enrol"] }).click();
		await expect(page).toHaveURL(/\?enrolled=1$/);
		await page.goto(made.first);
		expect(await langOf(page.getByRole("heading", { level: 1, name: made.lessons[0] }))).toBe("es");
		expect(await langOf(page.getByText("The first thing to know."))).toBe("es");
		// The page's own words stay the page's.
		expect(await langOf(page.getByRole("button", { name: en["activity.markRead"] }))).toBe("en");
		await page.context().close();
	});

	test("the demo course in French, but for its last lesson", async ({ browser }) => {
		test.setTimeout(120_000);
		const page = await signedIn(browser, "fr-FR", fr);
		await page.goto("/courses/academy-tour");
		await expect(
			page.getByRole("heading", { level: 1, name: "Visite de cette académie" }),
		).toHaveAttribute("lang", "fr");
		await page.getByRole("button", { name: fr["courseAction.enrol"] }).click();
		await page.getByRole("link", { name: "Bienvenue" }).first().click();
		await expect(page.getByRole("heading", { level: 1, name: "Bienvenue" })).toBeVisible();
		expect(await langOf(page.getByText("Ce site est une académie."))).toBe("fr");
		await expect(page.locator("[data-lesson-not-translated]")).toHaveCount(0);
		// Not translated yet: in English, marked so, and said once.
		await page.goto("/courses/academy-tour");
		// The outline marks it too, and only it.
		await expect(page.locator("[data-lesson-not-translated]")).toHaveText(
			fr["lessonView.notYetIn"].replace("{language}", "français"),
		);
		await page.getByRole("link", { name: "Your credential" }).first().click();
		const heading = page.getByRole("heading", { level: 1, name: "Your credential" });
		expect(await langOf(heading)).toBe("en");
		await expect(page.locator("html")).toHaveAttribute("lang", "fr");
		await expect(page.locator("[data-lesson-not-translated]")).toHaveText(
			fr["lessonView.notYetIn"].replace("{language}", "français"),
		);
		await page.context().close();
	});

	test("a course read in French, and in English once switched, keeps what was done", async ({
		browser,
	}) => {
		test.setTimeout(300_000);
		const made = await bilingual();
		const page = await signedIn(browser, "fr-FR", fr);
		await open(page, made.href);
		await expect(page.getByRole("heading", { level: 1, name: made.french })).toHaveAttribute(
			"lang",
			"fr",
		);
		// Its languages, named in the page's language, the one shown marked.
		const languages = page.getByRole("navigation", { name: fr["course.languages"] });
		await expect(languages.getByRole("link", { name: "français" })).toHaveAttribute(
			"aria-current",
			"true",
		);
		await expect(languages.getByRole("link", { name: "anglais" })).toHaveAttribute(
			"hreflang",
			"en",
		);
		await expect(languages.getByRole("link", { name: "italien" })).toBeVisible();
		await inFrench(page, made.href, made.french);
		await page.getByRole("button", { name: fr["courseAction.enrol"] }).click();
		await expect(page).toHaveURL(/\?enrolled=1$/);
		await page.goto(made.href);

		// A lesson translated: French, and nothing to say.
		await inFrench(page, made.first, "La première chose à savoir.");
		expect(await langOf(page.getByRole("heading", { level: 1, name: "Se préparer" }))).toBe("fr");
		expect(await langOf(page.getByText("La première chose à savoir."))).toBe("fr");
		await expect(page.locator("[data-lesson-not-translated]")).toHaveCount(0);
		await page.getByRole("button", { name: fr["activity.markRead"] }).click();
		await expect(page.locator("[data-activity=reading] [data-state]")).toHaveText(
			fr["activity.done"],
		);

		// A lesson partly translated: each quiz in its own language, and the line that says so.
		await inFrench(page, made.second, "Deux et deux ?");
		await expect(page.locator("[data-lesson-not-translated]")).toHaveText(
			fr["lessonView.notYetIn"].replace("{language}", "français"),
		);
		expect(await langOf(page.getByText("Deux et deux ?"))).toBe("fr");
		expect(await langOf(page.getByText("Three and three?"))).toBe("en");
		const passed = fr["quizResult.passed"].split("{score}")[0] as string;
		const frenchQuiz = page.locator("[data-activity=quiz]", { hasText: "Deux et deux ?" });
		await frenchQuiz.getByLabel("Quatre").check();
		await frenchQuiz.getByRole("button", { name: fr["lessonPage.quizSubmit"] }).click();
		await expect(frenchQuiz).toContainText(passed);
		const englishQuiz = page.locator("[data-activity=quiz]", { hasText: "Three and three?" });
		await englishQuiz.getByLabel("Six").check();
		await englishQuiz.getByRole("button", { name: fr["lessonPage.quizSubmit"] }).click();
		await expect(englishQuiz).toContainText(passed);
		// Each kept in the language it was shown in.
		const enrollments = (await api("GET", `/enrollments?courseId=${made.id}`)) as unknown as {
			data: { id: string }[];
		};
		const submissions = (await api(
			"GET",
			`/enrollments/${enrollments.data[0]?.id}/submissions`,
		)) as unknown as { data: { activityId: string; language: string | null }[] };
		expect(
			Object.fromEntries(submissions.data.map((sent) => [sent.activityId, sent.language])),
		).toEqual({ [made.quizzes.fr]: "fr", [made.quizzes.en]: "en" });

		// A lesson not translated yet: English, marked so, said once.
		await inFrench(page, made.third, "The last thing to know.");
		expect(await langOf(page.getByText("The last thing to know."))).toBe("en");
		await expect(page.locator("[data-lesson-not-translated]")).toBeVisible();

		// Switched to English on the course page: the two lessons done are still done.
		await page.goto(made.href);
		await page
			.getByRole("navigation", { name: fr["course.languages"] })
			.getByRole("link", { name: "anglais" })
			.click();
		await expect(page.getByRole("heading", { level: 1, name: made.title })).toBeVisible();
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(page.locator("[data-lesson-state=done]")).toHaveCount(2);
		// The rest in English completes the course.
		await page.goto(made.third);
		await expect(page.locator("[data-lesson-not-translated]")).toHaveCount(0);
		await page.getByRole("button", { name: en["activity.markRead"] }).click();
		await expect(page.locator("[data-course-complete]")).toBeVisible();
		await page.context().close();
	});

	test("a course in a language the academy has no words for", async ({ browser, request }) => {
		test.setTimeout(240_000);
		const made = await bilingual();
		const page = await signedIn(browser, "en-US", en);
		// Listed with the academy's own languages once the academy lists the course.
		await expect(async () => {
			await page.goto("/");
			await expect(
				page.getByRole("contentinfo").getByRole("link", { name: "Italiano" }),
			).toHaveAttribute("hreflang", "it", { timeout: 5_000 });
		}).toPass({ timeout: 90_000 });
		const chosen = await request.get(`${made.href}?lang=it`, { maxRedirects: 0 });
		expect(chosen.status()).toBe(303);
		expect(chosen.headers()["set-cookie"]).toMatch(/^lang=it;/);
		await page.goto(`${made.href}?lang=it`);
		await expect(page).toHaveURL(new RegExp(`${made.href}$`));
		// The site's words stay in a language the academy has, the course is in Italian.
		await expect(page.locator("html")).toHaveAttribute("lang", "en");
		await expect(page.getByRole("heading", { level: 1, name: made.italian })).toHaveAttribute(
			"lang",
			"it",
		);
		await expect(page.getByRole("button", { name: en["courseAction.enrol"] })).toBeVisible();
		await expect(
			page.getByRole("contentinfo").getByRole("link", { name: "Italiano" }),
		).toHaveAttribute("aria-current", "true");
		// Its lessons are not in Italian: each in English, marked so.
		expect(await langOf(page.locator("main").getByText("Getting ready"))).toBe("en");
		await page.context().close();
	});

	test("a language written right to left turns the pages around", async ({ browser }) => {
		test.setTimeout(240_000);
		const made = await course(`Mirrored ${Date.now()}`);
		const page = await signedIn(browser, "en-US", en);
		await open(page, made.href);
		await page.getByRole("button", { name: en["courseAction.enrol"] }).click();
		await expect(page).toHaveURL(/\?enrolled=1$/);
		await page.goto(made.href);
		const width = page.viewportSize()?.width ?? 1280;
		const box = async (selector: Locator) => {
			const found = await selector.boundingBox();
			if (!found) throw new Error("Not on the page");
			return found;
		};
		const middle = (b: { x: number; width: number }) => b.x + b.width / 2;

		for (const lang of ["en", "ar-XB"] as const) {
			const rtl = lang === "ar-XB";
			// Left of the middle reading left to right, right of it reading right to left.
			const atStart = (b: { x: number; width: number }) =>
				expect(middle(b) > width / 2, `${lang}: at the start`).toBe(rtl);
			await page.goto(`${made.second}?lang=${lang}`);
			await expect(page.locator("html")).toHaveAttribute("dir", rtl ? "rtl" : "ltr");
			// The header: the academy's name where a line starts.
			atStart(await box(page.getByRole("banner").locator('a[href="/"]').first()));
			// The course's contents beside the lesson, on the side a line starts.
			const contents = await box(page.locator("[data-course-contents]"));
			const column = await box(page.locator("[data-lesson-column]"));
			expect(contents.x < column.x, `${lang}: contents before the lesson`).toBe(!rtl);
			// Back to the lesson before where a line starts, on where it ends.
			const previous = await box(page.locator("[data-lesson-previous]"));
			const next = await box(page.locator("[data-lesson-next]"));
			expect(previous.x < next.x, `${lang}: back before on`).toBe(!rtl);
		}
		await page.context().close();
	});
});
