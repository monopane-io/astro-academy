import { afterEach, describe, expect, it, vi } from "vitest";
import { courseOutlinePage } from "../../src/lib/admin/content";
import { gradingPage } from "../../src/lib/admin/grading";
import { ordersPage } from "../../src/lib/admin/orders";
import { overviewPage } from "../../src/lib/admin/pages";
import { importPage } from "../../src/lib/admin/people";
import { coursePreviewPage, lessonPreviewPage } from "../../src/lib/admin/preview";
import { reportsPage } from "../../src/lib/admin/reports";
import { reviewPage } from "../../src/lib/admin/review";
import { assignPage, assignmentsPage, rulesPage } from "../../src/lib/admin/training";
import { userPage, usersPage } from "../../src/lib/admin/users";
import { type Call, adminPage, list, location, monopane } from "./admin-harness";

/**
 * A page with many rows makes as many requests to Monopane as a page with
 * few. A Worker may make only so many requests while it answers one (50 on
 * Cloudflare's free plan), so a request per row fails a long page.
 *
 * Every admin page also asks once how much work waits to be graded, for the
 * menu; a person's page asks for their hand-ins.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const MANY = 60;
const numbered = (prefix: string) => Array.from({ length: MANY }, (_, i) => `${prefix}${i}`);

/** Monopane's user list, answering the `ids`, `emails` and `externalIds` it is asked for. */
const userList =
	(people: { id: string; email: string | null; externalId: string }[]) => (call: Call) => {
		const asked = (name: string) => call.query.get(name)?.split(",") ?? null;
		const ids = asked("ids");
		const emails = asked("emails");
		const references = asked("externalIds");
		return list(
			people.filter(
				(person) =>
					(!ids || ids.includes(person.id)) &&
					(!emails || emails.includes(person.email ?? "")) &&
					(!references || references.includes(person.externalId)),
			),
		);
	};

const person = (id: string) => ({
	id,
	externalId: `demo:${id}@acme.com`,
	email: `${id}@acme.com`,
	displayName: `Person ${id}`,
	createdAt: "2026-12-01T00:00:00Z",
});

/** A course of many lessons, as the editor and the preview read it. */
const longCourse = () => {
	const lessons = numbered("lsn_").map((id, position) => ({
		id,
		title: id,
		status: "published",
		moduleId: null,
		position,
	}));
	return {
		"GET /courses/crs_1": {
			id: "crs_1",
			title: "Safety",
			slug: "safety",
			status: "published",
			tags: [],
		},
		"GET /courses/crs_1/modules": list([]),
		"GET /courses/crs_1/lessons": list(lessons),
		"GET /activities": list([]),
	};
};

