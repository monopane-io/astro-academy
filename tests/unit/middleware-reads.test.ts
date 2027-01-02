import { expect, it, vi } from "vitest";

const SECRET = "x".repeat(40);
const TOKEN = "the.persons.token";
const KEY = "mpk_live_reads";

vi.mock("astro:middleware", () => ({ defineMiddleware: (handle: unknown) => handle }));
vi.mock("cloudflare:workers", () => ({
	env: {
		MONOPANE_API_KEY: "mpk_live_reads",
		MONOPANE_PROJECT_ID: "prj_reads",
		MONOPANE_API_URL: "https://api.example.test",
		SESSION_SECRET: SECRET,
	},
	waitUntil: () => {},
}));

/**
 * What Monopane answers. A course with a lesson of one reading and a lesson
 * of a package and a practice task, completed by the person; and a course taken in
 * order, with a discussion, whose lesson is a quiz, which they are taking.
 */
const ACTIVITIES = [
	{ id: "act_1", lessonId: "lsn_1", type: "reading", position: 0, config: { body: "Read." } },
	{ id: "act_2", lessonId: "lsn_2", type: "scorm", position: 0, config: {} },
	{ id: "act_3", lessonId: "lsn_2", type: "practice", position: 1, config: {} },
	{ id: "act_4", lessonId: "lsn_3", type: "quiz", position: 0, config: { questions: [] } },
];
const ANSWERS: Record<string, unknown[]> = {
	courses: [
		{ id: "crs_1", slug: "safety", title: "Safety", tags: [] },
		{
			id: "crs_2",
			slug: "ordered",
			title: "Ordered",
			tags: [],
			sequential: true,
			discussion: "open",
		},
	],
	"courses/crs_1/lessons": [
		{ id: "lsn_1", title: "Start", position: 0, moduleId: null },
		{ id: "lsn_2", title: "Practice", position: 1, moduleId: null },
	],
	"courses/crs_2/lessons": [{ id: "lsn_3", title: "Check", position: 0, moduleId: null }],
	"courses/crs_1/lessons/lsn_1/activities": ACTIVITIES.slice(0, 1),
	"courses/crs_1/lessons/lsn_2/activities": ACTIVITIES.slice(1, 3),
	"courses/crs_2/lessons/lsn_3/activities": ACTIVITIES.slice(3),
	activities: ACTIVITIES,
	"users/usr_1/enrollments": [
		{ id: "enr_1", courseId: "crs_1", status: "completed", updatedAt: "2026-01-01T00:00:00Z" },
		{ id: "enr_2", courseId: "crs_2", status: "active", updatedAt: "2026-01-02T00:00:00Z" },
	],
};
/**
 * What every signed-in page asks for first; once its course is found there, a
 * lesson's page has what it asks first about its user, beside the rest.
 */
const FIRST = ["api-keys/current", "branding", "courses", "points-settings"];
const FOR_EVERYONE =
	/^(api-keys\/current|branding|course-ratings|points-settings|offers|paths|activities|courses(\/.*)?)$/;
const ABOUT_USER = ["users/usr_1/enrollments", "users/usr_1/tutor/conversations"];
const lessonReads = (course: string, lesson: string) => [
	"activities",
	`courses/${course}/lessons`,
	`courses/${course}/lessons/${lesson}/activities`,
	`courses/${course}/modules`,
	"users/usr_1/assignments",
	...ABOUT_USER,
];

/**
 * A copy of the site that has just started has nothing kept, and each round
 * of reads is a wait for the visitor: what every page needs is asked for in
 * one round, before any of it is answered, and so is what the home page
 * needs. A course's page finds its course in that round's list; a lesson's
 * has its user's enrollment, with its progress, and tutor asked for beside its
 * content, and waits again only for what needs the enrollment, and once more
 * for a quiz's attempt in a course that holds lessons back.
 * My learning and the course to continue on the home page wait once for
 * what needs the enrollments.
 */
