import { afterEach, describe, expect, it, vi } from "vitest";
import { overviewPage } from "../../src/lib/admin/pages";
import { pathLabel } from "../../src/lib/admin/people";
import {
	assignPage,
	assignmentPage,
	assignmentsPage,
	reportPage,
} from "../../src/lib/admin/training";
import { type Call, adminPage, list, location, monopane, refusal } from "./admin-harness";

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const answers = {
	"GET /courses": list([
		{ id: "crs_draft", title: "Safety", status: "draft" },
		{ id: "crs_other", title: "Other draft", status: "draft" },
	]),
	"GET /paths": list([]),
	"GET /assignments": list([]),
};

describe("the assignments filter", () => {
	it("keeps a course that is not published", async () => {
		const calls = monopane(answers);
		const result = await assignmentsPage(
			adminPage("/admin/training/assignments?target=course:crs_draft"),
		);
		expect(result.data?.targets).toEqual([{ value: "course:crs_draft", label: "Safety" }]);
		const read = calls.find((call) => call.path === "/assignments");
		expect(read?.query.get("courseId")).toBe("crs_draft");
	});

	it("lists nothing for a course or path that is gone", async () => {
		const calls = monopane(answers);
		const result = await assignmentsPage(adminPage("/admin/training/assignments?target=path:null"));
		expect(result.data?.rows).toEqual([]);
		expect(result.data?.target).toBe("path:null");
		expect(result.data?.clearHref).not.toBeNull();
		expect(calls.some((call) => call.path === "/assignments")).toBe(false);
	});
});

describe("the training report", () => {
	it("links no row of a course that was deleted", async () => {
		const row = { courseId: null, pathId: null, title: null, group: null };
		monopane({
			"GET /compliance": { asOf: "2026-12-08T00:00:00Z", summary: [row] },
		});
		const result = await reportPage(adminPage("/admin/training"));
		expect(result.data?.rows[0]?.href).toBeNull();
	});
});

describe("overdue training (#1057)", () => {
	const row = {
		courseId: "crs_1",
		pathId: null,
		title: "Safety",
		group: null,
		total: 4,
		assigned: 0,
		completedOnTime: 1,
		completedLate: 0,
		overdue: 2,
		excused: 1,
		expired: 0,
		olderVersion: 0,
	};
	const assignment = {
		id: "asg_1",
		userId: "usr_ann",
		courseId: "crs_1",
		pathId: null,
		title: "Safety",
		kind: "initial",
		cycle: 1,
		state: "overdue",
		dueAt: "2026-01-01T00:00:00.000Z",
		dueChanges: [],
		completedAt: null,
		completedOnTime: null,
		excusedAt: null,
		recurrenceMonths: null,
		lastRemindedAt: "2026-12-10T09:00:00.000Z",
		createdAt: "2025-12-01T00:00:00.000Z",
	};

	it("links each count of the report to the assignments behind it, but none while grouped", async () => {
		monopane({ "GET /compliance": { asOf: "2026-12-18T00:00:00Z", summary: [row] } });
		const result = await reportPage(adminPage("/admin/training"));
		expect(result.data?.rows[0]?.links).toEqual({
			total: "/admin/training/assignments?target=course%3Acrs_1",
			onTime: "/admin/training/assignments?state=completed&target=course%3Acrs_1",
			overdue: "/admin/training/assignments?state=overdue&target=course%3Acrs_1",
			excused: "/admin/training/assignments?state=excused&target=course%3Acrs_1",
		});

		monopane({ "GET /compliance": { asOf: "2026-12-18T00:00:00Z", summary: [row] } });
		const grouped = await reportPage(adminPage("/admin/training?group=department"));
		expect(grouped.data?.rows[0]?.links).toEqual({});
	});

	it("reminds everyone overdue from the assignments list, and one person from their assignment", async () => {
		const calls = monopane({ "POST /users/reminders": { sent: 3, skipped: 0 } });
		const all = await assignmentsPage(
			adminPage("/admin/training/assignments?state=overdue", { form: { do: "remind" } }),
		);
		expect(calls.find((call) => call.method === "POST")?.body).toEqual({});
		expect(decodeURIComponent(location(all) ?? "")).toContain("Reminded 3 people");
		expect(location(all)).toMatch(/^\/admin\/training\/assignments\?state=overdue&done=/);

		// Nothing sent while reminders are off: the one reason, and a way to Reminders.
		monopane({
			"POST /users/reminders": { sent: 0, skipped: 0 },
			"GET /assignment-settings": { remindersEnabled: false },
		});
		const off = await assignmentsPage(
			adminPage("/admin/training/assignments", { form: { do: "remind" } }),
		);
		expect(decodeURIComponent(location(off) ?? "")).toContain("email reminders are off");
		expect(location(off)).toContain("reminders=off");

		const one = monopane({
			"GET /assignments/asg_1": assignment,
			"POST /users/reminders": { sent: 0, skipped: 1 },
		});
		const sent = await assignmentPage(
			adminPage("/admin/training/assignments/asg_1", {
				form: { do: "remind" },
				params: { assignmentId: "asg_1" },
			}),
		);
		expect(one.find((call) => call.method === "POST")?.body).toEqual({ userIds: ["usr_ann"] });
		expect(decodeURIComponent(location(sent) ?? "")).toContain("Nobody was emailed");
	});

	it("says when an open assignment's person was last reminded", async () => {
		monopane({
			"GET /assignments/asg_1": assignment,
			"GET /users": list([{ id: "usr_ann", externalId: "ann", displayName: "Ann", email: null }]),
		});
		const page = await assignmentPage(
			adminPage("/admin/training/assignments/asg_1", { params: { assignmentId: "asg_1" } }),
		);
		expect(page.data?.facts).toContainEqual({
			name: "Reminders",
			value: "Last reminded on 10 December 2026",
		});
	});

	it("tells the Overview how much training is overdue", async () => {
		monopane({
			"GET /courses": list([]),
			"GET /users": list([]),
			"GET /stats": { totalUsers: 0, totalEnrollments: 0, completedEnrollments: 0 },
			"GET /compliance": { summary: [{ ...row, expired: 1 }] },
		});
		const result = await overviewPage(adminPage("/admin"));
		expect(result.data?.overdue).toBe(3);
	});
});

