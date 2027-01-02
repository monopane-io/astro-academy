import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Browser, type Page, expect, test } from "@playwright/test";
import { unplainWords } from "../../src/lib/admin/plain-words";
import { signOffLink, watched } from "../support/observation";
import { scormPackage } from "../support/scorm-package.mjs";

/**
 * The whole admin area, checked as one for the people who run the academy
 * and do not write code (#467):
 *
 * - every admin page passes axe-core's WCAG 2.2 AA rules, light and dark,
 *   on a desktop and on a phone, signed in as an owner and as a viewer;
 * - no page shows an ID (`crs_...`, `usr_...`) or a word of the API or of
 *   code ("scope", "endpoint", "JSON", "Markdown") in its visible text.
 *
 * It walks the area as a person would, from the Overview along every link,
 * and checks one page of each kind (each file under src/pages/admin). It
 * fails if a kind of page was never reached, so a new page is checked
 * without anyone listing it here. What axe cannot see (the order of the
 * keyboard, focus, the visual editor) is checked by hand: DESIGN.md,
 * "Accessibility".
 *
 * It needs MONOPANE_ADMIN_* and MONOPANE_VIEWER_* (EMAIL and PASSWORD), or
 * it is skipped, and MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY, to add
 * what some pages need to show (a person with an assignment, an LTI
 * platform, a dispatch, a company's single sign-on, an access code). They
 * are left in place: the project is a throwaway one, and a walk running
 * beside another (`--workers=2`) may be on their pages.
 * TEMPLATE_SITE_URL adds the Settings pages of the academy run as a template.
 *
 * Local admins (people of the academy given a role in its admin area, who
 * sign in with their work email and no Monopane account) walk it too, an
 * Admin and a Viewer, on a desktop in both schemes and without the keyboard
 * pass: the pages are the same as the owner's, so what differs is what they
 * are shown. They sign in
 * through their company's sign-in, played by SSO_PROVIDER_URL (an OpenID
 * provider for tests, as company-sso.spec.ts describes), so no mailbox is
 * read; without it that part is skipped (SSO_TEST=required fails instead).
 */

const OWNER = [process.env.MONOPANE_ADMIN_EMAIL ?? "", process.env.MONOPANE_ADMIN_PASSWORD ?? ""];
const VIEWER = [
	process.env.MONOPANE_VIEWER_EMAIL ?? "",
	process.env.MONOPANE_VIEWER_PASSWORD ?? "",
];
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/+$/, "");
const TEMPLATE_SITE = process.env.TEMPLATE_SITE_URL ?? "";
const PROVIDER = process.env.SSO_PROVIDER_URL ?? "";
const SSO_REQUIRED = process.env.SSO_TEST === "required";

/** axe-core's rules for WCAG 2.0, 2.1 and 2.2, levels A and AA. */
const WCAG_22_AA = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"];
const LOOKS = [
	{ name: "desktop", width: 1280, height: 800 },
	{ name: "phone", width: 390, height: 844 },
] as const;
const SCHEMES = ["light", "dark"] as const;

const AGENT = "admin/agent.astro";
const AGENT_REQUIRED = process.env.AGENT_TEST === "required";

const wildcards = (pattern: RegExp) => pattern.source.split("[^/]+").length;

/** The kinds of admin page: each file under src/pages/admin that shows a page, as a pattern of its addresses. */
function adminPageKinds(): { file: string; pattern: RegExp }[] {
	const root = join(process.cwd(), "src/pages");
	const files: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) walk(path);
			else if (entry.name.endsWith(".astro")) files.push(relative(root, path));
		}
	};
	walk(join(root, "admin"));
	return (
		files
			// Signing in comes back here: admin.spec.ts checks it.
			.filter((file) => file !== "admin/callback.astro")
			// Where Monopane has the agent open, and a model to ask (AGENT_TEST=required).
			.filter((file) => file !== AGENT || AGENT_REQUIRED)
			// Only a recipient of one company is shown My company: their own test checks it.
			.filter((file) => !file.startsWith("admin/company/"))
			.map((file) => {
				const route = `/${file.replace(/\.astro$/, "").replace(/\/index$/, "")}`;
				const source = route
					.split("/")
					.map((part) => (part.startsWith("[") ? "[^/]+" : part.replace(/[.]/g, "\\.")))
					.join("/");
				return { file, pattern: new RegExp(`^${source}$`) };
			})
			// The most specific first: /admin/courses/new before /admin/courses/[courseId].
			.sort((a, b) => wildcards(a.pattern) - wildcards(b.pattern))
	);
}

// A walk is a thousand actions or more: its trace (kept when it fails) has
// the screencast and every action, without a copy of the page at each (#631).
test.use({ trace: { mode: "retain-on-failure", snapshots: false } });

const KINDS = adminPageKinds();
const kindOf = (path: string) =>
	KINDS.find((kind) => kind.pattern.test(path.split("?")[0] as string))?.file;

async function signIn(browser: Browser, [email, password]: string[], base?: string): Promise<Page> {
	const context = await browser.newContext(base ? { baseURL: base } : {});
	const page = await context.newPage();
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(email as string);
	await page.getByLabel("Password").fill(password as string);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	return page;
}

type Finding = { page: string; look: string; problem: string };

/** What a person reads on the page as it is now (menus and dialogs closed): no ID, no word of the API. */
async function plainWords(page: Page, path: string, look: string): Promise<Finding[]> {
	const text = await page.locator("body").innerText();
	return unplainWords(text).map(({ kind, line }) => ({
		page: path,
		look,
		problem: `shows ${kind}: "${line}"`,
	}));
}

/**
 * What axe cannot see, from the keyboard: Tab from the top of the page
 * through every stop, and at each the focus is shown (something about the
 * control, or the row or label around it, looks different from before it
 * had focus: WCAG 2.4.7) and is not hidden behind anything (2.4.11); no
 * element takes a place of its own in the order (tabindex above 0, 2.4.3).
 */
async function keyboard(page: Page, path: string, look: string): Promise<Finding[]> {
	const findings: Finding[] = [];
	const ahead = await page
		.locator("[tabindex]")
		.evaluateAll((all) =>
			all
				.filter((el) => Number(el.getAttribute("tabindex")) > 0)
				.map((el) => el.outerHTML.slice(0, 80)),
		);
	for (const html of ahead)
		findings.push({ page: path, look, problem: `tabindex above 0: ${html}` });
	// How every control and what is around it look before anything has focus.
	await page.evaluate(() => {
		// Tab from the top of the page, wherever focus was (a field that takes focus on load).
		const start = document.createElement("div");
		start.tabIndex = -1;
		start.id = "keyboard-start";
		// Out of the flow: in the admin area's grid a div here would take the
		// first cell and push the page's own column under the menu.
		start.style.position = "absolute";
		document.body.prepend(start);
		window.scrollTo(0, 0);
		start.focus();
		start.blur();
		const looks = new Map<Element, string>();
		const style = (el: Element | null | undefined) => {
			if (!el) return "";
			const s = getComputedStyle(el);
			return [
				s.outlineStyle,
				s.outlineWidth,
				s.outlineColor,
				s.boxShadow,
				s.borderColor,
				s.backgroundColor,
				s.color,
				s.textDecorationLine,
			].join("|");
		};
		const around = (el: Element) =>
			[
				el,
				el.parentElement,
				el.parentElement?.parentElement,
				el.parentElement?.parentElement?.parentElement,
				el.nextElementSibling,
				el.closest("label, tr, li"),
			]
				.map(style)
				.join("/");
		for (const el of document.querySelectorAll(
			"a[href], button, input, select, textarea, summary, [tabindex], [contenteditable]",
		)) {
			looks.set(el, around(el));
		}
		Object.assign(window, { __unfocused: looks, __around: around });
	});
	const visited = new Set<string>();
	for (let stop = 0; stop < 80; stop++) {
		await page.keyboard.press("Tab");
		const at = await page.evaluate(() => {
			const el = document.activeElement as HTMLElement | null;
			// The end of the page, or a frame: what Tab reaches next is in someone else's page.
			if (!el || el === document.body || el.tagName === "IFRAME") return null;
			const { __unfocused: looks, __around: around } = window as unknown as {
				__unfocused: Map<Element, string>;
				__around: (el: Element) => string;
			};
			// A control drawn by something else (a checkbox under its label) is found by that.
			const shown =
				el.getBoundingClientRect().width * el.getBoundingClientRect().height > 4
					? el
					: (el.closest("label") ?? el.parentElement ?? el);
			const box = shown.getBoundingClientRect();
			const points = [
				[box.left + box.width / 2, box.top + box.height / 2],
				[box.left + 2, box.top + 2],
				[box.right - 2, box.bottom - 2],
			] as const;
			const hits = points.map(([x, y]) => document.elementFromPoint(x, y));
			const covered = hits.every(
				(hit) => !hit || !(shown.contains(hit) || hit.contains(shown) || el.contains(hit)),
			);
			// What is drawn there instead, for the finding: nothing is off the screen.
			const over = hits[0]
				? `${hits[0].tagName.toLowerCase()}${[...hits[0].classList]
						.slice(0, 4)
						.map((name) => `.${name}`)
						.join("")}`
				: "nothing";
			const where = `${Math.round(points[0][0])},${Math.round(points[0][1])} of ${innerWidth}x${innerHeight}`;
			const name = `${el.tagName.toLowerCase()} "${(el.getAttribute("aria-label") ?? el.textContent ?? el.getAttribute("name") ?? "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
			return {
				key: `${el.tagName}#${[...document.querySelectorAll("*")].indexOf(el)}`,
				name,
				covered,
				under: `${over} at ${where}`,
				unmarked: looks.has(el) && looks.get(el) === around(el),
			};
		});
		if (!at || visited.has(at.key)) break;
		visited.add(at.key);
		if (at.covered) {
			findings.push({ page: path, look, problem: `focus hidden: ${at.name} (under ${at.under})` });
		}
		if (at.unmarked) findings.push({ page: path, look, problem: `focus not shown: ${at.name}` });
	}
	await page.evaluate(() => document.getElementById("keyboard-start")?.remove());
	return findings;
}

