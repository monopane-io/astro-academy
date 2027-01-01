import { client } from "@monopane/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { configure, forgetContent } from "../../src/lib/monopane";
import { type PageContext, continuePage, myLearningPage } from "../../src/lib/pages";
import { adminPage, list, location, monopane } from "./admin-harness";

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
		expect(calls.length).toBeLessThan(13);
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