it.each([
	["/sign-in", false, [["api-keys/current", "branding", "courses"]]],
	["/", false, [["api-keys/current", "branding", "course-ratings", "courses", "paths"]]],
	[
		"/courses/safety",
		false,
		[
			["api-keys/current", "branding", "courses"],
			["activities", "course-ratings", "courses/crs_1/lessons", "courses/crs_1/modules", "offers"],
		],
	],
	["/courses/safety/lsn_1", true, [FIRST, lessonReads("crs_1", "lsn_1")]],
	[
		"/courses/safety/lsn_2",
		true,
		[FIRST, lessonReads("crs_1", "lsn_2"), ["enrollments/enr_1/activities/act_3/assessments"]],
	],
	[
		"/courses/ordered/lsn_3",
		true,
		[
			FIRST,
			lessonReads("crs_2", "lsn_3"),
			["enrollments/enr_2/discussion-posts", "enrollments/enr_2/lessons"],
			["enrollments/enr_2/activities/act_4/attempts"],
		],
	],
	[
		"/my-learning",
		true,
		[
			FIRST,
			[
				"access-codes",
				"dispatches",
				"hand-ins",
				"hand-ins",
				"hand-ins",
				"paths",
				"users/usr_1/assignments",
				"users/usr_1/certifications",
				"users/usr_1/dispatch-links",
				"users/usr_1/enrollments",
				"users/usr_1/learning-plans",
				"users/usr_1/live-sessions",
				"users/usr_1/path-enrollments",
				"users/usr_1/refreshers",
				"users/usr_1/reports",
			],
			["users/usr_1/discussion-replies", "users/usr_1/discussion-settings"],
		],
	],
	// The home page of someone part-way through the course taken in order: its
	// outline is new to this copy, so when its lessons open waits for that alone.
	[
		"/",
		true,
		[
			["api-keys/current", "branding", "course-ratings", "courses", "paths", "points-settings"],
			[
				"users/usr_1/assignments",
				"users/usr_1/enrollments",
				"users/usr_1/learning-suggestions",
				"users/usr_1/path-enrollments",
			],
			[
				"activities",
				"courses/crs_2/lessons",
				"courses/crs_2/modules",
				"enrollments/enr_2/progress",
			],
			["enrollments/enr_2/lessons"],
		],
	],
])("asks for what %s needs in as few rounds as it can", async (path, signedIn, rounds) => {
	// A copy of the site that has just started.
	vi.resetModules();
	expect(await roundsOf(path, signedIn)).toEqual(rounds);
});

/**
 * A copy that has shown the lesson before keeps its content, but the look
 * only a few seconds: a click later than that waits for the look, and what
 * the page asks first about its user is asked for beside it, not after it.
 */
it("asks for a lesson's user reads beside the look on a copy that has shown it", async () => {
	vi.resetModules();
	await roundsOf("/courses/safety/lsn_1", true);
	const now = Date.now();
	const clock = vi.spyOn(Date, "now").mockImplementation(() => now + 6000);
	try {
		expect(await roundsOf("/courses/safety/lsn_1", true)).toEqual([
			["branding", ...ABOUT_USER],
			["users/usr_1/assignments"],
		]);
	} finally {
		clock.mockRestore();
	}
});

