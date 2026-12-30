import { afterEach, describe, expect, it, vi } from "vitest";
import { courseOutlinePage } from "../../src/lib/admin/content";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/** The Rehearsal section of a course's page, against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const BASE = "/courses/crs_1/rehearsals";
const WRITE = ["project.content.write"];
const COURSE = {
	"GET /courses/crs_1": { id: "crs_1", title: "Safety", slug: "safety", status: "draft" },
	"GET /courses/crs_1/modules": list([]),
	"GET /courses/crs_1/lessons": list([]),
	"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
	"GET /courses/crs_1/checks": { ready: true, findings: [] },
	"GET /activities": list([]),
	[`GET ${BASE}/estimate`]: { lessons: 2, questions: 1, unread: [], cost: 0.034 },
	"GET /jobs": list([]),
	"GET /ai/budget": { monthlyLimit: 10, month: "2026-12", spent: 1 },
};

const open = async (answers: Record<string, unknown> = {}) => {
	const calls = monopane({ ...COURSE, ...answers }, WRITE);
	const result = await courseOutlinePage(
		adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
	);
	return { calls, view: result.data?.rehearsal };
};
const post = (form: Record<string, string>) =>
	courseOutlinePage(adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" }, form }));

const job = (status: string, ago: number, more: Record<string, unknown> = {}) => ({
	id: "job_1",
	type: "course_rehearsal",
	status,
	payload: { courseId: "crs_1" },
	result: null,
	error: null,
	createdAt: new Date(Date.now() - ago * 1000).toISOString(),
	...more,
});

const finding = (id: string, more: Record<string, unknown> = {}) => ({
	id,
	code: "not_taught",
	lessonId: "lsn_1",
	lessonTitle: "Fire doors",
	activityId: "act_1",
	questionId: "q1",
	question: "How often are they tested?",
	term: null,
	quote: null,
	answers: [],
	dismissed: false,
	...more,
});
const latest = (findings: unknown[], more: Record<string, unknown> = {}) => ({
	courseId: "crs_1",
	version: "abc",
	changedSince: false,
	rehearsedAt: "2026-12-29T09:00:00.000Z",
	lessons: 2,
	questions: 1,
	unread: [],
	stopped: null,
	findings,
	...more,
});

describe("a course's rehearsal", () => {
	it("says first what one goes through and about what it costs", async () => {
		const { view } = await open();
		expect(view).toEqual({
			running: null,
			estimate: "A rehearsal reads 2 lessons and answers 1 quiz question, for about $0.03 of AI.",
			ready: true,
			budget: null,
			failed: null,
			latest: null,
		});
		const small = await open({
			[`GET ${BASE}/estimate`]: { lessons: 1, questions: 0, unread: [], cost: 0.004 },
		});
		expect(small.view?.estimate).toContain("1 lesson and answers 0 quiz questions, for less than");
	});

	it("has nothing to offer for an empty course, and no section without the routes", async () => {
		const empty = await open({
			[`GET ${BASE}/estimate`]: { lessons: 0, questions: 0, unread: [], cost: 0 },
		});
		expect(empty.view?.ready).toBe(false);
		expect(empty.view?.estimate).toMatch(/^Nothing to rehearse yet/);
		expect((await open({ [`GET ${BASE}/estimate`]: refusal(404, "Not found") })).view).toBeNull();
		// Not read is not "none running", which would end the page following one.
		expect((await open({ "GET /jobs": refusal(429, "Slow down") })).view).toBeNull();
		// Nor "never rehearsed".
		expect((await open({ [`GET ${BASE}/latest`]: refusal(500, "Oops") })).view).toBeNull();
	});

	it("says there is no AI budget, or that it is spent, before the press", async () => {
		const off = await open({ "GET /ai/budget": { monthlyLimit: 0, spent: 0 } });
		expect(off.view?.budget).toMatch(/off in this academy. An owner or admin .* in Settings\.$/);
		const spent = await open({ "GET /ai/budget": { monthlyLimit: 5, spent: 5.2 } });
		expect(spent.view?.budget).toMatch(/budget is spent. An owner or admin/);
		// The organization's included AI pays with no budget set.
		const included = { amount: 10, left: 4 };
		const ready = await open({ "GET /ai/budget": { monthlyLimit: 0, spent: 0, included } });
		expect(ready.view?.budget).toBeNull();
		expect((await open({ "GET /ai/budget": refusal(403, "No") })).view?.budget).toBeNull();
	});

	it("starts one, and says in plain words why it did not", async () => {
		const calls = monopane({ ...COURSE, [`POST ${BASE}`]: job("pending", 0) }, WRITE);
		expect(location(await post({ do: "rehearse" }))).toBe(
			"/admin/courses/crs_1?done=Rehearsal%20started#rehearsal",
		);
		expect(calls.some((call) => call.method === "POST" && call.path === BASE)).toBe(true);
		monopane(
			{
				...COURSE,
				[`POST ${BASE}`]: refusal(409, "AI is off (setAiBudget)", "AI_BUDGET_REACHED"),
			},
			WRITE,
		);
		expect((await post({ do: "rehearse" })).data?.error).toContain(
			"sets the monthly AI budget in Settings.",
		);
	});

	it("shows one under way, and another course's not", async () => {
		const running = await open({
			"GET /jobs": list([job("running", 20)]),
			"GET /jobs/job_1": job("running", 20),
		});
		expect(running.view?.running).toBeGreaterThanOrEqual(20);
		expect(running.calls.find((call) => call.path === "/jobs")?.query.get("type")).toBe(
			"course_rehearsal",
		);
		const other = await open({
			"GET /jobs": list([job("running", 20, { payload: { courseId: "crs_2" } })]),
		});
		expect(other.view?.running).toBeNull();
	});

	it("says why the last one failed, in plain words, until one succeeds", async () => {
		const cutOff = await open({
			"GET /jobs": list([job("running", 9000)]),
			"GET /jobs/job_1": job("failed", 9000, { error: "The job did not finish and was ended." }),
		});
		expect(cutOff.view?.running).toBeNull();
		expect(cutOff.view?.failed).toBe("The job did not finish and was ended.");
		const failed = list([job("failed", 60, { error: "budget spent (setAiBudget)" })]);
		expect((await open({ "GET /jobs": failed })).view?.failed).toBe(
			"The last rehearsal could not be finished. Try again.",
		);
		const since = latest([], { rehearsedAt: new Date().toISOString() });
		const { view } = await open({ "GET /jobs": failed, [`GET ${BASE}/latest`]: since });
		expect(view?.failed).toBeNull();
		expect(view?.latest?.summary).toBe("The readers found nothing to change.");
	});

	it("shows what was found: the words, where to change it, ten first", async () => {
		const others = Array.from({ length: 9 }, (_, i) => finding(`more_${i}`));
		const { view } = await open({
			[`GET ${BASE}/latest`]: latest(
				[
					finding("split", {
						code: "two_answers",
						answers: [
							{ answer: "Weekly", readers: 2, right: true, quote: "Test them weekly." },
							{ answer: "", readers: 1, right: false, quote: "Test them monthly." },
						],
					}),
					finding("other", {
						code: "two_answers",
						answers: [
							{ answer: "Monthly", readers: 3, right: false, quote: "Test them monthly." },
							{ answer: "Weekly", readers: 0, right: true, quote: null },
						],
					}),
					...others,
					finding("term", {
						code: "not_explained",
						activityId: null,
						question: null,
						term: "FD30",
						quote: "Fit an FD30.",
					}),
					finding("gone", { code: "guessable", quote: "weekly", dismissed: true }),
				],
				{
					changedSince: true,
					stopped: "budget",
					unread: [{ id: "act_9", title: "A tour", type: "video", lessonId: "lsn_1" }],
				},
			),
		});
		const shown = view?.latest;
		expect(shown).toMatchObject({
			summary: "12 findings, the ones that matter most first.",
			on: "29 December 2026",
			changedSince: true,
			stopped:
				"The AI budget was spent before the readers finished: these come from 2 lessons and 1 quiz question.",
			unread: "Not read, so the quiz after it is left out: A tour.",
		});
		expect(shown?.first).toHaveLength(10);
		expect(shown?.first[0]).toMatchObject({
			title: "Two right answers",
			about: "Fire doors: How often are they tested?",
			href: "/admin/courses/crs_1/lessons/lsn_1/activities/act_1",
			answers: [
				{ answer: "Weekly", by: "2 readers, marked right", quote: "Test them weekly." },
				{ answer: "No answer", by: "1 reader, not marked right", quote: "Test them monthly." },
			],
		});
		expect(shown?.first[1]).toMatchObject({
			title: "Readers chose another answer",
			answers: [{ by: "3 readers, not marked right" }, { by: "marked right, no reader gave it" }],
		});
		expect(shown?.first[2]?.title).toBe("The lesson never says it");
		expect(shown?.rest.at(-1)).toMatchObject({
			title: "Not explained yet",
			about: "Fire doors: FD30",
			href: "/admin/courses/crs_1/lessons/lsn_1",
			quote: "Fit an FD30.",
		});
		expect(shown?.dismissed).toMatchObject([{ id: "gone", title: "You could have guessed" }]);
	});

	it("dismisses a finding and brings it back", async () => {
		for (const [dismissed, said] of [
			["yes", "Finding%20dismissed"],
			["no", "Finding%20brought%20back"],
		] as const) {
			const path = `${BASE}/latest/findings/fnd_1`;
			const calls = monopane({ ...COURSE, [`PATCH ${path}`]: latest([]) }, WRITE);
			const result = await post({ do: "dismiss-finding", id: "fnd_1", dismissed });
			expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
				dismissed: dismissed === "yes",
			});
			expect(location(result)).toBe(`/admin/courses/crs_1?done=${said}#rehearsal`);
		}
	});
});
