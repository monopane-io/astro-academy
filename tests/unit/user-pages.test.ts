import { env } from "cloudflare:workers";
import { client } from "@monopane/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("cloudflare:workers", () => ({
	env: { MAGIC_LINKS: { get: async () => null, put: async () => {}, delete: async () => {} } },
}));

import type { User } from "../../src/lib/auth/types";
import type { Config } from "../../src/lib/config";
import { pageLanguage } from "../../src/lib/i18n";
import { configure, forgetContent } from "../../src/lib/monopane";
import {
	type PageContext,
	coursePage,
	homePage,
	lessonPage,
	myLearningPage,
	playPage,
	redeemPage,
	signInPage,
	ssoCallbackPage,
	verifyLinkPage,
} from "../../src/lib/pages";
import { newPlanPage, planPage } from "../../src/lib/plans";
import { readSession, sealValue } from "../../src/lib/session";
import { ALL_ON, type Features } from "../../src/lib/settings";

/**
 * User pages run without a browser or a server: Monopane is a table of
 * answers by `"METHOD /path"` under the project, and every request the page
 * makes is recorded.
 */

const config = {
	apiKey: "mpk_live_pages",
	projectId: "prj_pages",
	sessionSecret: "s".repeat(32),
	environment: "production",
	apiUrl: "https://api.example.test",
	authMode: "magic-link",
	siteName: "Academy",
	tagline: "",
} as Config;

const ANN: User = { id: "email:ann@acme.com", name: "Ann", email: "ann@acme.com", userId: "usr_1" };

const list = (data: unknown[]) => ({ data, nextCursor: null, hasMore: false });

let calls: URL[] = [];

function monopane(
	answers: Record<string, unknown | ((url: URL, request: Request) => unknown)>,
): void {
	client.setConfig({
		fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
			const request = new Request(input, init);
			const url = new URL(request.url);
			calls.push(url);
			const key = `${request.method} ${url.pathname.replace("/projects/prj_pages", "")}`;
			if (!(key in answers)) return new Response('{"error":{}}', { status: 404 });
			const answer = answers[key];
			const body = typeof answer === "function" ? await answer(url, request) : answer;
			if (body instanceof Response) return body;
			return new Response(JSON.stringify(body), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		},
	});
}

/** The context Astro hands a page at `path`; posted when `form` is given. */
function userPage(
	path: string,
	options: {
		user?: User | null;
		form?: Record<string, string>;
		cookies?: Record<string, string>;
		features?: Partial<Features>;
		params?: Record<string, string>;
	} = {},
) {
	const url = new URL(path, "https://academy.example.com");
	const jar: Record<string, string> = { ...options.cookies };
	let body: FormData | undefined;
	if (options.form) {
		body = new FormData();
		for (const [name, value] of Object.entries(options.form)) body.set(name, value);
	}
	const context = {
		url,
		request: new Request(url, { method: body ? "POST" : "GET", body }),
		params: options.params ?? {},
		locals: {
			config,
			...pageLanguage("en"),
			user: options.user === undefined ? ANN : options.user,
			settings: {
				features: { ...ALL_ON, ...options.features },
				signIn: { emailLink: true, singleSignOn: true },
			},
		},
		cookies: {
			get: (name: string) => (name in jar ? { value: jar[name] } : undefined),
			set: (name: string, value: string) => {
				jar[name] = value;
			},
			delete: (name: string) => {
				delete jar[name];
			},
		},
		redirect: (to: string, status = 302) =>
			new Response(null, { status, headers: { Location: to } }),
		rewrite: (to: string) => new Response(null, { status: 404, headers: { "X-Rewrite": to } }),
	} as unknown as PageContext;
	return { context, jar };
}

const location = (result: { response?: Response }) =>
	result.response?.headers.get("Location") ?? null;

const COURSE = {
	id: "crs_1",
	slug: "sql",
	title: "SQL",
	status: "published",
	tags: ["data"],
	access: "free",
};

beforeEach(() => {
	calls = [];
	configure(config);
	forgetContent();
});

describe("signing in through a company's identity provider", () => {
	it("keeps whether the person manages someone, as every other sign-in does", async () => {
		monopane({
			"POST /sso/token": {
				user: { id: "usr_9", externalId: "sso:ssc_1:9", email: "ann@acme.com", displayName: "Ann" },
				token: "ann.session.token",
			},
			"GET /users/usr_9/reports": list([{ id: "usr_2", displayName: "Bo" }]),
		});
		const sealed = await sealValue(
			"sso",
			{ state: "s1", verifier: "v1", next: "/my-learning" },
			config.sessionSecret,
			600,
		);
		const { context, jar } = userPage("/auth/sso/callback?state=s1&code=c1", {
			user: null,
			cookies: { "__Host-site_sso": sealed },
		});
		const result = await ssoCallbackPage(context);
		expect(location(result)).toBe("/my-learning");
		const session = await readSession(jar["__Host-site_session"], config.sessionSecret);
		expect(session?.user.manager).toBe(true);
		// The token Monopane gave for them is kept with it (#1379).
		expect(session?.token).toBe("ann.session.token");
	});
});