/**
 * Windows contrast themes (forced colours) remove a box-shadow, so the ring
 * alone shows nothing: the first Tab stop's outline must be drawn (WCAG 2.4.7).
 * Every control shares the one focus style.
 */
async function forcedColours(page: Page, path: string, look: string): Promise<Finding[]> {
	await page.emulateMedia({ forcedColors: "active" });
	await page.evaluate(() => {
		// Tab from the top of the page, as keyboard() does.
		const start = document.createElement("div");
		start.tabIndex = -1;
		start.id = "forced-start";
		start.style.position = "absolute";
		document.body.prepend(start);
		window.scrollTo(0, 0);
		start.focus();
	});
	await page.keyboard.press("Tab");
	const outline = await page.evaluate(() => {
		const el = document.activeElement;
		if (!el || el === document.body) return null;
		const s = getComputedStyle(el);
		return { style: s.outlineStyle, width: Number.parseFloat(s.outlineWidth) };
	});
	await page.evaluate(() => document.getElementById("forced-start")?.remove());
	await page.emulateMedia({ forcedColors: "none" });
	return outline && (outline.style === "none" || outline.width === 0)
		? [{ page: path, look, problem: "focus not drawn in forced colours" }]
		: [];
}

/**
 * WCAG 1.4.11: the edge of a field, box or switch against what is behind it
 * (a card or the page) must be 3:1, which `--color-border` is not by design.
 */
async function controlEdges(page: Page, path: string, look: string): Promise<Finding[]> {
	const bad = await page.evaluate(() => {
		const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
		if (!canvas) return [];
		const rgb = (css: string) => {
			canvas.clearRect(0, 0, 1, 1);
			canvas.fillStyle = "#000";
			canvas.fillStyle = css;
			canvas.fillRect(0, 0, 1, 1);
			return Array.from(canvas.getImageData(0, 0, 1, 1).data) as number[];
		};
		const lum = ([r, g, b]: number[]) => {
			const f = (v: number) => {
				const x = v / 255;
				return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
			};
			return 0.2126 * f(r as number) + 0.7152 * f(g as number) + 0.0722 * f(b as number);
		};
		const behind = (el: Element) => {
			for (let n: Element | null = el.parentElement; n; n = n.parentElement) {
				const c = rgb(getComputedStyle(n).backgroundColor);
				if (c[3] === 255) return c;
			}
			return [255, 255, 255, 255];
		};
		const found: string[] = [];
		const controls = document.querySelectorAll(
			"input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=file]), select, textarea",
		);
		for (const el of controls) {
			const input = el as HTMLInputElement;
			const box = input.getBoundingClientRect();
			let edge = el as Element;
			let colour = getComputedStyle(el).borderTopColor;
			// A switch is a hidden checkbox; its track is the span after it.
			if (input.getAttribute("role") === "switch") {
				if (!el.nextElementSibling) continue;
				edge = el.nextElementSibling;
				colour = getComputedStyle(edge).backgroundColor;
			} else if (box.width === 0 || getComputedStyle(el).borderTopWidth === "0px") continue;
			if (getComputedStyle(el).visibility === "hidden") continue;
			const a = lum(rgb(colour));
			const b = lum(behind(edge));
			const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
			if (ratio < 3)
				found.push(`${el.tagName.toLowerCase()}[name=${input.name}] ${ratio.toFixed(2)}:1`);
		}
		return found;
	});
	return bad.map((problem) => ({
		page: path,
		look,
		problem: `control edge below 3:1: ${problem}`,
	}));
}

/** Colours as they settle: a transition caught halfway reads as low contrast. */
const stillColours = (page: Page) =>
	page.addStyleTag({
		content: "*, *::before, *::after { transition: none !important; animation: none !important; }",
	});

/** One page in every look: axe's findings, and any ID or API word it shows. */
async function check(
	page: Page,
	path: string,
	looks: readonly (typeof LOOKS)[number][] = LOOKS,
	/** The keyboard pass: the same whoever is signed in, so the owner's walk has it. */
	keys = true,
	/** A page of the learners' site (#994): no ID check (those words are the admin area's), the status it answers with when not a success, and whether it is open already: the answer to a form, which its address does not show. */
	learner?: { status?: number; open?: boolean },
): Promise<Finding[]> {
	const findings: Finding[] = [];
	const response = learner?.open ? null : await page.goto(path);
	if (learner?.status) expect(response?.status(), `${path} answered`).toBe(learner.status);
	else if (response) expect(response.status(), `${path} answered`).toBeLessThan(400);
	await expect(page.locator(learner ? "h1" : "main h1").first()).toBeVisible();
	await stillColours(page);
	for (const look of looks) {
		await page.setViewportSize({ width: look.width, height: look.height });
		findings.push(...(await plainWords(page, path, look.name)));
		await page.emulateMedia({ colorScheme: "light" });
		if (keys) findings.push(...(await keyboard(page, path, look.name)));
		if (keys) findings.push(...(await forcedColours(page, path, look.name)));
		for (const scheme of SCHEMES) {
			await page.emulateMedia({ colorScheme: scheme });
			findings.push(...(await controlEdges(page, path, `${look.name} ${scheme}`)));
			// A frame holds someone else's page (a video service's player, a course's
			// package): what is in it is theirs, not the admin area's. Only what
			// fails comes back: what passes is most of axe's answer, and slow to
			// send. (`options` replaces what `withTags` sets, so it comes first.)
			const results = await new AxeBuilder({ page })
				.options({ resultTypes: ["violations"] })
				.withTags(WCAG_22_AA)
				.exclude("iframe")
				.analyze();
			for (const violation of results.violations) {
				for (const node of violation.nodes) {
					findings.push({
						page: path,
						look: `${look.name} ${scheme}`,
						problem: `${violation.id}: ${node.target.join(" ")}: ${node.failureSummary?.replace(/\s+/g, " ")}`,
					});
				}
			}
		}
	}
	await page.emulateMedia({ colorScheme: "light" });
	return findings;
}

/** Every admin address in a page's HTML. */
const linksIn = (html: string) =>
	[...html.matchAll(/href="(\/admin[^"#]*)/g)].map((m) => (m[1] as string).replace(/&amp;/g, "&"));

/**
 * The address of each kind of page the owner's walk checked: the walks after
 * it in the same worker (the viewer's) start there too, so they reach every
 * kind without reading pages for their links (a viewer is shown no link to a
 * form, so their walk alone never reaches some kinds, and read hundreds of
 * pages looking). Empty where the owner's walk has not run in this worker:
 * a walk then finds its way by links alone.
 */
const ADDRESSES = new Map<string, string>();

/**
 * From the Overview along every link, the first page of each kind checked.
 * Every admin page asks Monopane several things, and Monopane allows a
 * token so many requests a minute, so the walk goes to a kind of page not
 * seen yet first, reads at most 25 pages of a kind for their links (the
 * first course may have no modules; another has), and stops once it has
 * seen every kind. It starts at the pages the owner's walk checked too
 * (`ADDRESSES`), when there are some.
 */
async function walk(
	signedIn: Page,
	start: string[],
	looks: readonly (typeof LOOKS)[number][] = LOOKS,
	keys = true,
) {
	let page = signedIn;
	const began = Date.now();
	let reads = 0;
	const seen = new Map<string, string>(); // kind -> the address checked
	const read = new Map<string, number>();
	const visited = new Set<string>();
	const queue = [...start, ...ADDRESSES.values()];
	const findings: Finding[] = [];
	const site = page.url();
	while (queue.length > 0 && seen.size < KINDS.length) {
		const path = queue.shift() as string;
		const kind = kindOf(path);
		if (!kind || visited.has(path) || (read.get(kind) ?? 0) >= 25) continue;
		visited.add(path);
		read.set(kind, (read.get(kind) ?? 0) + 1);
		const visit = async () => {
			// Without the keyboard pass a walk reads pages fast enough to pass the
			// token's 1000 requests a minute, which the site shows as busy: pace it.
			if (!keys) await page.waitForTimeout(400);
			if (seen.has(kind)) {
				reads += 1;
				const response = await page.request.get(new URL(path, site).href);
				expect(response.status(), `${path} answered`).toBeLessThan(400);
				return response.text();
			}
			findings.push(...(await check(page, path, looks, keys)));
			seen.set(kind, path);
			return page.content();
		};
		let html: string;
		try {
			html = await visit();
		} catch (error) {
			// When the machine runs short of memory the system ends Chromium's page
			// first ("Page crashed", "Target crashed"), and under that load a
			// navigation can be dropped before the site answers (net::ERR_ABORTED,
			// #631): the same page once more, in a fresh page of the same sign-in.
			if (!/Page crashed|Target crashed|net::ERR_ABORTED/.test(String(error))) throw error;
			await page.close().catch(() => {});
			page = await page.context().newPage();
			html = await visit();
		}
		for (const link of linksIn(html)) {
			const to = kindOf(link);
			if (to && !seen.has(to)) queue.unshift(link);
			else queue.push(link);
		}
	}
	// In the log, so a walk that grows slow shows where its time goes.
	console.log(
		`${seen.size} of ${KINDS.length} kinds of page checked, ${reads} more read for their links, in ${Math.round((Date.now() - began) / 1000)} s`,
	);
	return { seen, findings };
}

/** Connects HubSpot from the CRM page: the stand-in's consent page approves at a click. */
async function connectHubSpot(page: Page) {
	await page.goto("/admin/crm");
	await page.getByRole("button", { name: "Connect HubSpot" }).click();
	await page.getByRole("link", { name: "Connect app" }).click();
	await expect(page).toHaveURL(/\/admin\/crm\?crm=connected$/);
}

const report = (findings: Finding[]) =>
	findings.map((f) => `${f.page} (${f.look}): ${f.problem}`).join("\n");

/** The project's own key, for what this test adds to look at. */
async function api<T>(request: APIRequestContext, method: string, path: string, body?: unknown) {
	const response = await request.fetch(`${API_URL}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}` },
		data: body,
	});
	expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true);
	return (response.status() === 204 ? undefined : await response.json()) as T;
}