describe("a page of many rows", () => {
	it("a course's editor does not read lesson by lesson", async () => {
		const calls = monopane(
			{
				...longCourse(),
				"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
				"GET /courses/crs_1/checks": {
					ready: true,
					findings: [
						{
							code: "draft",
							severity: "warning",
							kind: "activity",
							id: "act_1",
							title: "A",
							lessonId: "lsn_1",
						},
					],
				},
				"GET /payments": { connected: false },
			},
			["project.content.write"],
		);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.sections[0]?.lessons).toHaveLength(MANY);
		expect(result.data?.drafts).toHaveLength(1);
		expect(calls.length).toBeLessThan(11);
	});

	it("a course's editor names the other courses of its modules in one read (#1130)", async () => {
		const modules = numbered("mod_").map((id, position) => ({
			id,
			title: id,
			status: "published",
			position,
			courseIds: ["crs_1", `crs_other${position}`],
		}));
		const calls = monopane(
			{
				...longCourse(),
				"GET /courses/crs_1/modules": list(modules),
				"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
				"GET /courses/crs_1/checks": { ready: true, findings: [] },
				"GET /courses": list(numbered("crs_other").map((id) => ({ id, title: `Course ${id}` }))),
			},
			["project.content.write"],
		);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.sections.at(-1)?.module?.elsewhere).toEqual([
			`Course crs_other${MANY - 1}`,
		]);
		expect(calls.length).toBeLessThan(12);
	});

	it("Review reads everything in review without reading course by course (#1130)", async () => {
		const at = "2026-12-01T00:00:00Z";
		const calls = monopane({
			"GET /courses": list(numbered("crs_").map((id) => ({ id, title: id, status: "draft" }))),
			"GET /modules": list(
				numbered("mod_").map((id, i) => ({ id, courseId: `crs_${i}`, title: id, updatedAt: at })),
			),
			"GET /lessons": list([]),
			"GET /activities": list([]),
			"GET /paths": list([]),
		});
		const result = await reviewPage(adminPage("/admin/review"));
		expect(result.data?.items).toHaveLength(MANY);
		expect(calls.length).toBeLessThan(10);
	});

	it("the training rules page reads each rule's reach with the rules (#1130)", async () => {
		const calls = monopane({
			"GET /assignment-rules": list(
				numbered("arl_").map((id, i) => ({
					id,
					name: id,
					audience: { kind: "all" },
					courseId: "crs_1",
					title: "Safety",
					dueDays: 30,
					assignedCount: i,
				})),
			),
		});
		const result = await rulesPage(adminPage("/admin/training/rules"));
		expect(result.data?.rules.at(-1)?.reach).toBe(`Has assigned ${MANY - 1} people`);
		expect(calls.length).toBeLessThan(6);
	});

	it("a course's preview does not read lesson by lesson", async () => {
		const calls = monopane(longCourse());
		const result = await coursePreviewPage(
			adminPage("/admin/courses/crs_1/preview", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.startHref).toMatch(/lsn_0$/);
		expect(calls.length).toBeLessThan(6);
	});

	it("a lesson's preview reads only that lesson's activities", async () => {
		const calls = monopane({
			...longCourse(),
			"GET /courses/crs_1/lessons/lsn_7/activities": list([]),
		});
		const result = await lessonPreviewPage(
			adminPage("/admin/courses/crs_1/preview/lsn_7", {
				params: { courseId: "crs_1", lessonId: "lsn_7" },
			}),
		);
		expect(result.data?.following?.href).toMatch(/lsn_8$/);
		expect(calls.length).toBeLessThan(7);
	});

	it("Orders reads every buyer in one request", async () => {
		const buyers = numbered("usr_b").map(person);
		const calls = monopane({
			"GET /orders": list(
				buyers.map((buyer, i) => ({
					id: `ord_${i}`,
					userId: buyer.id,
					courseId: "crs_1",
					amount: 1000,
					currency: "usd",
					interval: null,
					status: "paid",
					createdAt: "2026-12-01T00:00:00Z",
					paidAt: "2026-12-01T00:00:00Z",
				})),
			),
			"GET /courses": list([{ id: "crs_1", title: "Safety" }]),
			"GET /paths": list([]),
			"GET /users": userList(buyers),
		});
		const result = await ordersPage(adminPage("/admin/orders"));
		expect(result.data?.orders).toHaveLength(MANY);
		expect(result.data?.orders.at(-1)?.buyer).toBe(`Person usr_b${MANY - 1}`);
		expect(calls.length).toBeLessThan(8);
	});

	it("Grading names each course and person without reading course by course", async () => {
		const learners = numbered("usr_g").map(person);
		const courses = numbered("crs_").map((id) => ({ id, title: `Course ${id}` }));
		const calls = monopane({
			"GET /hand-ins": list(
				learners.map((learner, i) => ({
					id: `hin_${i}`,
					enrollmentId: `enr_${i}`,
					activityId: `act_${i}`,
					courseId: `crs_${i}`,
					userId: learner.id,
					number: 1,
					status: "waiting",
					text: "My plan",
					files: [],
					result: null,
					gradedAt: null,
					handedInAt: "2026-12-01T00:00:00Z",
				})),
			),
			"GET /courses": list(courses),
			"GET /activities": list(
				courses.map((_, i) => ({
					id: `act_${i}`,
					lessonId: `lsn_${i}`,
					title: "Plan",
					config: {},
				})),
			),
			"GET /users": userList(learners),
		});
		const result = await gradingPage(adminPage("/admin/grading"));
		expect(result.data?.rows).toHaveLength(MANY);
		expect(result.data?.rows.at(-1)?.course).toBe(`Course crs_${MANY - 1}`);
		expect(result.data?.rows.at(-1)?.person).toBe(`Person usr_g${MANY - 1}`);
		expect(calls.length).toBeLessThan(8);
	});

	it("the Overview reads each course's numbers with the totals", async () => {
		const courses = numbered("crs_").map((id) => ({ id, title: id, status: "published" }));
		const calls = monopane({
			"GET /courses": list(courses),
			"GET /users": list([]),
			"GET /stats": {
				totalUsers: 1,
				activeUsers: 1,
				totalEnrollments: 1,
				activeEnrollments: 0,
				completedEnrollments: 1,
				completionRate: 1,
				courses: [
					{
						courseId: "crs_7",
						totalEnrollments: 1,
						activeEnrollments: 0,
						completedEnrollments: 1,
					},
				],
			},
		});
		const result = await overviewPage(adminPage("/admin"));
		expect(result.data?.courses).toHaveLength(MANY);
		expect(result.data?.courses[7]).toMatchObject({ enrolled: 1, completed: 1 });
		expect(result.data?.courses[8]).toMatchObject({ enrolled: 0, completed: 0 });
		expect(calls.length).toBeLessThan(8);
	});

	it("a person's page reads their progress, submissions and quizzes once", async () => {
		const enrollments = numbered("enr_").map((id, i) => ({
			id,
			courseId: `crs_${i}`,
			status: "active",
			enrolledAt: "2026-12-01T00:00:00Z",
			completedAt: null,
		}));
		const calls = monopane({
			"GET /users/usr_ann": person("usr_ann"),
			"GET /users/usr_ann/enrollments": list(enrollments),
			"GET /courses": list(enrollments.map((e) => ({ id: e.courseId, title: e.courseId }))),
			"GET /users/usr_ann/path-enrollments": list([]),
			"GET /paths": list([]),
			"GET /users/usr_ann/assignments": list([
				{ id: "asg_1", title: "Safety", state: "overdue", dueAt: "2027-01-01T00:00:00Z" },
			]),
			"GET /progress": list(
				enrollments.map((e) => ({
					enrollmentId: e.id,
					activityId: `act_${e.id}`,
					status: "completed",
					completedAt: "2026-12-02T00:00:00Z",
				})),
			),
			"GET /submissions": list(
				enrollments.map((e) => ({
					enrollmentId: e.id,
					activityId: `quiz_${e.id}`,
					passed: false,
					createdAt: "2026-12-02T00:00:00Z",
				})),
			),
			"GET /activities": list(
				enrollments.map((e) => ({
					id: `quiz_${e.id}`,
					title: `Quiz of ${e.courseId}`,
					type: "quiz",
					config: { maxAttempts: 3 },
				})),
			),
		});
		const result = await userPage(
			adminPage("/admin/users/usr_ann", { params: { userId: "usr_ann" } }),
		);
		expect(result.data?.enrollments).toHaveLength(MANY);
		expect(result.data?.required).toHaveLength(1);
		expect(result.data?.quizzes).toHaveLength(MANY);
		expect(result.data?.quizzes[0]?.usedLabel).toBe("1 of 3 used");
		expect(calls.find((call) => call.path === "/activities")?.query.get("type")).toBe("quiz");
		expect(calls.length).toBeLessThan(17);
	});

	it("Assignments reads every person on the page in one request", async () => {
		const people = numbered("usr_a").map(person);
		const calls = monopane({
			"GET /courses": list([]),
			"GET /paths": list([]),
			"GET /assignments": list(
				people.map((p, i) => ({
					id: `asg_${i}`,
					userId: p.id,
					title: "Safety",
					state: "assigned",
					kind: "course",
					dueAt: "2027-01-01T00:00:00Z",
				})),
			),
			"GET /users": userList(people),
		});
		const result = await assignmentsPage(adminPage("/admin/training"));
		expect(result.data?.rows).toHaveLength(MANY);
		expect(result.data?.rows.at(-1)?.person).toBe(`Person usr_a${MANY - 1}`);
		expect(calls.length).toBeLessThan(10);
	});

	it("assigning to people named one by one finds them together", async () => {
		const people = [
			...numbered("usr_n").map(person),
			// No address on record, only in the reference this site's sign-in made.
			{ id: "usr_old", externalId: "email:old@acme.com", email: null },
		];
		const calls = monopane(
			{
				"GET /courses": list([{ id: "crs_1", title: "Safety", status: "published" }]),
				"GET /paths": list([]),
				"GET /users": userList(people),
				"POST /assignments": (call: Call) => {
					const { userIds } = call.body as { userIds: string[] };
					return { created: userIds.length, data: userIds };
				},
			},
			["project.assignments.write"],
		);
		const named = [
			...numbered("usr_n").map((id) => `${id}@acme.com`),
			"old@acme.com",
			"nobody@acme.com",
		];
		const result = await assignPage(
			adminPage("/admin/training/assign", {
				form: {
					target: "course:crs_1",
					dueAt: "2027-01-01",
					who: "people",
					people: named.join("\n"),
				},
			}),
		);
		expect(location(result)).toMatch(/keep=Not%20found.*nobody%40acme.com/);
		const posted = calls.find((call) => call.method === "POST")?.body as { userIds: string[] };
		expect(posted.userIds).toHaveLength(MANY + 1);
		expect(posted.userIds).toContain("usr_old");
		expect(calls.length).toBeLessThan(10);
	});

	it("importing people into a path enrols them in one request", async () => {
		const lines = numbered("p").map((name) => `${name}@acme.com`);
		const calls = monopane(
			{
				// Everyone is here already: Monopane names each.
				"POST /users/import": {
					created: [],
					failed: lines.map((_, index) => ({
						index,
						code: "DUPLICATE_EXTERNAL_ID",
						message: "exists",
						userId: `usr_${index}`,
					})),
				},
				"POST /paths/pth_1/enrollments/bulk": (call: Call) => ({
					created: (call.body as { userIds: string[] }).userIds,
					failed: [],
				}),
				"GET /courses": list([]),
				"GET /paths": list([{ id: "pth_1", title: "Onboarding", status: "published" }]),
			},
			["project.users.write"],
		);
		const file = new File([`email\n${lines.join("\n")}\n`], "people.csv", { type: "text/csv" });
		const result = await importPage(
			adminPage("/admin/users/import", { form: { file, target: "path:pth_1" } }),
		);
		expect(result.data?.outcome).toMatchObject({ already: MANY, enrolled: MANY });
		expect(calls.filter((call) => call.method === "GET" && call.path === "/users")).toHaveLength(0);
		expect(calls.length).toBeLessThan(8);
	});
});