describe("the home page", () => {
	it("searches courses only when paths are off", async () => {
		monopane({
			"GET /courses": list([COURSE]),
			"GET /search": list([{ kind: "course", id: "crs_1", lessons: [] }]),
		});
		await homePage(userPage("/?q=sql", { user: null, features: { paths: false } }).context);
		const search = calls.find((url) => url.pathname.endsWith("/search"));
		expect(search?.searchParams.get("kind")).toBe("course");
	});

	it("asks Monopane nothing for a topic no course has", async () => {
		monopane({ "GET /courses": list([COURSE]), "GET /paths": list([]) });
		const result = await homePage(userPage("/?tag=made-up", { user: null }).context);
		expect(calls.some((url) => url.searchParams.has("tag"))).toBe(false);
		expect(result.data?.tag).toBeNull();
	});

	it("narrows the courses to a topic", async () => {
		monopane({
			"GET /courses": list([COURSE, { ...COURSE, id: "crs_2", slug: "css", tags: ["web"] }]),
		});
		const result = await homePage(userPage("/?tag=web", { user: null }).context);
		expect(result.data?.tag).toBe("web");
		expect(result.data?.courses.map((card) => card.slug)).toEqual(["css"]);
	});
});

describe("redeeming an access code", () => {
	it("for a path while paths are off goes to My learning, not a missing page", async () => {
		monopane({
			"POST /access-codes/redeem": { courseId: null, pathId: "pth_1" },
			"GET /paths": list([{ id: "pth_1", slug: "data", title: "Data", status: "published" }]),
		});
		const result = await redeemPage(
			userPage("/redeem", { form: { code: "ABCD" }, features: { paths: false } }).context,
		);
		expect(location(result)).toBe("/my-learning");
	});
});

describe("a lesson", () => {
	it("never carries a provider's words in its address, where anyone could write them", async () => {
		monopane({
			"GET /courses": list([COURSE]),
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons": list([
				{ id: "lsn_1", title: "One", moduleId: null, position: 0, status: "published" },
			]),
			"GET /users/usr_1/enrollments": list([
				{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" },
			]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([
				{ id: "act_1", type: "provider", title: "Course", position: 0, config: {} },
			]),
			"POST /enrollments/enr_1/activities/act_1/launch": new Response(
				JSON.stringify({
					error: { code: "PROVIDER_REFUSED", details: { providerMessage: "Call 555 0100" } },
				}),
				{ status: 502, headers: { "Content-Type": "application/json" } },
			),
		});
		const { context } = userPage("/courses/sql/lsn_1", {
			form: { activityId: "act_1" },
			params: { slug: "sql", lessonId: "lsn_1" },
		});
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const result = await lessonPage(context);
		warn.mockRestore();
		expect(location(result)).toBe("/courses/sql/lsn_1?problem=refused&activity=act_1#act_1");
	});

	it("opens a lab at its provider, or comes back saying it cannot be shown", async () => {
		const lab = {
			id: "act_1",
			type: "lab",
			title: "Restore it",
			position: 0,
			status: "published",
			config: { mode: "lti", providerId: "lbp_1", launchUrl: "https://labs.example.com/42" },
		};
		const answers = {
			"GET /courses": list([COURSE]),
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons": list([
				{ id: "lsn_1", title: "One", moduleId: null, position: 0, status: "published" },
			]),
			"GET /users/usr_1/enrollments": list([
				{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" },
			]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([lab]),
			"GET /activities": list([{ ...lab, lessonId: "lsn_1" }]),
			"GET /users/usr_1/assignments": list([]),
			"GET /enrollments/enr_1/progress": list([]),
		};
		const open = (launch: unknown) => {
			monopane({ ...answers, "POST /enrollments/enr_1/activities/act_1/launch": launch });
			return lessonPage(
				userPage("/courses/sql/lsn_1", {
					form: { activityId: "act_1" },
					params: { slug: "sql", lessonId: "lsn_1" },
				}).context,
			);
		};
		const url = "https://labs.example.com/login?iss=x";
		expect(location(await open({ url, expiresAt: "2027-01-01T00:00:00Z" }))).toBe(url);
		const refused = new Response(JSON.stringify({ error: { code: "LAB_PROVIDER_NOT_READY" } }), {
			status: 409,
			headers: { "Content-Type": "application/json" },
		});
		expect(location(await open(refused))).toBe(
			"/courses/sql/lsn_1?problem=not-connected&activity=act_1#act_1",
		);

		monopane(answers);
		const page = await lessonPage(
			userPage("/courses/sql/lsn_1?problem=not-connected&activity=act_1", {
				params: { slug: "sql", lessonId: "lsn_1" },
			}).context,
		);
		expect(page.data?.activities).toMatchObject([
			{ type: "lab", opens: true, steps: [], problem: "This lab cannot be shown right now." },
		]);
		// It has no steps to check, so nothing asks where they stand.
		expect(calls.some((call) => call.pathname.endsWith("/checks"))).toBe(false);
	});
});