// For every walk below: a person with a course assigned to them, an LTI
// platform, a dispatch, a company's single sign-on (with its directory sync
// on) and an access code, whose pages only show when there is one. The
// project may have only what `npm run seed` made.
// New for each run of the set-up below: a worker that runs it twice (a walk and then the learners' pages) makes the same things again.
let STAMP = "";
// A quiz, where the walk starts too: its questions are a kind of page only
// a quiz links to, and a project with many lessons hides them deep down.
let quiz = "";
/** A taught session's page in the admin area, which links to its sections'. */
let taughtEditor = "";
// A quiz's results and a SCORM package's, checked by address as well: the
// walk checks one page of a kind, and the two show different things. So are
// the tour quiz's lesson and the form of each of its questions, one of each
// kind (and one with a picture), and a new question's.
const RESULTS: string[] = [];
let tourQuiz: { courseId: string; path: string; id: string } | null = null;
// The reports narrowed to a client company and to a manager's team (#602),
// and the company's people with its sign-in and reports (#1060): the same
// kinds of page as the reports and People, so checked by address after the walks.
let narrowedReports: string[] = [];
/**
 * A published certification and someone on their way (#1428): they earned it
 * by proof and can renew it, which asks for more proof and for credits; what
 * they sent themselves waits for a reviewer. With `approval`, they wait for a
 * lead's approval instead.
 */
async function certificationOf(request: APIRequestContext, userId: string, approval = false) {
	const all = (...of: unknown[]) => ({ type: "group", need: "all", of });
	const exam = { type: "proof", name: "Vendor exam" };
	const credits = { type: "credits", total: 10, categories: [{ name: "Events", min: 2 }] };
	const { id } = await api<{ id: string }>(request, "POST", "/certifications", {
		name: approval ? "Team lead" : "Platform administrator",
		description: "For the people who run the platform.",
		draft: {
			earn: approval ? all(exam, { type: "approval", reviewer: "Lead" }) : all(exam),
			term: { type: "months", months: 12 },
			renewal: { opensMonthsBefore: 11, requirements: all(exam, credits) },
			graceDays: 14,
		},
	});
	await api(request, "POST", `/certifications/${id}/publish`, { moves: "new" });
	const happenedAt = new Date(Date.now() - 60 * 86_400_000).toISOString();
	const evidence = `/users/${userId}/evidence`;
	await api(request, "POST", evidence, { kind: "proof", name: exam.name, happenedAt });
	if (approval) return { id, code: "" };
	const { token } = await api<{ token: string }>(request, "POST", `/users/${userId}/token`, {
		expiresIn: 300,
	});
	const sent = await request.post(`${API_URL}/projects/${PROJECT}${evidence}`, {
		headers: { Authorization: `Bearer ${token}` },
		data: { kind: "credits", amount: 2, category: "Events", happenedAt, note: "A meetup." },
	});
	expect(sent.status()).toBe(201);
	let code: string | null | undefined;
	await expect(async () => {
		const holder = await api<{ awards: { code: string | null }[] }>(
			request,
			"GET",
			`/certifications/${id}/holders/${userId}`,
		);
		code = holder.awards[0]?.code;
		expect(code).toBeTruthy();
	}).toPass({ timeout: 30_000 });
	return { id, code: code as unknown as string };
}

/** A course with a reading, and a taught session of two sections about it, all drafts. */
async function taughtSession(request: APIRequestContext, slug: string) {
	const { id: courseId } = await api<{ id: string }>(request, "POST", "/courses", {
		title: "Taught",
		slug,
	});
	const { id: lessonId } = await api<{ id: string }>(
		request,
		"POST",
		`/courses/${courseId}/lessons`,
		{ title: "With the tutor" },
	);
	const parts = `/courses/${courseId}/lessons/${lessonId}/activities`;
	await api(request, "POST", parts, {
		title: "What it is for",
		type: "reading",
		config: { content: "Read this first, then try it once." },
	});
	const outline = ["What it is for", "Your first time"].map((title, at) => ({
		id: `s${at}`,
		title,
		goals: ["Say what this is for"],
		sources: [lessonId],
	}));
	const { id } = await api<{ id: string }>(request, "POST", parts, {
		title: "Taught by the tutor",
		type: "taught_session",
		config: { subject: "What this is for", sources: [{ id: courseId }], outline },
	});
	return { slug, courseId, lessonId, parts, id };
}