describe("assigning to named people", () => {
	it("lists the first unknown names and counts the rest, so none is cut off silently", async () => {
		const ghosts = Array.from({ length: 80 }, (_, i) => `ghost${i}@acme.com`);
		monopane({
			...answers,
			"GET /users": list([{ id: "usr_1", email: "ann@acme.com", externalId: "demo:ann@acme.com" }]),
			"POST /assignments": { created: 1, data: [{}] },
		});
		const result = await assignPage(
			adminPage("/admin/training/assign", {
				form: {
					target: "course:crs_draft",
					dueAt: "2027-01-31",
					who: "people",
					people: ["ann@acme.com", ...ghosts].join("\n"),
				},
			}),
		);
		const text = decodeURIComponent(location(result) ?? "").replace(/\+/g, " ");
		expect(text).toContain("ghost19@acme.com and 60 more.");
		expect(text).not.toContain("ghost20@acme.com");
	});

	it("finds people by the two words shown for them while names are hidden (#1172)", async () => {
		const calls = monopane({
			...answers,
			"GET /users": (call: Call) =>
				call.query.has("q")
					? list(
							call.query.get("q") === "Quiet Maple"
								? [{ id: "usr_1", externalId: "usr_1", email: null, standIn: "Quiet Maple" }]
								: [],
						)
					: refusal(403, "This project hides people's names.", "NAMES_HIDDEN"),
			"POST /assignments": { created: 1, data: [{}] },
		});
		const result = await assignPage(
			adminPage("/admin/training/assign", {
				form: {
					target: "course:crs_draft",
					dueAt: "2027-01-31",
					who: "people",
					people: "Quiet Maple\nann@acme.com",
				},
			}),
		);
		expect(
			calls.find((call) => call.path === "/assignments" && call.method === "POST")?.body,
		).toMatchObject({ userIds: ["usr_1"] });
		expect(decodeURIComponent(location(result) ?? "")).toContain("ann@acme.com");
	});
});

describe("the report's line on agents (#1237)", () => {
	const report = { "GET /compliance": { asOf: "2026-12-29T00:00:00Z", summary: [] } };
	const line = async (agents: unknown) => {
		monopane({ ...report, "GET /agents/training": agents });
		return (await reportPage(adminPage("/admin/training"))).data?.agents;
	};

	/** One agent for each list of statuses, all with the same courses, as the API answers. */
	const agents = (...statuses: string[][]) =>
		list(
			statuses.map((each) => ({
				courses: each.map((status, i) => ({ courseId: `crs_${i}`, status })),
			})),
		);

	it("counts the agents that passed every course on its version now", async () => {
		const said = await line(agents(["passed", "passed"], ["passed", "out_of_date"]));
		expect(said).toContain("1 of 2 agents have passed every course marked for agents, on");
		expect(said).toContain("was given this version and passed its quizzes");
		expect(said).not.toContain("no quiz");
	});

	it("leaves out a course with no quiz, and says so", async () => {
		// The first agent passed before the quiz was deleted: out of date there, not no_quiz.
		const said = await line(
			agents(["passed", "out_of_date"], ["passed", "no_quiz"], ["not_passed", "no_quiz"]),
		);
		expect(said).toContain(
			"2 of 3 agents have passed every course marked for agents that has a quiz",
		);
		expect(said).toContain(
			"1 course marked for agents has no quiz, so there is nothing to pass in it.",
		);
		expect(await line(agents(["passed", "no_quiz", "no_quiz"]))).toContain(
			"2 courses marked for agents have no quiz, so there is nothing to pass in them.",
		);
	});

	it("gives no count when no marked course has a quiz", async () => {
		const one = await line(agents(["no_quiz"]));
		expect(one).toContain("not counted among the people in this report");
		expect(one).toContain("The course marked for agents has no quiz to pass.");
		expect(one).not.toContain(" of ");
		expect(await line(agents(["no_quiz", "no_quiz"]))).toContain(
			"The courses marked for agents have no quiz to pass.",
		);
	});

	it("says nothing of a past date", async () => {
		monopane({ ...report, "GET /agents/training": list([{ courses: [{ status: "passed" }] }]) });
		const past = await reportPage(adminPage("/admin/training?asOf=2026-06-01"));
		expect(past.data?.agents).toBeNull();
	});

	it("says nothing with no agents, or when the read is refused", async () => {
		expect(await line(list([]))).toBeNull();
		expect(await line(list([{ courses: [] }]))).toBeNull();
		expect(await line(refusal(403, "FORBIDDEN", "No"))).toBeNull();
	});
});

describe("the mark on a path that asks for its courses again (#1409)", () => {
	it("marks one that sets which completions count, 0 included", () => {
		for (const months of [0, 12]) {
			expect(pathLabel({ title: "Safety", acceptCompletionsWithinMonths: months })).toBe(
				"Safety (path, can ask for finished courses again)",
			);
		}
		// Takes any completion, or a Monopane from before the field.
		for (const months of [null, undefined]) {
			expect(pathLabel({ title: "Safety", acceptCompletionsWithinMonths: months })).toBe(
				"Safety (path)",
			);
		}
	});
});