describe("a course or module that is one SCORM package", () => {
	const lesson = (id: string, moduleId: string | null, position = 0) => ({
		id,
		title: `Lesson ${id}`,
		moduleId,
		position,
		status: "published",
	});
	const activity = (id: string, lessonId: string, type: string) => ({
		id,
		lessonId,
		type,
		title: `Activity ${id}`,
		position: 0,
		config: {},
		status: "published",
	});
	const course = (
		modules: unknown[],
		lessons: unknown[],
		activities: unknown[],
		enrollments: unknown[] = [],
	) => ({
		"GET /courses": list([COURSE]),
		"GET /course-ratings": list([]),
		"GET /courses/crs_1/modules": list(modules),
		"GET /courses/crs_1/lessons": list(lessons),
		"GET /activities": list(activities),
		"GET /users/usr_1/enrollments": list(enrollments),
		"POST /courses/crs_1/enrollments": { id: "enr_1", status: "active" },
		"GET /enrollments/enr_1/progress": list([]),
	});
	const enrol = async () =>
		location(
			await coursePage(userPage("/courses/sql", { form: {}, params: { slug: "sql" } }).context),
		);

	it("starts playing once enrolled in a course of one package", async () => {
		monopane(course([], [lesson("lsn_1", null)], [activity("act_1", "lsn_1", "scorm")]));
		expect(await enrol()).toBe("/courses/sql/lsn_1/play/act_1");
	});

	it("opens the first lesson, the enrolment said there, for anything else", async () => {
		monopane(
			course(
				[],
				[lesson("lsn_1", null)],
				[activity("act_1", "lsn_1", "scorm"), activity("act_2", "lsn_1", "reading")],
			),
		);
		expect(await enrol()).toBe("/courses/sql/lsn_1?enrolled=1");
		forgetContent();
		monopane(
			course(
				[],
				[lesson("lsn_1", null), lesson("lsn_2", null, 1)],
				[activity("act_1", "lsn_1", "scorm")],
			),
		);
		expect(await enrol()).toBe("/courses/sql/lsn_1/play/act_1?enrolled=1");
	});

	it("stays on the course page when already enrolled", async () => {
		monopane(
			course(
				[],
				[lesson("lsn_1", null)],
				[activity("act_1", "lsn_1", "reading")],
				[{ id: "enr_1", courseId: "crs_1", status: "active" }],
			),
		);
		expect(await enrol()).toBe("/courses/sql");
	});

	it("says where someone stands in a course of one package, with no outline or count", async () => {
		const read = (status: string, record: string | null, activities = ONE) => ({
			...course([], [lesson("lsn_1", null)], activities, [
				{
					...ENROLLED[0],
					status,
					progress: {
						completed: record === "completed" ? 1 : 0,
						total: activities.length,
						started: record !== null,
						onlyActivityType: activities.length === 1 ? "scorm" : null,
					},
				},
			]),
			"GET /enrollments/enr_1/progress": list(
				record ? [{ activityId: "act_1", status: record }] : [],
			),
			"GET /paths": list([]),
			"GET /users/usr_1/path-enrollments": list([]),
		});
		const ONE = [activity("act_1", "lsn_1", "scorm")];
		const shown = async () => {
			const params = { slug: "sql" };
			const page = (await coursePage(userPage("/courses/sql", { params }).context)).data;
			const home = (await homePage(userPage("/").context)).data;
			const learning = (await myLearningPage(userPage("/my-learning").context)).data;
			forgetContent();
			return {
				page,
				home,
				item: [...(learning?.inProgress ?? []), ...(learning?.completed ?? [])][0],
			};
		};
		for (const [status, record, standing] of [
			["active", null, "Not started"],
			["active", "in_progress", "In progress"],
			["completed", "completed", "Completed"],
		] as const) {
			monopane(read(status, record));
			const { page, home, item } = await shown();
			expect(page).toMatchObject({
				outline: [],
				course: { standing },
				nextHref: "/courses/sql/lsn_1/play/act_1",
			});
			expect(page?.progress?.started).toBe(record !== null);
			expect(home?.courses[0]?.standing).toBe(standing);
			expect(item).toMatchObject({ course: { standing }, started: record !== null });
			if (status === "active") {
				expect(home?.current).toMatchObject({ standing, started: record !== null });
			}
		}

		// With more in it: the count and the outline, its lesson in progress.
		const two = [...ONE, activity("act_2", "lsn_1", "reading")];
		monopane(read("active", "in_progress", two));
		const { page, home, item } = await shown();
		expect(page?.course.standing).toBeNull();
		expect(page?.progress).toEqual({ done: 0, total: 2, started: true });
		expect(page?.outline[0]?.lessons[0]).toMatchObject({
			status: "started",
			statusLabel: "In progress",
		});
		expect(home?.courses[0]?.standing).toBeNull();
		expect(home?.current).toMatchObject({ standing: null, started: true });
		expect(item).toMatchObject({ course: { standing: null }, started: true });
	});

	it("draws a module of one package as one row with the package's state", async () => {
		monopane({
			...course(
				[
					{
						id: "mod_1",
						title: "Safety basics",
						description: "Ten minutes.",
						position: 0,
						status: "published",
					},
					{ id: "mod_2", title: "Two lessons", position: 1, status: "published" },
				],
				[
					{ ...lesson("lsn_1", "mod_1"), estimatedMinutes: 25 },
					lesson("lsn_2", "mod_2"),
					lesson("lsn_3", "mod_2", 1),
				],
				[
					activity("act_1", "lsn_1", "scorm"),
					activity("act_2", "lsn_2", "scorm"),
					activity("act_3", "lsn_3", "scorm"),
				],
				[{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" }],
			),
			"GET /enrollments/enr_1/progress": list([{ activityId: "act_1", status: "in_progress" }]),
		});
		const result = await coursePage(userPage("/courses/sql", { params: { slug: "sql" } }).context);
		const [single, pair] = result.data?.outline ?? [];
		expect(single).toMatchObject({ moduleTitle: null });
		expect(single?.lessons).toEqual([
			expect.objectContaining({
				title: "Safety basics",
				description: "Ten minutes.",
				href: "/courses/sql/lsn_1/play/act_1",
				status: "started",
				statusLabel: "In progress",
				package: { duration: "25 min" },
			}),
		]);
		// Two lessons: drawn as before.
		expect(pair?.moduleTitle).toBe("Two lessons");
		expect(pair?.lessons.map((row) => row.title)).toEqual(["Lesson lsn_2", "Lesson lsn_3"]);
		expect(pair?.lessons[0]?.package).toBeUndefined();
		// Start goes to the package's player.
		expect(result.data?.nextHref).toBe("/courses/sql/lsn_1/play/act_1");
	});

	it("shows Start or Resume in a mixed lesson, and launches nothing there", async () => {
		const mixed = (record: unknown[]) => ({
			...course([], [lesson("lsn_1", null)], [], ENROLLED),
			[ACTIVITIES]: list([
				activity("act_1", "lsn_1", "scorm"),
				activity("act_2", "lsn_1", "reading"),
			]),
			"GET /enrollments/enr_1/progress": list(record),
		});
		const shown = async () => {
			const params = { slug: "sql", lessonId: "lsn_1" };
			return (await lessonPage(userPage("/courses/sql/lsn_1", { params }).context)).data
				?.activities[0];
		};
		monopane(mixed([]));
		const playHref = "/courses/sql/lsn_1/play/act_1";
		expect(await shown()).toMatchObject({ playHref, started: false, done: false });
		forgetContent();
		monopane(mixed([{ activityId: "act_1", status: "in_progress" }]));
		expect(await shown()).toMatchObject({ playHref, started: true, done: false });
		expect(calls.some((url) => url.pathname.endsWith("/launch"))).toBe(false);
	});

	const ENROLLED = [{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" }];
	const PLAYER = "https://prj-abc--scorm.monopane.dev/runtime/token";
	const ACTIVITIES = "GET /courses/crs_1/lessons/lsn_1/activities";
	const LAUNCH = "POST /enrollments/enr_1/activities/act_1/launch";
	const play = (activityId = "act_1", user?: null) => {
		const asked = userPage(`/courses/sql/lsn_1/play/${activityId}`, {
			params: { slug: "sql", lessonId: "lsn_1", activityId },
			...(user === null ? { user } : {}),
		});
		return playPage(asked.context);
	};

	it("plays on a page of its own, back to the course, or to a lesson that holds more", async () => {
		const only = {
			...course([], [lesson("lsn_1", null)], [], ENROLLED),
			[ACTIVITIES]: list([activity("act_1", "lsn_1", "scorm")]),
		};
		monopane({ ...only, [LAUNCH]: { url: PLAYER } });
		expect((await play()).data).toMatchObject({
			title: "Activity act_1",
			player: PLAYER,
			problem: null,
			back: { href: "/courses/sql", to: "course" },
		});
		forgetContent();
		monopane({
			...only,
			[ACTIVITIES]: list([
				activity("act_1", "lsn_1", "scorm"),
				activity("act_2", "lsn_1", "reading"),
			]),
			[LAUNCH]: { url: PLAYER },
		});
		expect((await play()).data?.back).toEqual({ href: "/courses/sql/lsn_1#act_1", to: "lesson" });
		// Only a package plays there.
		expect((await play("act_2")).response?.status).toBe(404);
	});

	it("launches nothing for someone signed out, not enrolled, or in a lesson not open yet", async () => {
		const lessons = [lesson("lsn_0", null), lesson("lsn_1", null, 1)];
		const read = (enrollments: unknown[]) => ({
			...course([], lessons, [], enrollments),
			[ACTIVITIES]: list([activity("act_1", "lsn_1", "scorm")]),
		});
		monopane(read(ENROLLED));
		expect(location(await play("act_1", null))).toContain("/sign-in?next=");
		forgetContent();
		monopane(read([]));
		expect(location(await play())).toBe("/courses/sql");
		forgetContent();
		monopane({
			...read(ENROLLED),
			"GET /courses": list([{ ...COURSE, sequential: true }]),
			"GET /enrollments/enr_1/lessons": list([
				{ lessonId: "lsn_1", state: "waiting", opensAt: null, waitingFor: "lsn_0" },
			]),
		});
		expect(location(await play())).toBe("/courses/sql/lsn_1");
		expect(calls.some((url) => url.pathname.endsWith("/launch"))).toBe(false);
	});
});

describe("a learning plan", () => {
	/** What the home page reads for a signed-in user. */
	const HOME = {
		"GET /courses": list([COURSE]),
		"GET /users/usr_1/enrollments": list([]),
		"GET /paths": list([]),
		"GET /users/usr_1/path-enrollments": list([]),
		"GET /search": list([]),
		"GET /users/usr_1/learning-suggestions": { data: [{ courseId: "crs_1", reason: "due" }] },
	};
	const step = (over = {}) => ({
		id: "crs_1",
		courseId: "crs_1",
		courseSlug: "sql",
		courseTitle: "SQL",
		lessonId: null,
		lessonTitle: null,
		language: null,
		why: "Starts at the start.",
		estimatedMinutes: 30,
		needsPurchase: false,
		status: "todo",
		...over,
	});
	const PLAN = {
		id: "pln_1",
		goal: "Tables",
		steps: [step(), step({ id: "lsn_1", lessonId: "lsn_1", lessonTitle: "Joins" })],
		saved: false,
		shared: false,
		own: true,
	};
	const asksSuggestions = () => calls.some((url) => url.pathname.endsWith("/learning-suggestions"));
	const at = (options = {}) =>
		userPage("/my-learning/plans/pln_1", { params: { id: "pln_1" }, ...options });

	it("is offered on the home page, with the site's own courses to tap", async () => {
		monopane(HOME);
		const shown = await homePage(userPage("/").context);
		expect(shown.data?.plan).toEqual({
			suggestions: [{ title: COURSE.title, lang: null, label: "Due" }],
		});
	});

	it("is still asked with nothing left to tap", async () => {
		monopane({ ...HOME, "GET /users/usr_1/learning-suggestions": { data: [] } });
		expect((await homePage(userPage("/").context)).data?.plan).toEqual({ suggestions: [] });
	});

	it("invites someone a plan was shared with to make one, only where they can", async () => {
		const shared = { ...HOME, "GET /users/usr_1/learning-plans/pln_1": { ...PLAN, own: false } };
		const { "GET /users/usr_1/learning-suggestions": _, ...off } = shared;
		monopane(shared);
		expect((await planPage(at().context)).data).toMatchObject({ own: false, mayMakeOwn: true });
		const { context } = at({ features: { catalog: false } });
		expect((await planPage(context)).data?.mayMakeOwn).toBe(false);
		monopane(off);
		expect((await planPage(at().context)).data?.mayMakeOwn).toBe(false);
	});

	it("is not offered while the tutor is off, nor asked about where it has no place", async () => {
		const { "GET /users/usr_1/learning-suggestions": _, ...off } = HOME;
		monopane(off);
		expect((await homePage(userPage("/").context)).data?.plan).toBeNull();
		expect(asksSuggestions()).toBe(true);
		for (const { context } of [
			userPage("/", { user: null }),
			userPage("/", { features: { catalog: false } }),
			userPage("/?q=sql"),
		]) {
			monopane(HOME);
			calls.length = 0;
			expect((await homePage(context)).data?.plan).toBeNull();
			expect(asksSuggestions()).toBe(false);
		}
	});

	it("asks the question back, then goes to the plan, what they wrote never in an address", async () => {
		const sent: unknown[] = [];
		const answers = [
			{ plan: null, question: "familiarity", closest: [] },
			{ plan: PLAN, question: null, closest: [] },
		];
		monopane({
			...HOME,
			"POST /users/usr_1/learning-plans": async (_url: URL, request: Request) => {
				sent.push(await request.json());
				return answers.shift();
			},
		});
		const ask = (form: Record<string, string>) =>
			newPlanPage(userPage("/my-learning/plans/new", { form }).context);
		expect((await ask({ goal: " Tables " })).data).toMatchObject({
			goal: "Tables",
			question: true,
		});
		expect(location(await ask({ goal: "Tables", familiarity: "basics" }))).toBe(
			"/my-learning/plans/pln_1",
		);
		expect(sent).toEqual([{ goal: "Tables" }, { goal: "Tables", familiarity: "basics" }]);
		// Nor is one made where the site does not show its catalogue.
		const { context } = userPage("/my-learning/plans/new", {
			form: { goal: "Tables" },
			features: { catalog: false },
		});
		expect(location(await newPlanPage(context))).toBe("/");
		expect(sent).toHaveLength(2);
		// Opened by its address, or sent empty: back to the box.
		expect(location(await newPlanPage(userPage("/my-learning/plans/new").context))).toBe("/#learn");
	});

	it("shows the closest courses, or why none was made, with the words kept", async () => {
		const ask = (answer: unknown) => {
			monopane({ ...HOME, "POST /users/usr_1/learning-plans": answer });
			const form = { suggested: "Welding" };
			return newPlanPage(userPage("/my-learning/plans/new", { form }).context);
		};
		const none = await ask({
			plan: null,
			question: null,
			closest: [step({ needsPurchase: true })],
		});
		expect(none.data).toMatchObject({
			goal: "Welding",
			question: false,
			error: null,
			closest: [{ href: "/courses/sql", meta: "30 min · Paid course" }],
		});
		const spent = await ask(
			Response.json({ error: { code: "AI_BUDGET_REACHED", message: "" } }, { status: 409 }),
		);
		expect(spent.data?.error).toMatch(/^This month's allowance for plans is used up/);
	});

	it("links each step to where they go on, and to the course while they are not enrolled", async () => {
		monopane({ ...HOME, "GET /users/usr_1/learning-plans/pln_1": PLAN });
		const before = (await planPage(at().context)).data;
		expect(before?.steps.map((one) => one.href)).toEqual(["/courses/sql", "/courses/sql"]);
		expect(before).toMatchObject({ progress: "0 of 2 steps done", saved: false, shareLink: null });
		const steps = [step({ status: "done" }), step({ ...PLAN.steps[1], status: "started" })];
		monopane({
			...HOME,
			"GET /users/usr_1/enrollments": list([
				{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" },
			]),
			"GET /users/usr_1/learning-plans/pln_1": { ...PLAN, steps, shared: true, saved: true },
		});
		const after = (await planPage(at().context)).data;
		expect(after?.steps.map((one) => one.href)).toEqual(["/courses/sql", "/courses/sql/lsn_1"]);
		expect(after).toMatchObject({
			progress: "1 of 2 steps done",
			next: { href: "/courses/sql/lsn_1", started: true },
		});
		expect(after?.shareLink).toMatch(/^https?:.*\/my-learning\/plans\/pln_1$/);
	});

	it("saves, shares and shortens it, and goes to My learning once deleted", async () => {
		const sent: unknown[] = [];
		monopane({
			"PATCH /users/usr_1/learning-plans/pln_1": async (_url: URL, request: Request) => {
				sent.push(await request.json());
				return PLAN;
			},
			"DELETE /users/usr_1/learning-plans/pln_1": new Response(null, { status: 204 }),
		});
		for (const form of [
			{ do: "save" },
			{ do: "share", shared: "yes" },
			{ do: "share", shared: "no" },
			{ do: "remove", step: "lsn_1" },
		]) {
			expect(location(await planPage(at({ form }).context))).toBe("/my-learning/plans/pln_1");
		}
		expect(sent).toEqual([
			{ saved: true },
			{ shared: true },
			{ shared: false },
			{ removeSteps: ["lsn_1"] },
		]);
		expect(location(await planPage(at({ form: { do: "delete" } }).context))).toBe("/my-learning");
	});
});

describe("the tutor", () => {
	const LESSON = {
		"GET /courses": list([COURSE]),
		"GET /courses/crs_1/modules": list([]),
		"GET /courses/crs_1/lessons": list([
			{ id: "lsn_1", title: "One", moduleId: null, position: 0, status: "published" },
		]),
		"GET /users/usr_1/enrollments": list([
			{ id: "enr_1", courseId: "crs_1", userId: "usr_1", status: "active" },
		]),
		"GET /courses/crs_1/lessons/lsn_1/activities": list([]),
		"GET /enrollments/enr_1/progress": list([]),
		"GET /activities": list([]),
	};
	it("asks from a lesson, and goes back to the answer", async () => {
		let sent: unknown = null;
		monopane({
			...LESSON,
			"POST /users/usr_1/tutor/messages": async (_url: URL, request: Request) => {
				sent = await request.json();
				return {};
			},
		});
		const { context } = userPage("/courses/sql/lsn_1", {
			form: {
				do: "tutor-ask",
				about: "lesson",
				body: "Explain it more simply",
				conversationId: "tuc_1",
			},
			params: { slug: "sql", lessonId: "lsn_1" },
		});
		const result = await lessonPage(context);
		expect(sent).toEqual({
			message: "Explain it more simply",
			conversationId: "tuc_1",
			courseId: "crs_1",
			lessonId: "lsn_1",
		});
		expect(location(result)).toBe("/courses/sql/lsn_1?tutor=last#tutor");
	});

	it("comes closed with a lesson, and suggests questions only once asked", async () => {
		const suggested = { suggestions: ["What does a join do?"], hasText: true };
		monopane({
			...LESSON,
			"GET /users/usr_1/tutor/conversations": { data: [] },
			"POST /users/usr_1/tutor/suggestions": suggested,
		});
		const params = { slug: "sql", lessonId: "lsn_1" };
		const shown = await lessonPage(userPage("/courses/sql/lsn_1", { params }).context);
		expect(shown.data?.tutor?.panel).toMatchObject({ open: false, offers: null });
		// The lesson itself waits for nothing more than before.
		expect(calls.some((url) => url.pathname.endsWith("/tutor/suggestions"))).toBe(false);
		const asked = userPage("/courses/sql/lsn_1", { params, form: { do: "tutor-suggest" } });
		const reply = (await lessonPage(asked.context)).response;
		expect(await reply?.json()).toEqual({ ...suggested, error: null });
	});

	it("says in plain words why a question was not answered, and keeps it", async () => {
		monopane({
			...LESSON,
			"GET /users/usr_1/tutor/conversations": { data: [] },
			"POST /users/usr_1/tutor/messages": new Response(
				JSON.stringify({ error: { code: "AI_BUDGET_REACHED", message: "spent" } }),
				{ status: 409, headers: { "Content-Type": "application/json" } },
			),
		});
		const { context } = userPage("/courses/sql/lsn_1", {
			form: { do: "tutor-ask", body: "What is a join?" },
			params: { slug: "sql", lessonId: "lsn_1" },
		});
		const result = await lessonPage(context);
		expect(result.data?.tutor).toMatchObject({
			error: "The tutor has used this month's allowance. Ask again next month, or ask our team.",
			typed: "What is a join?",
		});
	});
});

describe("a sign-in link to a connection", () => {
	const link = "/sign-in?connection=ssc_gone12345";
	// The email-link adapter, which is the one that offers company sign-in.
	const signedOut = () => {
		const { context } = userPage(link, { user: null });
		context.locals.config = { ...config, emailVia: "monopane" } as Config;
		return context;
	};

	it("says the link is not known when no connection serves it", async () => {
		monopane({
			"POST /sso/start": new Response(
				JSON.stringify({
					error: { code: "SSO_CONNECTION_UNAVAILABLE", message: "No such connection" },
				}),
				{ status: 400, headers: { "Content-Type": "application/json" } },
			),
		});
		const result = await signInPage(signedOut());
		expect(result.data?.error).toBe("This sign-in link is not one this site knows. Sign in below.");
	});

	it("still says to try again when Monopane answers an error", async () => {
		monopane({});
		const result = await signInPage(signedOut());
		expect(result.data?.error).toContain("Try again in a few minutes");
	});
});

describe("the sign-in form when the email is refused (#1026)", () => {
	const posted = (signIn: Record<string, unknown>) => {
		const { context } = userPage("/sign-in", {
			user: null,
			form: { name: "Bo", email: "bo@acme.com" },
		});
		context.locals.config = { ...config, emailVia: "monopane" } as Config;
		context.locals.settings.signIn = { emailLink: true, singleSignOn: false, ...signIn } as never;
		return context;
	};
	let asked = 0;
	/** What Monopane answers when asked for the sign-in email. */
	let refusal = { code: "EMAIL_LIMIT", status: 429 };
	let body: Record<string, unknown> = {};
	beforeEach(() => {
		asked = 0;
		refusal = { code: "EMAIL_LIMIT", status: 429 };
		vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
			asked += 1;
			body = JSON.parse(String(init.body));
			return Response.json({ error: { code: refusal.code } }, { status: refusal.status });
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it("says when to try again, never that the link was sent", async () => {
		const result = await signInPage(posted({}));
		expect(asked).toBe(1);
		expect(result.data?.linkSent).toBe(false);
		expect(result.data?.error).toBe(
			"Too many sign-in emails were sent to this address in the last hour. Try again in an hour.",
		);
	});

	it("under invited, answers a refused known address as it answers an unknown one", async () => {
		const known = await signInPage(posted({ access: "invited" }));
		expect(asked).toBe(1);
		// Monopane is told to send only to someone it knows, and says it does not.
		expect(body.knownOnly).toBe(true);
		refusal = { code: "NOT_INVITED", status: 403 };
		const unknown = await signInPage(posted({ access: "invited" }));
		expect(asked).toBe(2);
		expect(known.data).toEqual(unknown.data);
		expect(known.data).toMatchObject({ linkSent: true, invited: true, error: "" });
	});
});

it("says so on the form when Monopane does not take the site's word (#1379)", async () => {
	client.setConfig({
		fetch: async () => Response.json({ error: { code: "OWN_SIGN_IN_OFF" } }, { status: 403 }),
	});
	const { context, jar } = userPage("/sign-in", {
		user: null,
		form: { name: "Bo", email: "bo@acme.com" },
	});
	context.locals.config = { ...config, authMode: "demo" } as Config;
	const { data } = await signInPage(context);
	expect(data?.error).toContain("not available right now");
	expect(jar["__Host-site_session"]).toBeUndefined();
});

describe("the link Monopane emailed (#1379)", () => {
	const TOKEN = "a".repeat(64);
	let sent: unknown = null;
	const open = (answer: () => Response, form: Record<string, string>) => {
		client.setConfig({
			fetch: async (input: RequestInfo | URL) => {
				const request = input as Request;
				if (new URL(request.url).pathname.endsWith("/sign-ins")) {
					sent = await request.json();
					return answer();
				}
				return Response.json(list([]));
			},
		});
		const { context, jar } = userPage("/auth/verify", { user: null, form });
		context.locals.config = { ...config, authMode: "magic-link", emailVia: "monopane" } as Config;
		return { page: verifyLinkPage(context), jar };
	};
	beforeEach(() => {
		sent = null;
		const bo = { email: "bo@acme.com", name: "Bo", next: "/", expires: Date.now() + 60_000 };
		const links = env as unknown as { MAGIC_LINKS: unknown };
		links.MAGIC_LINKS = {
			get: async () => JSON.stringify(bo),
			put: async () => {},
			delete: async () => {},
		};
	});

	it("is signed in with the proof it carries, and the person's token kept", async () => {
		const user = { id: "usr_bo", language: "en" };
		const { page, jar } = open(() => Response.json({ user, token: "bo.token" }), {
			token: TOKEN,
			ticket: "the-ticket",
		});
		expect(location(await page)).toBe("/");
		expect(sent).toEqual({ ticket: "the-ticket", displayName: "Bo" });
		const session = await readSession(jar["__Host-site_session"], config.sessionSecret);
		expect(session).toMatchObject({ token: "bo.token", user: { userId: "usr_bo" } });
	});

	it("is a link that did not work when Monopane refuses it", async () => {
		const refused = () => Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 });
		// Emailed before Monopane added its proof: the site's word is not enough.
		const { page, jar } = open(refused, { token: TOKEN });
		expect((await page).data).toMatchObject({ failed: true });
		expect(jar["__Host-site_session"]).toBeUndefined();
	});
});