test.beforeAll(async ({ request }) => {
	if (!OWNER[0] || !KEY) return;
	STAMP = `${Date.now().toString(36)}-${process.pid}`;
	const courses = await api<{ data: { id: string; slug: string; status: string }[] }>(
		request,
		"GET",
		"/courses?limit=100",
	);
	const course = courses.data.find((c) => c.status === "published") ?? courses.data[0];
	const tour = courses.data.find((c) => c.slug === "academy-tour");
	if (tour) {
		const base = `/courses/${tour.id}`;
		// Its Refresher tab, with a question to choose from and one to turn over.
		const lessons = await api<{ data: { id: string }[] }>(request, "GET", `${base}/lessons`);
		await api(request, "PATCH", `${base}/refresher`, {
			enabled: true,
			cards: [["Yes", "No"], []].map((options, i) => ({
				lessonId: lessons.data[0]?.id,
				question: `What do you remember? (${i + 1})`,
				options,
				correctOption: options[0] ?? null,
				answer: "Most of it.",
			})),
		});
		for (const lesson of lessons.data) {
			const activities = await api<{
				data: {
					id: string;
					type: string;
					config: { questions?: { id: string; type: string; imageUrl?: string }[] };
				}[];
			}>(request, "GET", `${base}/lessons/${lesson.id}/activities`);
			const found = activities.data.find((a) => a.type === "quiz");
			if (found) {
				quiz = `/admin${base}/lessons/${lesson.id}/activities/${found.id}`;
				const pkg = await api<{ id: string }>(
					request,
					"POST",
					`${base}/lessons/${lesson.id}/activities`,
					{ title: "Package results", type: "scorm", config: {} },
				);
				tourQuiz = {
					courseId: tour.id,
					path: `${base}/lessons/${lesson.id}/activities/${found.id}`,
					id: found.id,
				};
				RESULTS.push(
					`/admin/reports/activities/${found.id}`,
					`/admin/reports/activities/${pkg.id}`,
					`/admin${base}/preview/${lesson.id}`,
					`${quiz}/questions/new`,
					...(found.config.questions ?? [])
						.filter((q) => ["matching", "ordering", "numeric"].includes(q.type) || q.imageUrl)
						.map((q) => `${quiz}/questions/${q.id}`),
				);
				break;
			}
		}
	}
	// A course that is one SCORM package, and one with a module that is
	// (#940): each page shows the package and, to an owner, its upload form.
	for (const modular of [false, true]) {
		const made = await api<{ id: string }>(request, "POST", "/courses", {
			title: modular ? "Packages by module" : "One package",
			slug: `one-package-${modular ? "module" : "course"}-${STAMP}`,
		});
		const base = `/courses/${made.id}`;
		const module = modular
			? await api<{ id: string }>(request, "POST", `${base}/modules`, { title: "Basics" })
			: null;
		const lesson = await api<{ id: string }>(request, "POST", `${base}/lessons`, {
			title: "The package",
			moduleId: module?.id ?? null,
		});
		await api(request, "POST", `${base}/lessons/${lesson.id}/activities`, {
			title: "Hello package",
			type: "scorm",
			config: {},
		});
		if (modular) await api(request, "POST", `${base}/lessons`, { title: "Before you start" });
		await api(request, "POST", `${base}/publish`);
		RESULTS.push(`/admin${base}`);
	}
	// A taught session still a draft: only then does its page link to each section's (#1396).
	const draft = await taughtSession(request, `taught-${STAMP}`);
	taughtEditor = `/admin${draft.parts}/${draft.id}`;
	RESULTS.push(taughtEditor);
	// A course in French (#611): a course's Translations tab links to a
	// language's page, and it to each part's, only once it has one.
	if (course) {
		await api(request, "PATCH", `/courses/${course.id}`, { language: "en" });
		await api(request, "PUT", `/courses/${course.id}/translations/fr`, { title: "Cours" });
	}
	await api(request, "POST", "/lti/platforms", { name: "Head office LMS" });
	await api(request, "POST", "/dispatches", {
		courseId: course?.id,
		name: "Head office",
		maxUsers: null,
		expiresAt: null,
		allowedOrigins: [],
		ltiPlatformId: null,
	});
	const connectionId = (
		await api<{ id: string }>(request, "POST", "/sso/connections", {
			name: "Head office",
			kind: "saml",
			domains: [`head-office-${STAMP}.example.com`],
		})
	).id;
	await api(request, "POST", `/sso/connections/${connectionId}/directory`, {});
	await api(request, "POST", "/access-codes", {
		courseId: course?.id,
		name: "Head office",
		kind: "single_use",
		count: 2,
	});
	const userId = (
		await api<{ id: string }>(request, "POST", "/users", {
			externalId: `wcag-${STAMP}`,
			email: `head-office-${STAMP}@example.com`,
			displayName: "Head office person",
			company: "Head office",
		})
	).id;
	await api(request, "POST", "/assignments", {
		courseId: course?.id,
		userIds: [userId],
		dueDays: 7,
	});
	// Certifications: credits that wait for a reviewer, and someone who waits for an approval.
	await certificationOf(request, userId);
	await certificationOf(request, userId, true);
	// Someone who reports to that person: a team, for the reports narrowed to it.
	await api(request, "POST", "/users", {
		externalId: `wcag-team-${STAMP}`,
		displayName: "Team member",
		department: "Sales",
		managerId: userId,
	});
	narrowedReports = [
		"/admin/reports?company=Head%20office&department=Sales",
		`/admin/reports?manager=${userId}`,
		`/admin/reports/trends?range=12m&manager=${userId}&company=Head%20office`,
		"/admin/users?company=Head%20office",
	];
	// A post in the course's discussion, and its author blocked: Learners, Discussions has rows.
	await api(request, "PATCH", `/courses/${course?.id}`, { discussion: "open" });
	const enrollment = (
		await api<{ data: { id: string; courseId: string }[] }>(
			request,
			"GET",
			`/users/${userId}/enrollments`,
		)
	).data.find((e) => e.courseId === course?.id);
	await api(request, "POST", `/enrollments/${enrollment?.id}/discussion-posts`, {
		body: "Where do I find the course's certificate?",
	});
	await api(request, "PUT", `/users/${userId}/discussion-block`, {});
	// The same person answers the tour's quiz, each question with its first
	// option or a word: its results then show each question.
	if (tourQuiz) {
		const { config } = await api<{
			config: {
				drawCount?: number;
				questions: { id: string; type: string; options?: string[] }[];
			};
		}>(request, "GET", tourQuiz.path);
		if (!config.drawCount) {
			// The training assigned above may be this course, which enrolled them already.
			const tourEnrollment =
				(
					await api<{ data: { id: string; courseId: string }[] }>(
						request,
						"GET",
						`/users/${userId}/enrollments`,
					)
				).data.find((e) => e.courseId === tourQuiz?.courseId) ??
				(await api<{ id: string }>(request, "POST", `/courses/${tourQuiz.courseId}/enrollments`, {
					userId,
				}));
			await api(request, "POST", `/enrollments/${tourEnrollment.id}/submissions`, {
				activityId: tourQuiz.id,
				answers: config.questions.map((q) =>
					q.type === "multi_select"
						? { questionId: q.id, type: q.type, answers: [q.options?.[0] ?? "a"] }
						: q.type === "matching"
							? { questionId: q.id, type: q.type, matches: [] }
							: q.type === "ordering"
								? { questionId: q.id, type: q.type, order: [] }
								: { questionId: q.id, type: q.type, answer: q.options?.[0] ?? "leaves" },
				),
			});
		}
	}
	// A place in the live session `npm run seed` scheduled: Live sessions lists it, and its page has someone in it.
	const workshop = courses.data.find((c) => c.slug === "live-workshop");
	if (workshop) {
		// The training assigned above may be this course, which enrolled them already.
		const enrolled =
			(
				await api<{ data: { id: string; courseId: string }[] }>(
					request,
					"GET",
					`/users/${userId}/enrollments`,
				)
			).data.find((e) => e.courseId === workshop.id) ??
			(await api<{ id: string }>(request, "POST", `/courses/${workshop.id}/enrollments`, {
				userId,
			}));
		const sessions = await api<{ data: { id: string }[] }>(
			request,
			"GET",
			`/live-sessions?courseId=${workshop.id}`,
		);
		const session = sessions.data[0];
		if (session) {
			await api(request, "PUT", `/enrollments/${enrolled.id}/live-sessions/${session.id}`, {});
		}
	}
	// Work handed in at the demo course's hand-in: Grading lists it, and its page has the form.
	const handInCourse = courses.data.find((c) => c.slug === "hand-in-work");
	if (handInCourse) {
		const enrolled =
			(
				await api<{ data: { id: string; courseId: string }[] }>(
					request,
					"GET",
					`/users/${userId}/enrollments`,
				)
			).data.find((e) => e.courseId === handInCourse.id) ??
			(await api<{ id: string }>(request, "POST", `/courses/${handInCourse.id}/enrollments`, {
				userId,
			}));
		const activities = await api<{ data: { id: string }[] }>(
			request,
			"GET",
			`/activities?type=hand_in&courseId=${handInCourse.id}`,
		);
		const activity = activities.data[0];
		if (activity) {
			await api(request, "POST", `/enrollments/${enrolled.id}/activities/${activity.id}/hand-ins`, {
				text: "Each week, one short course and a note on what I tried.",
			});
		}
	}
});
// The two groups below may run side by side, given two workers
// (`--workers=2`): each worker makes its own of the above. Each group's
// walks run in order, in one worker.
test.describe.configure({ mode: "parallel" });