/**
 * How many reads in a row a page waits for: each read is in the round after
 * the last one that had finished when it started.
 */
function rounds(): () => number {
	const answer = fetch;
	let finished = 0;
	let most = 0;
	vi.stubGlobal("fetch", async (...args: Parameters<typeof fetch>) => {
		const round = finished + 1;
		most = Math.max(most, round);
		await new Promise((resolve) => setTimeout(resolve, 0));
		const reply = await answer(...args);
		finished = Math.max(finished, round);
		return reply;
	});
	return () => most;
}

describe("reads that need not wait", () => {
	it("People reads the list with the courses", async () => {
		monopane({ "GET /courses": list([]), "GET /users": list([person("usr_1")]) });
		const count = rounds();
		const result = await usersPage(adminPage("/admin/users?department=Sales"));
		expect(result.data?.users).toHaveLength(1);
		expect(count()).toBe(1);
	});

	it("People checks a course before narrowing to it", async () => {
		const calls = monopane({ "GET /courses": list([]), "GET /users": list([]) });
		await usersPage(adminPage("/admin/users?course=crs_gone"));
		const reads = calls.filter((call) => call.path === "/users");
		// The list read and the read of the values the filters offer: neither carries the gone course.
		expect(reads).toHaveLength(2);
		expect(reads.every((call) => call.query.get("courseId") === null)).toBe(true);
	});

	it("Reports reads the counts at once", async () => {
		monopane({ "GET /completions": { courses: [], paths: [] } });
		const count = rounds();
		await reportsPage(adminPage("/admin/reports"));
		expect(count()).toBe(1);
	});

	it("People reads a company's people with its sign-in and admins", async () => {
		const calls = monopane(
			{
				"GET /courses": list([]),
				"GET /users": list([person("usr_1")]),
				"GET /sso/connections": list([{ id: "ssc_acme", name: "Acme" }]),
				"GET /admin-roles": list([]),
			},
			["project.sso.read", "project.admin_roles.read"],
		);
		const count = rounds();
		await usersPage(adminPage("/admin/users?company=Acme"));
		expect(calls.find((call) => call.path === "/users")?.query.get("company")).toBe("Acme");
		expect(count()).toBe(2);
	});

	it("a course's editor reads the rest with the course", async () => {
		monopane({
			...longCourse(),
			"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
			"GET /courses/crs_1/checks": { ready: true, findings: [] },
			"GET /payments": { connected: true },
			"GET /offers": list([]),
		});
		const count = rounds();
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.sections[0]?.lessons).toHaveLength(MANY);
		expect(count()).toBe(1);
	});

	it("a course that is not there is still a 404", async () => {
		monopane({});
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_gone", { params: { courseId: "crs_gone" } }),
		);
		expect(result.response?.headers.get("X-Rewrite")).toBe("/404");
	});
});
