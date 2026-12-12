import { expect, it, vi } from "vitest";

const SECRET = "x".repeat(40);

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

/** What Monopane answers: one course with one lesson of one reading, and a person enrolled in it. */
const ANSWERS: Record<string, unknown[]> = {
	courses: [{ id: "crs_1", slug: "safety", title: "Safety", tags: [] }],
	"courses/crs_1/lessons": [{ id: "lsn_1", title: "Start", position: 0, moduleId: null }],
	"courses/crs_1/lessons/lsn_1/activities": [
		{ id: "act_1", lessonId: "lsn_1", type: "reading", position: 0, config: { body: "Read." } },
	],
	activities: [{ id: "act_1", lessonId: "lsn_1", type: "reading", position: 0 }],
	"users/usr_1/enrollments": [{ id: "enr_1", courseId: "crs_1", status: "active" }],
};

/**
 * A copy of the site that has just started has nothing kept, and each round
 * of reads is a wait for the visitor: what every page needs is asked for in
 * one round, before any of it is answered, and so is what the home page
 * needs. A course's page finds its course in that round's list; a lesson's
 * waits again only for what depends on an answer.
 */
it.each([
	["/sign-in", false, [["api-keys/current", "branding", "courses"]]],
	["/", false, [["api-keys/current", "branding", "course-ratings", "courses", "paths"]]],
	[
		"/courses/safety",
		false,
		[
			["api-keys/current", "branding", "courses"],
			["course-ratings", "courses/crs_1/lessons", "courses/crs_1/modules", "offers"],
		],
	],
	[
		"/courses/safety/lsn_1",
		true,
		[
			["api-keys/current", "branding", "courses", "points-settings"],
			[
				"activities",
				"courses/crs_1/lessons",
				"courses/crs_1/lessons/lsn_1/activities",
				"courses/crs_1/modules",
				"users/usr_1/enrollments",
			],
			["enrollments/enr_1/progress"],
			["users/usr_1/tutor/conversations"],
		],
	],
])("asks for what %s needs in as few rounds as it can", async (path, signedIn, rounds) => {
	// A copy of the site that has just started.
	vi.resetModules();
	const { client } = await import("@monopane/sdk");
	const { onRequest } = await import("../../src/middleware");
	const { homePage, coursePage, lessonPage } = await import("../../src/lib/pages");
	const { sealSession, sessionCookieName } = await import("../../src/lib/session");
	const waiting: { read: string; answer: () => void }[] = [];
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const url = new URL(input instanceof Request ? input.url : String(input));
			const read = url.pathname.replace("/projects/prj_reads/", "");
			await new Promise<void>((answer) => waiting.push({ read, answer }));
			return Response.json(
				read === "api-keys/current"
					? { scopes: ["*"] }
					: { data: ANSWERS[read] ?? [], nextCursor: null, hasMore: false },
			);
		},
	});
	const url = new URL("https://academy.example.test");
	url.pathname = path;
	const [, , slug, lessonId] = path.split("/");
	const user = { id: "ada", name: "Ada", email: "ada@example.test", userId: "usr_1" };
	const session = signedIn ? { value: await sealSession(user, SECRET) } : undefined;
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
	expect(asked).toEqual(rounds);
});