test.describe("the admin area, to WCAG 2.2 AA and in plain words", () => {
	test.skip(
		!OWNER[0] || !VIEWER[0] || !KEY,
		"MONOPANE_ADMIN_*, MONOPANE_VIEWER_* or the project's key are not set",
	);
	test.describe.configure({ mode: "serial" });

	test("as an owner: the agent, asked beside a page, proposes, and changes what is approved", async ({
		browser,
		request,
	}) => {
		test.skip(!AGENT_REQUIRED, "AGENT_TEST is not set: Monopane's agent needs a model");
		test.setTimeout(300_000);
		// Only an owner or admin sets the AI budget, as themselves.
		const login = await request.post(`${API_URL}/auth/login`, {
			data: { email: OWNER[0], password: OWNER[1] },
		});
		const { token } = (await login.json()) as { token: string };
		const setBudget = async (monthlyLimit: number) => {
			const set = await request.put(`${API_URL}/projects/${PROJECT}/ai/budget`, {
				headers: { Authorization: `Bearer ${token}` },
				data: { monthlyLimit },
			});
			expect(set.ok(), await set.text()).toBe(true);
		};
		await setBudget(5);
		const page = await signIn(browser, OWNER);
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/admin/courses");
		const panel = page.locator("[data-agent-panel]");
		const opener = page.locator("aside [data-agent-open]");
		await opener.click();
		await panel
			.getByRole("button", { name: "Which courses do people finish least often?" })
			.click();
		await expect(panel.locator("[data-agent-answer]")).toContainText("Two courses have people");
		await expect(panel.getByRole("table")).toBeVisible();
		await expect(panel.getByRole("link", { name: "Courses", exact: true })).toHaveAttribute(
			"href",
			"/admin/courses",
		);

		// It stays as it is on the next page, and closes and opens from the keyboard.
		await page
			.getByRole("navigation", { name: "Admin" })
			.getByRole("link", { name: "People" })
			.click();
		await expect(page).toHaveURL(/\/admin\/users$/);
		await expect(panel.locator("[data-agent-answer]")).toHaveCount(1);
		await panel.getByLabel("Ask the agent").press("Escape");
		await expect(panel).toBeHidden();
		await expect(opener).toBeFocused();
		await opener.press("Enter");
		await expect(panel.getByLabel("Ask the agent")).toBeFocused();

		// What it would change waits, and runs once approved.
		await panel.getByLabel("Ask the agent").fill("Make a draft course about fire safety");
		await panel.getByRole("button", { name: "Ask", exact: true }).click();
		const plan = panel.locator("[data-agent-plan]");
		await expect(plan).toContainText("Waits for you");
		await expect(plan).toContainText("Fire safety");
		await expect(plan).toContainText("Change the reading that step 3 makes: its text");
		await expect(plan).toContainText("31 January");
		// When it stops waiting and step 6's due date are in the reader's own zone once the script has them.
		await expect(plan.locator("local-time time")).toHaveCount(2);
		for (const time of await plan.locator("local-time time").all()) {
			await expect(time).not.toContainText("UTC");
		}
		await expect(plan).toContainText("approve it. It waits until");
		// What each step writes is closed at first, and opens from the keyboard.
		const right = plan.getByText("Right answer: Leave");
		await expect(right).toBeHidden();
		for (const summary of await plan.locator("summary").all()) await summary.press("Enter");
		await expect(right).toBeVisible();
		await expect(plan.getByText("Do not use the lift.")).toBeVisible();
		// Behind UTC, ahead of it and without JavaScript; the day alone is the same in each.
		const year = new Date().getUTCFullYear() + 1;
		const storageState = await page.context().storageState();
		for (const [timezoneId, due] of [
			["America/Toronto", `31 January ${year} at 12:00`],
			["Asia/Tokyo", `1 February ${year} at 02:00`],
			[undefined, `31 January ${year}, 17:00 UTC`],
		]) {
			const context = await browser.newContext({
				storageState,
				timezoneId,
				javaScriptEnabled: Boolean(timezoneId),
			});
			const other = await context.newPage();
			await other.goto("/admin/agent");
			const steps = other.locator("[data-agent-plan]").getByRole("list", { name: "Steps" });
			await expect(steps.locator("time")).toHaveText(due as string);
			await expect(steps).toContainText(`1 April ${year} (UTC)`);
			await context.close();
		}
		const courses = () =>
			api<{ data: { title: string }[] }>(request, "GET", "/courses?limit=100").then(({ data }) =>
				data.filter((course) => course.title === "Fire safety"),
			);
		expect(await courses()).toHaveLength(0);

		// With the panel open and as a page of its own, a plan waiting in both.
		const findings: Finding[] = [];
		await stillColours(page);
		for (const scheme of SCHEMES) {
			await page.emulateMedia({ colorScheme: scheme });
			const results = await new AxeBuilder({ page }).withTags(WCAG_22_AA).analyze();
			for (const violation of results.violations) {
				findings.push({
					page: "/admin/users",
					look: `the agent beside it, ${scheme}`,
					problem: `${violation.id}: ${violation.nodes.map((node) => node.target.join(" ")).join(", ")}`,
				});
			}
		}
		findings.push(...(await plainWords(page, "/admin/users", "the agent beside it")));
		findings.push(...(await check(page, "/admin/agent")));
		expect(findings, report(findings)).toEqual([]);

		// Approved beside the list of courses, the list is read again (#1339): the
		// same page, not loaded anew, with the panel and the focus as they were.
		// At an address with an anchor too, where the router would only scroll.
		// The walks above leave the window narrow, with no room for the panel.
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto("/admin/courses#main");
		await opener.click();
		await expect(plan).toContainText("Waits for you");
		const list = page.locator("main#main");
		await expect(list.getByRole("link", { name: "Fire safety", exact: true })).toHaveCount(0);
		await page.evaluate(() => Object.assign(window, { notReloaded: true }));
		await plan.getByRole("button", { name: "Approve" }).click();
		await expect(plan).toContainText("Every step ran.");
		await expect(list.getByRole("link", { name: "Fire safety", exact: true })).toHaveCount(1);
		await expect(panel).toBeVisible();
		await expect(plan).toBeFocused();
		expect(await page.evaluate(() => "notReloaded" in window)).toBe(true);
		expect(await courses()).toHaveLength(1);

		// With something typed and not saved beside it, the page stays, and the panel says so.
		const course = await list
			.getByRole("link", { name: "Fire safety", exact: true })
			.getAttribute("href");
		await page.goto(`${course}/details`);
		await opener.click();
		const title = page.locator("form[data-warn-leave]").getByLabel("Title").first();
		await title.fill("Typed and not saved");
		await panel.getByLabel("Ask the agent").fill("Make another course about fire safety");
		await panel.getByRole("button", { name: "Ask", exact: true }).click();
		await panel.getByRole("button", { name: "Approve" }).click();
		await expect(panel.locator("[data-agent-stale]")).toHaveText(
			"The page beside this shows how it was before. Save or leave your changes, then load it again.",
		);
		await expect(title).toHaveValue("Typed and not saved");
		// Without a budget the page says who sets one: the walk below sees it so.
		await setBudget(0);
		await page.context().close();
	});

	// Here, after the agent, as both set the project's AI budgets.
	test("as a learner: a learning plan, then the tutor beside a lesson, tapped, given words, and kept open", async ({
		browser,
		request,
	}) => {
		test.skip(!AGENT_REQUIRED, "AGENT_TEST is not set: the tutor needs a model");
		test.setTimeout(420_000);
		const login = await request.post(`${API_URL}/auth/login`, {
			data: { email: OWNER[0], password: OWNER[1] },
		});
		const { token: owner } = (await login.json()) as { token: string };
		const setTutor = async (enabled: boolean) => {
			for (const [path, data] of [
				["ai/budget", { monthlyLimit: 0, tutorMonthlyLimit: enabled ? 5 : 0 }],
				["tutor-settings", { enabled }],
			] as const) {
				const set = await request.put(`${API_URL}/projects/${PROJECT}/${path}`, {
					headers: { Authorization: `Bearer ${owner}` },
					data,
				});
				expect(set.ok(), await set.text()).toBe(true);
			}
		};
		await setTutor(true);
		const courses = await api<{ data: { id: string; slug: string }[] }>(
			request,
			"GET",
			"/courses?limit=100",
		);
		const tour = courses.data.find((course) => course.slug === "academy-tour");
		const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
		const page = await context.newPage();
		/** Someone new, enrolled in the course, signed in on the page. */
		const signInNew = async (name: string, courseId = "") => {
			const { id } = await api<{ id: string }>(request, "POST", "/users", {
				externalId: `wcag-${name}-${STAMP}`,
				email: `${name}-${STAMP}@example.dev`,
				displayName: "Tutor Learner",
			});
			await api(request, "POST", `/courses/${courseId}/enrollments`, { userId: id });
			const { token } = await api<{ token: string }>(request, "POST", `/users/${id}/token`, {
				expiresIn: 300,
			});
			const signed = await page.request.post("/auth/token", { form: { token }, maxRedirects: 0 });
			expect(signed.status()).toBe(303);
		};
		await signInNew("tutor", tour?.id);

		// What they would like to learn: asked with a tap, answered with a plan, which
		// they shorten, save, share and find again. Every page of it is checked.
		const checked = async () => {
			const found = await check(page, new URL(page.url()).pathname, LOOKS, true, { open: true });
			expect(found, report(found)).toEqual([]);
			await page.setViewportSize({ width: 1440, height: 900 });
		};
		await page.goto("/");
		const planBox = page.locator("[data-plan-box]");
		await planBox.locator("[data-plan-suggestions] button").first().press("Enter");
		const steps = page.locator("[data-plan-step]");
		// The one question back, where there are courses enough for it to matter.
		const question = page.locator("[data-plan-question]");
		await expect(question.or(steps.first())).toBeVisible();
		if (await question.isVisible()) {
			await checked();
			await question.getByRole("button", { name: "New to it" }).press("Enter");
		}
		await expect(steps.first()).toBeVisible();
		await expect(steps.first()).toContainText("It starts from the beginning.");
		const planned = await steps.count();
		if (planned > 1) {
			await page
				.getByRole("button", { name: /^Take out/ })
				.last()
				.click();
			await expect(steps).toHaveCount(planned - 1);
		}
		await page.getByRole("button", { name: "Save this plan" }).click();
		await expect(page.locator("[data-plan-save]")).toHaveCount(0);
		await page.getByRole("button", { name: "Make a link" }).click();
		await expect(page.getByLabel("Link to this plan")).toHaveValue(page.url());
		await checked();
		const plan = new URL(page.url()).pathname;
		await page.goto("/my-learning");
		await expect(page.locator(`[data-plans] a[href="${plan}"]`).first()).toBeVisible();
		await checked();
		await page.goto(plan);
		await page.locator("[data-plan-delete]").click();
		await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
		await expect(page).toHaveURL(/\/my-learning$/);
		await expect(page.locator("[data-plans]")).toHaveCount(0);
		// Nothing teaches it: the closest, and the box to try again.
		await page.goto("/");
		await planBox.getByLabel("What would you like to learn?").fill("Welding");
		await planBox.getByRole("button", { name: "Make a plan" }).click();
		await expect(page.locator("[data-plan-closest]")).toBeVisible();
		await checked();

		await page.goto("/courses/academy-tour");
		await page
			.getByRole("link", { name: /^(Start|Continue)/ })
			.first()
			.click();
		const text = page.locator("[data-lesson-text]").first();
		await expect(text).toBeVisible();
		const lesson = new URL(page.url()).pathname;
		// Loaded whole, so that its script runs before the first key.
		await page.goto(lesson);

		// Opened from the keyboard, with questions from the lesson to tap.
		const panel = page.locator("[data-tutor-panel]");
		const opener = page.locator("[data-tutor-open]");
		const answers = panel.locator("[data-tutor-answer]");
		await expect(panel).toBeHidden();
		await opener.press("Enter");
		await expect(panel).toBeFocused();
		await panel.getByRole("button", { name: "What is this lesson about?" }).click();
		await expect(answers).toHaveText(["Read it first, then try it once yourself [1]."]);
		await expect(panel.locator("[data-tutor-sources] a")).toHaveAttribute("href", lesson);
		await expect(panel.locator("[data-tutor-exchange]").last()).toBeFocused();

		// A quiz of the tutor's own, answered by a tap; what was being written stays.
		const box = panel.getByLabel("Ask about this lesson");
		await box.fill("Half a question");
		await panel.getByRole("button", { name: "Quiz me" }).click();
		await expect(answers).toHaveCount(2);
		await panel.getByRole("button", { name: "A) Reading this page" }).click();
		await expect(answers).toHaveCount(3);
		await expect(answers.last()).toContainText("That is right [1].");
		await expect(panel.locator("[data-tutor-choices]")).toHaveCount(1);
		await expect(box).toHaveValue("Half a question");

		// Words selected in the lesson: explained at once, or put in the box to ask about.
		const select = () =>
			text.evaluate((el) => getSelection()?.selectAllChildren(el.querySelector("p") ?? el));
		const words = (await text.locator("p").first().innerText()).trim();
		const tools = page.getByRole("group", { name: "The words you selected" });
		await select();
		await tools.getByRole("button", { name: "Explain this" }).click();
		await expect(answers).toHaveCount(4);
		await expect(panel.locator("[data-tutor-exchange]").last()).toContainText(`“${words}”`);
		await select();
		await expect(tools).toBeVisible();
		await page.setViewportSize({ width: 390, height: 844 });
		await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
		await page.setViewportSize({ width: 1440, height: 900 });
		await tools.getByRole("button", { name: "Ask", exact: true }).click();
		await expect(panel.getByLabel("Words from the lesson")).toHaveValue(words);
		await expect(box).toBeFocused();

		// Open still on the next lesson, with that lesson's own questions; the pill comes off.
		await page
			.locator("[data-course-contents] a:not([aria-current])[href*='/lsn_']:visible")
			.first()
			.click();
		await expect(page).not.toHaveURL(new RegExp(lesson));
		await expect(panel).toBeVisible();
		await expect(panel.locator("[data-tutor-suggestions] button")).toHaveCount(3);
		await panel.getByLabel(/^About this lesson/).uncheck();
		// Refused with nothing asked yet, the questions to tap stay.
		await panel.getByText("Ask about words in the lesson").click();
		await panel.getByRole("button", { name: "Explain this" }).click();
		await expect(panel.locator("[data-tutor-error]")).toHaveText(
			"Select or write words from the lesson first.",
		);
		await expect(panel).toBeFocused();
		await expect(panel.getByLabel(/^About this lesson/)).not.toBeChecked();
		await expect(panel.locator("[data-tutor-suggestions] button")).toHaveCount(3);
		// A quiz is about the lesson again, and so is the reply in it.
		await panel.getByRole("button", { name: "Quiz me" }).click();
		await expect(panel.getByLabel(/^About this lesson/)).toBeChecked();
		await panel.getByRole("button", { name: "A) Reading this page" }).click();
		await expect(answers.last()).toContainText("That is right [1].");

		// Nothing the page has, a quiz here, is under the panel or the sheet, and Escape closes
		// it, for good. (The first lesson's text names an API, and its video ends the Tab order.)
		const findings = await check(page, new URL(page.url()).pathname, LOOKS, true, {});
		expect(findings, report(findings)).toEqual([]);
		await box.press("Escape");
		await expect(panel).toBeHidden();
		await expect(opener).toBeFocused();
		await page.reload();
		await expect(opener).toBeVisible();
		await expect(panel).toBeHidden();

		// A taught session, tried by its author and published: each step of it is checked.
		const taught = await taughtSession(request, `taught-learner-${STAMP}`);
		await api(request, "POST", `/activities/${taught.id}/taught-session-tries`, { known: "new" });
		await api(request, "POST", `/courses/${taught.courseId}/publish`);
		// By someone else: a person may send the tutor ten messages a minute.
		await signInNew("taught", taught.courseId);
		const stage = (name: string) => page.locator(`[data-session-stage=${name}]`);
		const session = `/courses/${taught.slug}/${taught.lessonId}/session/${taught.id}`;
		// The site may remember for a minute that there was no such course.
		await expect(async () => {
			await page.goto(session);
			await expect(stage("start")).toBeVisible({ timeout: 2_000 });
		}).toPass({ timeout: 90_000 });
		await checked();
		await page.getByRole("button", { name: "It is new to me" }).press("Enter");
		await expect(stage("talk")).toBeVisible();
		await expect(page.locator("[data-session-answer]").last()).toBeFocused();
		await checked();
		const write = page.getByLabel("Write to the tutor");
		await write.fill("Whoever joins next");
		await page.getByRole("button", { name: "Send", exact: true }).press("Enter");
		await expect(stage("next")).toBeVisible();
		await page.getByRole("button", { name: "Go on to Your first time" }).press("Enter");
		await expect(stage("talk")).toBeVisible();
		await write.fill("I would sit beside them");
		await page.getByRole("button", { name: "Send", exact: true }).press("Enter");
		await expect(stage("done")).toBeVisible();
		await checked();
		await setTutor(false);
		await context.close();
	});

	test("as an owner: every page", async ({ browser }) => {
		test.setTimeout(900_000);
		const page = await signIn(browser, OWNER);
		// CRM before HubSpot is connected; the walk sees it connected, with its lists.
		const notConnected = await check(page, "/admin/crm");
		await connectHubSpot(page);
		// With a search of the courses that finds one in a lesson (#604).
		const { seen, findings } = await walk(page, [
			"/admin",
			"/admin/courses?q=leaves",
			// Linked only while the academy asks for approval before publishing.
			"/admin/review",
			...(quiz ? [quiz] : []),
			...(taughtEditor ? [taughtEditor] : []),
		]);
		findings.push(...notConnected);
		// The agent is no page for the local admins, who may walk after this.
		for (const [kind, path] of seen) if (kind !== AGENT) ADDRESSES.set(kind, path);
		for (const path of RESULTS) findings.push(...(await check(page, path)));
		for (const path of narrowedReports) findings.push(...(await check(page, path)));
		if (TEMPLATE_SITE) {
			// Settings, on the academy run as a template (elsewhere they say it is not one).
			const template = await signIn(browser, OWNER, TEMPLATE_SITE);
			for (const path of ["/admin/settings", "/admin/settings/domain"]) {
				findings.push(...(await check(template, path)));
			}
		}
		const missed = KINDS.map((kind) => kind.file).filter((file) => !seen.has(file));
		expect.soft(missed, "admin pages no link reached").toEqual([]);
		expect(findings, report(findings)).toEqual([]);
	});

	test("as a viewer: every page they can open", async ({ browser }) => {
		test.setTimeout(900_000);
		const page = await signIn(browser, VIEWER);
		// CRM as the owner left it, connected; then not connected.
		const { findings } = await walk(page, [
			"/admin",
			"/admin/users/new",
			"/admin/courses/new",
			"/admin/courses?q=leaves",
		]);
		const owner = await signIn(browser, OWNER);
		await owner.goto("/admin/crm");
		await owner.locator("[data-crm-disconnect-link]").click();
		await owner
			.getByRole("alertdialog")
			.getByRole("button", { name: "Disconnect HubSpot" })
			.click();
		await expect(owner.locator("[data-crm-status]")).toHaveAttribute("data-crm-status", "none");
		await owner.context().close();
		findings.push(...(await check(page, "/admin/crm", LOOKS, false)));
		for (const path of RESULTS) findings.push(...(await check(page, path, LOOKS, false)));
		for (const path of narrowedReports) findings.push(...(await check(page, path)));
		expect(findings, report(findings)).toEqual([]);
	});
});

