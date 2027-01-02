import { client } from "@monopane/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configure, forgetContent } from "../../src/lib/monopane";
import {
	type PageContext,
	continuePage,
	homePage,
	myLearningPage,
	pathCompletePage,
	pathPage,
} from "../../src/lib/pages";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/**
 * My learning makes as many requests to Monopane for many courses as for
 * one: a Worker may make only so many while it answers a page (50 on
 * Cloudflare's free plan). The next lesson is worked out by
 * `/courses/<slug>/continue`, for the one course followed.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => {
	vi.unstubAllGlobals();
	forgetContent();
});

const MANY = 30;
const LESSONS = 15;

/** A page for a signed-in user, not an admin. */
function userPage(path: string, params: Record<string, string> = {}): PageContext {
	const context = adminPage(path, { params });
	const locals = context.locals as unknown as Record<string, unknown>;
	locals.admin = null;
	locals.user = { userId: "usr_ann", email: "ann@acme.com", name: "Ann" };
	locals.settings = { features: { paths: false }, signIn: { emailLink: false } };
	configure(context.locals.config);
	// The site's own client sends a Request; the harness reads a URL.
	client.setConfig({
		fetch: (request) => {
			const { url, method } = request as Request;
			return fetch(url, { method });
		},
	});
	return context;
}

const course = (i: number) => ({
	id: `crs_${i}`,
	title: `Course ${i}`,
	slug: `course-${i}`,
	status: "published",
	tags: [],
});

describe("My learning", () => {
	it("reads every course's progress with the enrollments", async () => {
		const enrollments = Array.from({ length: MANY }, (_, i) => ({
			id: `enr_${i}`,
			courseId: `crs_${i}`,
			status: "active",
			enrolledAt: "2026-12-01T00:00:00Z",
			completedAt: null,
			progress: { completed: i % 3, total: 6 },
		}));
		const calls = monopane({
			"GET /users/usr_ann/enrollments": list(enrollments),
			"GET /courses": list(enrollments.map((_, i) => course(i))),
		});
		const result = await myLearningPage(userPage("/my-learning"));
		const items = result.data?.inProgress ?? [];
		expect(items).toHaveLength(MANY);
		expect(items[1]).toMatchObject({
			progress: { done: 1, total: 6 },
			started: true,
			nextHref: "/courses/course-1/continue",
		});
		expect(items[0]?.started).toBe(false);
		expect(calls.find((call) => call.path.endsWith("/enrollments"))?.query.get("include")).toBe(
			"progress",
		);
		expect(calls.length).toBeLessThan(14);
	});

	it("says what waits on the person, and Continue once anything was handed in", async () => {
		const enrollments = [0, 1].map((i) => ({
			id: `enr_${i}`,
			courseId: `crs_${i}`,
			status: "active",
			enrolledAt: "2026-12-01T00:00:00Z",
			completedAt: null,
			progress: { completed: 0, total: 1 },
		}));
		const handIn = (status: string, note: string | null) => ({
			enrollmentId: "enr_0",
			status,
			result: note ? { passed: false, score: null, headline: null, note } : null,
		});
		monopane({
			"GET /users/usr_ann/enrollments": list(enrollments),
			"GET /courses": list(enrollments.map((_, i) => course(i))),
			"GET /hand-ins": list([handIn("not_passed", "Add a source.")]),
		});
		const items = (await myLearningPage(userPage("/my-learning"))).data?.inProgress ?? [];
		expect(items[0]?.waiting?.label).toBe("Feedback to read");
		expect(items[0]?.started).toBe(true);
		expect(items[1]?.waiting).toBeNull();
		expect(items[1]?.started).toBe(false);
	});

	it("asks to rate a completed course whose survey is not answered, with no read of its own", async () => {
		const surveys = [{ asked: true, answered: false }, { asked: true, answered: true }, undefined];
		const calls = monopane({
			"GET /users/usr_ann/enrollments": list(
				surveys.map((survey, i) => ({
					id: `enr_${i}`,
					courseId: `crs_${i}`,
					status: "completed",
					enrolledAt: "2026-12-01T00:00:00Z",
					completedAt: "2026-12-02T00:00:00Z",
					survey,
				})),
			),
			"GET /courses": list(surveys.map((_, i) => course(i))),
		});
		const items = (await myLearningPage(userPage("/my-learning"))).data?.completed ?? [];
		expect(items.map((item) => item.rateHref)).toEqual([
			"/courses/course-0/complete#survey",
			null,
			null,
		]);
		expect(calls.some((call) => call.path.endsWith("/survey"))).toBe(false);
	});

	it("Continue goes to the first lesson with something left to do", async () => {
		const lessons = Array.from({ length: LESSONS }, (_, i) => ({
			id: `lsn_${i}`,
			title: `Lesson ${i}`,
			status: "published",
			moduleId: null,
			position: i,
		}));
		const answers: Record<string, unknown> = {
			"GET /courses": list([course(1)]),
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons": list(lessons),
			"GET /users/usr_ann/enrollments": list([
				{ id: "enr_1", courseId: "crs_1", status: "active", enrolledAt: "2026-12-01T00:00:00Z" },
			]),
			"GET /enrollments/enr_1/progress": list(
				["lsn_0", "lsn_1"].map((id) => ({ activityId: `act_${id}`, status: "completed" })),
			),
			"GET /activities": list(
				lessons.map((lesson) => ({ id: `act_${lesson.id}`, lessonId: lesson.id })),
			),
		};
		monopane(answers);
		const result = await continuePage(userPage("/courses/course-1/continue", { slug: "course-1" }));
		expect(location(result)).toBe("/courses/course-1/lsn_2");
	});

	it("Continue without an enrollment goes to the course", async () => {
		monopane({
			"GET /courses": list([course(1)]),
			"GET /users/usr_ann/enrollments": list([]),
		});
		const result = await continuePage(userPage("/courses/course-1/continue", { slug: "course-1" }));
		expect(location(result)).toBe("/courses/course-1");
	});
});