/** The reads one request for `path` waits for, round by round. */
async function roundsOf(path: string, signedIn: boolean): Promise<string[][]> {
	const { client } = await import("@monopane/sdk");
	const { onRequest } = await import("../../src/middleware");
	const { homePage, coursePage, lessonPage, myLearningPage } = await import("../../src/lib/pages");
	const { sealSession, sessionCookieName } = await import("../../src/lib/session");
	const waiting: { read: string; answer: () => void }[] = [];
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const url = new URL((input as Request).url);
			const read = url.pathname.replace("/projects/prj_reads/", "");
			// The site's key reads what is the same for everyone, and nothing about anyone.
			const as = (input as Request).headers.get("Authorization")?.replace("Bearer ", "");
			expect(as, read).toBe(FOR_EVERYONE.test(read) ? KEY : TOKEN);
			await new Promise<void>((answer) => waiting.push({ read, answer }));
			if (read === "api-keys/current") return Response.json({ scopes: ["*"] });
			let data = ANSWERS[read] ?? [];
			// One course's enrollments come with their progress records.
			const courseId = url.searchParams.get("courseId");
			if (read === "users/usr_1/enrollments" && courseId) {
				data = (data as { courseId: string }[])
					.filter((enrollment) => enrollment.courseId === courseId)
					.map((enrollment) => ({ ...enrollment, progressRecords: [] }));
			}
			return Response.json({ data, nextCursor: null, hasMore: false });
		},
	});
	const url = new URL("https://academy.example.test");
	url.pathname = path;
	const [, , slug, lessonId] = path.split("/");
	const user = { id: "ada", name: "Ada", email: "ada@example.test", userId: "usr_1" };
	const session = signedIn ? { value: await sealSession(user, TOKEN, SECRET) } : undefined;
	const context = {
		url,
		request: new Request(url),
		params: { slug, lessonId },
		cookies: {
			get: (name: string) => (name === sessionCookieName(url) ? session : undefined),
			headers: () => [].values(),
		},
		locals: {},
		redirect: (to: string) => new Response(to, { status: 302 }),
	} as never;
	let replied = false;
	const reply = Promise.resolve(
		onRequest(context, async () => {
			if (path === "/") await homePage(context);
			if (path === "/my-learning") await myLearningPage(context);
			// A page that answers itself (not found, a redirect) is not the page.
			const shown = lessonId ? await lessonPage(context) : slug ? await coursePage(context) : null;
			return shown?.response ?? new Response("the page");
		}),
	).finally(() => {
		replied = true;
	});
	const asked: string[][] = [];
	while (!replied) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		const round = waiting.splice(0);
		if (round.length > 0) asked.push(round.map(({ read }) => read).sort());
		for (const { answer } of round) answer();
	}
	expect(await ((await reply) as Response).text()).toBe("the page");
	return asked;
}

/**
 * Someone deactivated a moment ago, whose session was checked with Monopane
 * before that: their token is refused as the page is made, and they are told
 * so in place of a broken page (#1379).
 */
it("signs out someone Monopane refuses while their page is made", async () => {
	vi.resetModules();
	const { client } = await import("@monopane/sdk");
	const { onRequest } = await import("../../src/middleware");
	const { myLearningPage } = await import("../../src/lib/pages");
	const { sealSession, sessionCookieName } = await import("../../src/lib/session");
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const { headers, url } = input as Request;
			if (headers.get("Authorization") === `Bearer ${TOKEN}`) {
				return Response.json({ error: { code: "USER_DEACTIVATED", message: "" } }, { status: 401 });
			}
			if (url.endsWith("/api-keys/current")) return Response.json({ scopes: ["*"] });
			return Response.json({ data: [], nextCursor: null, hasMore: false });
		},
	});
	const url = new URL("https://academy.example.test/my-learning");
	const user = { id: "ada", name: "Ada", email: "ada@example.test", userId: "usr_1" };
	const session = await sealSession(user, TOKEN, SECRET);
	const deleted: string[] = [];
	const context = {
		url,
		request: new Request(url),
		params: {},
		cookies: {
			get: (name: string) => (name === sessionCookieName(url) ? { value: session } : undefined),
			delete: (name: string) => deleted.push(name),
			headers: () => [].values(),
		},
		locals: {},
		redirect: (to: string) => new Response(to, { status: 302 }),
	} as never;
	const reply = (await onRequest(context, async () => {
		await myLearningPage(context);
		return new Response("the page");
	})) as Response;
	expect(reply.status).toBe(303);
	expect(reply.headers.get("Location")).toBe("/signed-out?ended");
	expect(deleted).toContain(sessionCookieName(url));
});