test.describe("the admin area, as local admins who have no Monopane account", () => {
	test.skip(!OWNER[0] || !KEY, "MONOPANE_ADMIN_* or the project's key are not set");
	test.skip(!SSO_REQUIRED && !PROVIDER, "SSO_PROVIDER_URL is not set");
	test.describe.configure({ mode: "serial" });

	const run = Date.now().toString(36);
	const domain = `local-${run}.example.com`;
	const people = {
		admin: { email: `ines@${domain}`, subject: `local-admin-${run}`, given: "Ines", role: "Admin" },
		viewer: {
			email: `omar@${domain}`,
			subject: `local-viewer-${run}`,
			given: "Omar",
			role: "Viewer",
		},
		recipient: {
			email: `rosa@${domain}`,
			subject: `local-recipient-${run}`,
			given: "Rosa",
			role: "Recipient",
		},
	};
	// A recipient of one customer company in a shared project (#968).
	const partner = {
		email: `paz@${domain}`,
		subject: `local-partner-${run}`,
		given: "Paz",
		role: "Recipient",
		company: `Acme ${run}`,
	};
	// One of that company's people, whom its recipient sees on My company (#969).
	const colleague = { email: `kai@${domain}`, name: "Kai Example" };
	test.beforeAll(async ({ request, browser }) => {
		if (!PROVIDER) throw new Error("SSO_TEST=required, but SSO_PROVIDER_URL is not set");
		// Their company's sign-in, and each of them as it names them (left in
		// place, as the file's own are).
		const connectionId = (
			await api<{ id: string }>(request, "POST", "/sso/connections", {
				name: "Local admins' company (test)",
				kind: "oidc",
				domains: [domain],
				oidc: { issuer: `${PROVIDER}/oidc`, clientId: "monopane", clientSecret: "stand-in-secret" },
			})
		).id;
		const course = (
			await api<{ data: { id: string; status: string }[] }>(request, "GET", "/courses?limit=100")
		).data.find(({ status }) => status === "published");
		for (const person of [...Object.values(people), partner]) {
			await api(request, "POST", "/users", {
				externalId: `sso:${connectionId}:${person.subject}`,
				email: person.email,
				displayName: `${person.given} Example`,
			});
		}
		// One of the company's people, with training to do (#969).
		const kai = await api<{ id: string }>(request, "POST", "/users", {
			externalId: `email:${colleague.email}`,
			email: colleague.email,
			displayName: colleague.name,
			company: partner.company,
		});
		await api(request, "POST", "/assignments", {
			courseId: course?.id,
			userIds: [kai.id],
			dueDays: 30,
		});
		// The owner gives them their roles, on People, Admins.
		const owner = await signIn(browser, OWNER);
		const everyone: ((typeof people)["admin"] & { company?: string })[] = [
			...Object.values(people),
			partner,
		];
		for (const person of everyone) {
			await owner.goto("/admin/users/admins");
			await owner.getByLabel("Their email address").fill(person.email);
			await owner.getByRole("radio", { name: new RegExp(`^${person.role}`) }).check();
			// One of the academy's companies, chosen: here their colleague's (#1076).
			if (person.company) {
				await owner.getByLabel("Company", { exact: true }).selectOption(person.company);
			}
			await owner.getByRole("button", { name: "Add admin" }).click();
			await expect(owner.locator(`[data-admin-local-admin="${person.email}"]`)).toBeVisible();
		}
		await owner.context().close();
	});

	/** Signs in at /admin with a work email, through their company's sign-in. */
	async function signInLocally(
		browser: Browser,
		person: (typeof people)["admin"],
		landing = /\/admin$/,
	) {
		const page = await (await browser.newContext()).newPage();
		await page.goto("/admin");
		await page.getByLabel("Work email").fill(person.email);
		await page.getByRole("button", { name: "Continue" }).click();
		await expect(page).toHaveURL(new RegExp(`^${PROVIDER.replaceAll(".", "\\.")}/`));
		await page.getByLabel("Subject").fill(person.subject);
		await page.getByLabel("Given name").fill(person.given);
		await page.getByLabel("Family name").fill("Example");
		await page.getByRole("button", { name: "Sign in", exact: true }).click();
		await expect(page).toHaveURL(landing);
		return page;
	}

	test("as a local admin: every page, and nothing kept for Monopane accounts", async ({
		browser,
	}) => {
		test.setTimeout(900_000);
		const page = await signInLocally(browser, people.admin);
		await page.goto("/admin/users/single-sign-on");
		await expect(page.locator("[data-admin-read-only]")).toBeVisible();
		const { findings } = await walk(page, ["/admin"], [LOOKS[0]], false);
		expect(findings, report(findings)).toEqual([]);
	});

	test("as a local viewer: every page they can open", async ({ browser }) => {
		test.setTimeout(900_000);
		const page = await signInLocally(browser, people.viewer);
		const { findings } = await walk(
			page,
			["/admin", "/admin/users/new", "/admin/courses/new"],
			[LOOKS[0]],
			false,
		);
		expect(findings, report(findings)).toEqual([]);
		// A viewer sees where courses are sent, never a package (#843).
		await page.goto("/admin/dispatches");
		await expect(page.locator('[data-admin-dispatch="Head office"]').first()).toBeVisible();
		await expect(page.getByRole("link", { name: /^Download SCORM/ })).toHaveCount(0);
	});

	test("as a recipient: Dispatches alone, and downloads a package from it (#843, #1206)", async ({
		browser,
	}) => {
		const page = await signInLocally(browser, people.recipient, /\/admin\/dispatches$/);
		await expect(page.locator('aside nav[aria-label="Admin"] a')).toHaveText(["Dispatches"]);
		// Any other part of the admin area brings them back here.
		for (const path of ["/admin/users", "/admin/courses/new", "/admin/company"]) {
			await page.goto(path);
			await expect(page).toHaveURL(/\/admin\/dispatches$/);
		}
		const row = page.locator('[data-admin-dispatch="Head office"]').first();
		await expect(row.getByRole("link", { name: "People" })).toHaveCount(0);
		const [file] = await Promise.all([
			page.waitForEvent("download"),
			row.getByRole("link", { name: "Download SCORM 1.2" }).click(),
		]);
		expect(file.suggestedFilename()).toMatch(/-scorm12\.zip$/);
		// The page changes nothing, and passes as every admin page does.
		const findings = await check(page, "/admin/dispatches", [LOOKS[0]], false);
		expect(findings, report(findings)).toEqual([]);
		await expect(page.locator("main form")).toHaveCount(0);
	});

	test("as a company's recipient: none of the project's dispatches, and no other part (#968)", async ({
		browser,
	}) => {
		const page = await signInLocally(browser, partner, /\/admin\/company$/);
		await page.goto("/admin/dispatches");
		await expect(page.getByText("Not sent anywhere yet")).toBeVisible();
		await expect(page.locator("[data-admin-dispatch]")).toHaveCount(0);
		await expect(page.locator('aside nav[aria-label="Admin"] a')).toHaveText([
			"My company",
			"Dispatches",
		]);
		const findings = await check(page, "/admin/dispatches", [LOOKS[0]], false);
		expect(findings, report(findings)).toEqual([]);
	});

	test("as a company's recipient: My company, its people's training and Remind (#969)", async ({
		browser,
	}) => {
		const page = await signInLocally(browser, partner, /\/admin\/company$/);
		// Their company's people only: Kai, and none of the other local admins.
		const person = page.locator(`[data-company-person="${colleague.email}"]`);
		await expect(person).toBeVisible();
		await expect(page.locator(`[data-company-person="${people.viewer.email}"]`)).toHaveCount(0);
		await expect(page.locator("[data-company-totals]")).toBeVisible();
		const [file] = await Promise.all([
			page.waitForEvent("download"),
			page.locator("[data-company-csv]").click(),
		]);
		const csv = await readFile((await file.path()) ?? "", "utf8");
		expect(csv).toContain(colleague.email);
		expect(csv).not.toContain(people.viewer.email);
		const list = await check(page, "/admin/company", [LOOKS[0]], false);
		expect(list, report(list)).toEqual([]);

		await person.getByRole("link").click();
		await expect(page.locator('[data-company-training="assigned"]')).toBeVisible();
		const here = new URL(page.url()).pathname;
		const findings = await check(page, here, [LOOKS[0]], false);
		expect(findings, report(findings)).toEqual([]);
		await page.locator("[data-remind]").click();
		await expect(page.locator("[data-admin-done], [data-admin-error]")).toBeVisible();
	});
});