describe("required training", () => {
	const path = {
		id: "pth_1",
		title: "Safety",
		slug: "safety",
		status: "published",
		sequential: false,
		courses: [],
		tags: [],
	};
	const assignment = (over: Record<string, unknown>) => ({
		id: "asg_1",
		courseId: null,
		pathId: null,
		kind: "initial",
		state: "overdue",
		dueAt: "2026-12-01T00:00:00Z",
		...over,
	});
	const answers = (assignments: unknown) => ({
		"GET /users/usr_ann/enrollments": list([
			{
				id: "enr_1",
				courseId: "crs_1",
				status: "active",
				enrolledAt: "2026-11-01T00:00:00Z",
				completedAt: null,
				progress: { completed: 0, total: 1 },
			},
		]),
		"GET /courses": list([course(1)]),
		"GET /users/usr_ann/assignments": assignments,
		"GET /paths": list([path]),
		"GET /paths/safety": path,
		"GET /users/usr_ann/path-enrollments": list([]),
	});
	const requiredPath = list([assignment({ pathId: "pth_1" })]);
	const withPaths = (paths: boolean, signedIn = true) => {
		const context = userPage("/my-learning", { slug: "safety" });
		const locals = context.locals as unknown as Record<string, unknown>;
		locals.settings = { features: { paths }, signIn: { emailLink: false } };
		if (!signedIn) locals.user = null;
		return context;
	};

	it("lists a required course, once", async () => {
		monopane(answers(list([assignment({ courseId: "crs_1" })])));
		const { data } = await myLearningPage(withPaths(true));
		expect(data?.training.map((item) => item.title)).toEqual(["Course 1"]);
		expect(data?.inProgress).toEqual([]);
		expect(data?.requiredUnread).toBe(false);
	});

	it("says so when assignments cannot be read, and shows the rest", async () => {
		for (const failed of [
			refusal(503, "Unavailable"),
			refusal(403, "Forbidden"),
			() => {
				throw new TypeError("fetch failed");
			},
		]) {
			forgetContent();
			monopane(answers(failed));
			const { data } = await myLearningPage(withPaths(true));
			expect(data?.requiredUnread).toBe(true);
			expect(data?.training).toEqual([]);
			expect(data?.inProgress).toHaveLength(1);
			// The home page, without a course in progress (whose lessons it would read).
			monopane({ ...answers(failed), "GET /users/usr_ann/enrollments": list([]) });
			expect((await homePage(withPaths(true))).data?.requiredUnread).toBe(true);
		}
	});

	it("shows a required path and opens its pages, with learning paths on or off", async () => {
		for (const on of [true, false]) {
			forgetContent();
			monopane(answers(requiredPath));
			const { data } = await myLearningPage(withPaths(on));
			expect(data?.training.map((item) => item.href)).toEqual(["/paths/safety"]);
			expect((await pathPage(withPaths(on))).data?.path.title).toBe("Safety");
		}
	});

	it("reads paths, when they are off, only for a required one", async () => {
		const calls = monopane(answers(list([assignment({ courseId: "crs_1" })])));
		await myLearningPage(withPaths(false));
		expect(calls.some((call) => call.path === "/paths")).toBe(false);
	});

	it("keeps a path a 404, with them off, for everyone it is not required of", async () => {
		monopane(answers(list([])));
		for (const context of [withPaths(false), withPaths(false, false)]) {
			expect((await pathPage(context)).response?.status).toBe(404);
			expect((await pathCompletePage(context)).response?.status).toBe(404);
		}
	});

	it("opens the completion page, with them off, once the assignment is done", async () => {
		monopane({
			...answers(list([assignment({ pathId: "pth_1", state: "completed" })])),
			"GET /users/usr_ann/path-enrollments": list([
				{ id: "pen_1", pathId: "pth_1", status: "active", courses: [] },
			]),
		});
		const { data } = await pathCompletePage(withPaths(false));
		expect(data?.path.title).toBe("Safety");
	});
});