// --- The pages a learner reaches (#994) --------------------------------------

/**
 * Every file under src/pages outside admin/ that shows a page is either
 * checked here, at an address that shows it, or left out with the reason.
 * The test fails on a page in neither list, so a new page is walked without
 * anyone remembering to.
 */
const LEARNER_PAGES: Record<string, string | null> = {
	// null: checked (the address is in the walks below); a string: left out, and why.
	"404.astro": null,
	"500.astro": "shown only when a page fails",
	"design.astro": "the design guide, served by `npm run dev` only",
	"index.astro": null,
	"sign-in.astro": null,
	"signed-out.astro": null,
	"my-learning.astro": null,
	"leaderboard.astro": null,
	"refreshers.astro": null,
	"redeem.astro": null,
	"connect.astro": null,
	"auth/jwt.astro": "drawn only for a hand-off token that failed",
	"auth/verify.astro": "the page an emailed link opens: no mail is read in a test",
	"auth/oidc/callback.astro": "a callback: only the company's sign-in comes back here",
	"auth/sso/callback.astro": "a callback: only the company's sign-in comes back here",
	"my-learning/agent.astro": null,
	"my-learning/seats.astro": null,
	"my-learning/team.astro": null,
	"my-learning/link.astro": null,
	"my-learning/plans/new.astro": "the answer to a form: checked with the tutor above",
	"my-learning/plans/[id].astro": "a plan needs a model: checked with the tutor above",
	"credentials/[code].astro": null,
	"certifications/[id].astro": null,
	"certifications/awards/[code].astro": null,
	"paths/[slug]/index.astro": null,
	"paths/[slug]/complete.astro": null,
	"courses/[slug]/index.astro": null,
	"courses/[slug]/complete.astro": null,
	"courses/[slug]/continue.astro": "only redirects to the lesson to go on with",
	"courses/[slug]/[lessonId].astro": null,
	"courses/[slug]/[lessonId]/play/[activityId].astro": null,
	"courses/[slug]/[lessonId]/session/[activityId].astro":
		"a session needs a model: checked with the tutor above",
	"courses/[slug]/discussion.astro": null,
	"courses/[slug]/playbook.astro": null,
	"review/[token]/index.astro": null,
	"review/[token]/[lessonId].astro": null,
	"sign-off/[token]/index.astro": null,
};

function learnerPageFiles(): string[] {
	const root = join(process.cwd(), "src/pages");
	const files: string[] = [];
	const walk = (dir: string) => {
		for (const entry of readdirSync(dir, { withFileTypes: true })) {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				if (path !== join(root, "admin")) walk(path);
			} else if (entry.name.endsWith(".astro")) files.push(relative(root, path));
		}
	};
	walk(root);
	return files.sort();
}

test.describe("the learners' pages, to WCAG 2.2 AA", () => {
	test.skip(!OWNER[0] || !KEY, "MONOPANE_ADMIN_* or the project's key are not set");

	test("every page a learner reaches, signed in and signed out", async ({ browser, request }) => {
		test.setTimeout(900_000);
		expect(learnerPageFiles(), "a page under src/pages that LEARNER_PAGES does not name").toEqual(
			Object.keys(LEARNER_PAGES).sort(),
		);
		const stamp = `${Date.now().toString(36)}-${process.pid}`;
		const published = async (title: string, discussion = false) => {
			const course = await api<{ id: string; slug: string }>(request, "POST", "/courses", {
				title,
				slug: `learner-walk-${title.toLowerCase().replace(/\W+/g, "-")}-${stamp}`,
			});
			const lesson = await api<{ id: string }>(request, "POST", `/courses/${course.id}/lessons`, {
				title: `${title}: the lesson`,
				position: 0,
			});
			const reading = await api<{ id: string }>(
				request,
				"POST",
				`/courses/${course.id}/lessons/${lesson.id}/activities`,
				{ title: "Read this", type: "reading", config: { content: "Words to read." } },
			);
			await api(
				request,
				"PATCH",
				`/courses/${course.id}/lessons/${lesson.id}/activities/${reading.id}`,
				{ status: "published" },
			);
			await api(request, "PATCH", `/courses/${course.id}/lessons/${lesson.id}`, {
				status: "published",
			});
			// A review link shows a draft: made before the course is published.
			const link = discussion
				? await api<{ token: string }>(request, "POST", `/courses/${course.id}/review-links`, {})
				: null;
			await api(request, "PATCH", `/courses/${course.id}`, {
				status: "published",
				...(discussion ? { discussion: "open" } : {}),
			});
			return { course, lesson, reading, token: link?.token };
		};
		const done = await published("Finished", true);
		// An exercise to do with their own agent, and with it a playbook at the end (#1400).
		const learning = await api<{ updatedAt: string }>(
			request,
			"PATCH",
			`/courses/${done.course.id}/agent-learning`,
			{
				enabled: true,
				playbookLimits: "No prices.",
				exercises: [
					{
						lessonId: done.lesson.id,
						objective: "Say it in your words",
						fits: true,
						why: "",
						kind: "explain",
						task: "Explain the words you read.",
						workedCase: null,
						goodAnswer: ["What they say"],
						mistake: null,
						correction: null,
					},
				],
			},
		);
		await api(request, "POST", `/courses/${done.course.id}/agent-learning/approve`, {
			updatedAt: learning.updatedAt,
		});
		const going = await published("Going");
		// A SCORM package beside the reading: its player is a page of its own.
		const parts = `/courses/${going.course.id}/lessons/${going.lesson.id}/activities`;
		const packaged = await api<{ id: string }>(request, "POST", parts, {
			title: "Hello package",
			type: "scorm",
			config: {},
		});
		const zip = scormPackage();
		const { uploadUrl } = await api<{ uploadUrl: string }>(
			request,
			"POST",
			`${parts}/${packaged.id}/package`,
			{ size: zip.length },
		);
		expect((await request.put(uploadUrl, { data: zip })).ok()).toBe(true);
		await api(request, "POST", `${parts}/${packaged.id}/package/complete`);
		await api(request, "PATCH", `${parts}/${packaged.id}`, { status: "published" });
		// Work someone watches: the lesson asks an assessor, whose email opens a page of its own.
		const assessor = `assessor-${stamp}@example.dev`;
		const call = (method: string, path: string, body?: unknown) => api(request, method, path, body);
		const observed = await api<{ id: string }>(request, "POST", parts, {
			title: "Hand a customer over",
			type: "observation",
			config: await watched(call, { name: "Sam Reyes", email: assessor }),
		});
		await api(request, "PATCH", `${parts}/${observed.id}`, { status: "published" });
		const user = await api<{ id: string }>(request, "POST", "/users", {
			externalId: `wcag-learner-${stamp}`,
			email: `learner-${stamp}@example.dev`,
			displayName: "Walk Learner",
		});
		await api(request, "POST", "/users", {
			externalId: `wcag-report-${stamp}`,
			displayName: "Walk Report",
			managerId: user.id,
		});
		const enrol = (courseId: string) =>
			api<{ id: string }>(request, "POST", `/courses/${courseId}/enrollments`, { userId: user.id });
		const finished = await enrol(done.course.id);
		const progress = `/enrollments/${finished.id}/progress`;
		const record = await api<{ id: string }>(request, "POST", progress, {
			activityId: done.reading.id,
		});
		await api(request, "PATCH", `${progress}/${record.id}`, { status: "completed" });
		const started = await enrol(going.course.id);
		await api(
			request,
			"POST",
			`/enrollments/${started.id}/activities/${observed.id}/observations`,
			{ assessor: "assessor" },
		);
		await api(request, "POST", `/enrollments/${finished.id}/discussion-posts`, {
			body: "A question for the course.",
		});
		const path = await api<{ id: string; slug: string }>(request, "POST", "/paths", {
			title: "Walk path",
			slug: `learner-walk-path-${stamp}`,
		});
		await api(request, "PUT", `/paths/${path.id}/courses`, {
			courses: [{ courseId: done.course.id, required: true }],
		});
		await api(request, "PATCH", `/paths/${path.id}`, { status: "published" });
		const pathEnrollment = await api<{ id: string }>(
			request,
			"POST",
			`/paths/${path.id}/enrollments`,
			{
				userId: user.id,
			},
		);
		expect(pathEnrollment.id).toBeTruthy();
		const certification = await certificationOf(request, user.id);

		// The leaderboard is off until points are on (Settings, Points), as points.spec.ts turns them on.
		const owner = await signIn(browser, OWNER);
		await owner.goto("/admin/settings/points");
		const points = owner.locator("[data-points-form]");
		await points.getByLabel("Award points").setChecked(true);
		await points.getByLabel("Show a leaderboard to signed-in people").setChecked(true);
		await points.getByRole("button", { name: "Save" }).click();
		await expect(owner.getByText("Saved: the site shows it now")).toBeVisible();
		await owner.context().close();

		const findings: Finding[] = [];
		const course = `/courses/${done.course.slug}`;
		// The site keeps its list of published courses a while: wait until it shows the new ones.
		const shown = async (page: Page, address: string) =>
			expect(async () => {
				expect((await page.request.get(address)).status(), `${address} answered`).toBeLessThan(400);
			}).toPass({ timeout: 90_000, intervals: [3_000] });

		// Signed in, as a person with a finished course, one going, a path and a team.
		const { token } = await api<{ token: string }>(request, "POST", `/users/${user.id}/token`, {
			expiresIn: 300,
		});
		const context = await browser.newContext();
		const page = await context.newPage();
		const signed = await page.request.post("/auth/token", { form: { token }, maxRedirects: 0 });
		expect(signed.status()).toBe(303);
		for (const address of [course, `/courses/${going.course.slug}`, `/paths/${path.slug}`])
			await shown(page, address);
		const signedInPages = [
			"/",
			"/my-learning",
			"/leaderboard",
			"/refreshers",
			"/redeem",
			"/connect?request=walk",
			"/my-learning/agent",
			"/my-learning/seats",
			"/my-learning/team",
			"/my-learning/link?code=walk",
			course,
			`${course}/${done.lesson.id}`,
			`/courses/${going.course.slug}/${going.lesson.id}`,
			`/courses/${going.course.slug}/${going.lesson.id}/play/${packaged.id}`,
			`${course}/discussion`,
			`${course}/complete`,
			`${course}/playbook`,
			`/paths/${path.slug}`,
			`/paths/${path.slug}/complete`,
			`/certifications/${certification.id}`,
		];
		for (const address of signedInPages)
			findings.push(...(await check(page, address, LOOKS, true, {})));
		// The certificate's page is the one anyone with its code sees.
		await page.goto(`${course}/complete`);
		const code = (await page.locator("[data-credential-code]").first().innerText()).trim();
		await context.close();

		// Signed out: the pages anyone sees, and the ones a signed-in person is sent away from.
		const visitor = await (await browser.newContext()).newPage();
		const publicPages = [
			"/sign-in",
			"/signed-out",
			`/credentials/${code}`,
			`/certifications/${certification.id}`,
			`/certifications/awards/${certification.code}`,
			`/review/${done.token}`,
			`/review/${done.token}/${done.lesson.id}`,
			await signOffLink(assessor),
		];
		for (const address of publicPages)
			findings.push(...(await check(visitor, address, LOOKS, true, {})));
		findings.push(...(await check(visitor, "/no-such-page", LOOKS, true, { status: 404 })));
		findings.push(...(await check(visitor, "/sign-off/ended", LOOKS, true, { status: 410 })));
		expect(findings, report(findings)).toEqual([]);
	});
});
