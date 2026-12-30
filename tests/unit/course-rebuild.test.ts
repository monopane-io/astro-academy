import { afterEach, describe, expect, it, vi } from "vitest";
import { WHO_SETS_AI_BUDGET } from "../../src/lib/admin/ai-budget";
import { rebuildCoursePage } from "../../src/lib/admin/course-rebuild";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/** Rebuilding an old course (`/admin/courses/rebuild`), against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const PATH = "/admin/courses/rebuild";
const WRITE = ["project.content.write"];

const job = (id: string, status: string, more: Record<string, unknown> = {}, ago = 20) => ({
	id,
	status,
	payload: { fileName: "tickets.zip" },
	result: null,
	error: null,
	// Uploading took an hour: only the time since it started counts.
	createdAt: new Date(Date.now() - (ago + 3600) * 1000).toISOString(),
	startedAt: status === "pending" ? null : new Date(Date.now() - ago * 1000).toISOString(),
	...more,
});

const OUTLINE = {
	title: "Answering a support ticket",
	summary: "Three screens and two questions.",
	lessons: [{ title: "Read before you reply", about: "What to read first.", quiz: true }],
	notes: [],
	leftOut: ["intro.flv: a video."],
	cost: { reading: 0.02, estimate: 0.15 },
};

describe("Rebuild an old course", () => {
	it("asks for the upload's address with the person's confirmation, then has the files read", async () => {
		const calls = monopane(
			{
				"POST /courses/rebuilds": {
					job: job("job_1", "pending"),
					uploadUrl: "https://upload.example.test/1",
					headers: { "Content-Type": "application/zip" },
				},
				"POST /courses/rebuilds/job_1/read": job("job_1", "pending"),
			},
			WRITE,
		);
		const packages = JSON.stringify([{ name: "tickets.zip", size: 1000 }]);
		const { response } = await rebuildCoursePage(
			adminPage(PATH, { form: { do: "package-addresses", packages, rights: "on", notes: "" } }),
		);
		expect(await response?.json()).toMatchObject({
			job: { id: "job_1" },
			uploads: [{ uploadUrl: "https://upload.example.test/1" }],
		});
		expect(calls.find((c) => c.method === "POST")?.body).toEqual({
			fileName: "tickets.zip",
			size: 1000,
			rightsConfirmed: true,
		});
		const read = await rebuildCoursePage(
			adminPage(PATH, { form: { do: "read-files", job: "job_1", rights: "on" } }),
		);
		expect(location(read)).toBe(`${PATH}?job=job_1`);
	});

	it("says in plain words that AI is off, to the script and on the page", async () => {
		const off = () => refusal(409, "The AI budget is spent (setAiBudget)", "AI_BUDGET_REACHED");
		monopane({ "POST /courses/rebuilds": off, "POST /courses/rebuilds/job_1/read": off }, WRITE);
		const { response } = await rebuildCoursePage(
			adminPage(PATH, { form: { do: "package-addresses", packages: "[]", rights: "on" } }),
		);
		expect(response?.status).toBe(400);
		expect(await response?.text()).toContain("sets the monthly AI budget in Settings.");
		const read = await rebuildCoursePage(
			adminPage(PATH, { form: { do: "read-files", job: "job_1" } }),
		);
		expect(read.data?.error).toContain("sets the monthly AI budget in Settings.");
		// A job that met the limit part way.
		monopane(
			{
				"GET /jobs": list([]),
				"GET /jobs/job_1": job("job_1", "failed", { error: "The AI budget is spent" }),
			},
			WRITE,
		);
		const failed = await rebuildCoursePage(adminPage(`${PATH}?job=job_1`));
		expect(failed.data?.error).toContain("sets the monthly AI budget in Settings.");
	});

	it("shows the outline with what it cost and what the draft would, and makes it on a yes", async () => {
		monopane({ "GET /jobs": list([]), "GET /jobs/job_1": job("job_1", "running") }, WRITE);
		const running = await rebuildCoursePage(adminPage(`${PATH}?job=job_1`));
		expect(running.data?.working).toMatchObject({ step: "reading", file: "tickets.zip" });

		const calls = monopane(
			{
				"GET /jobs": list([]),
				"GET /jobs/job_1": job("job_1", "completed", { result: OUTLINE }),
				"POST /courses/rebuilds/job_1/approve": job("job_2", "pending"),
			},
			WRITE,
		);
		const { data } = await rebuildCoursePage(adminPage(`${PATH}?job=job_1`));
		expect(data?.outline).toMatchObject({ spent: "$0.02", estimate: "$0.15" });
		expect(calls.some((c) => c.method === "POST")).toBe(false);
		const yes = await rebuildCoursePage(
			adminPage(`${PATH}?job=job_1`, { form: { do: "make-draft", job: "job_1" } }),
		);
		expect(location(yes)).toBe(`${PATH}?job=job_1&draft=job_2`);
	});

	it("says how much AI is left when it is less than the draft costs, and keeps the outline", async () => {
		const message = "Making the draft is expected to cost about $0.15, and $0.02 of AI is left.";
		const code = "AI_BUDGET_REACHED";
		monopane(
			{
				"GET /jobs": list([]),
				"GET /jobs/job_1": job("job_1", "completed", { result: OUTLINE }),
				"POST /courses/rebuilds/job_1/approve": () =>
					Response.json(
						{ error: { code, message, details: { left: 0.02, estimate: 0.15 } } },
						{ status: 409 },
					),
			},
			WRITE,
		);
		const { data } = await rebuildCoursePage(
			adminPage(`${PATH}?job=job_1`, { form: { do: "make-draft", job: "job_1" } }),
		);
		expect(data?.error).toBe(`${message} ${WHO_SETS_AI_BUDGET}`);
		expect(data?.outline?.title).toBe(OUTLINE.title);
	});

	it("shows the report with the draft, or the outline again when it was not made", async () => {
		const report = { check: ["Which?"], taken: [], written: [], leftOut: [] };
		monopane(
			{
				"GET /jobs/job_2": job("job_2", "completed", {
					result: { courseId: "crs_1", title: OUTLINE.title, report, cost: 0.17 },
				}),
			},
			WRITE,
		);
		const made = await rebuildCoursePage(adminPage(`${PATH}?job=job_1&draft=job_2`));
		expect(made.data?.rebuilt).toEqual({
			title: OUTLINE.title,
			report,
			cost: "$0.17",
			href: "/admin/courses/crs_1",
		});

		// Come back to by its outline alone: the report again, not an offer to pay twice.
		const completed = job("job_2", "completed", {
			payload: { outline: "job_1" },
			result: { courseId: "crs_1", title: OUTLINE.title, report, cost: 0.17 },
		});
		monopane(
			{
				"GET /jobs": list([completed]),
				"GET /jobs/job_1": job("job_1", "completed", { result: OUTLINE }),
				"GET /jobs/job_2": completed,
			},
			WRITE,
		);
		const again = await rebuildCoursePage(adminPage(`${PATH}?job=job_1`));
		expect(again.data?.rebuilt?.href).toBe("/admin/courses/crs_1");

		monopane(
			{
				"GET /jobs/job_1": job("job_1", "completed", { result: OUTLINE }),
				"GET /jobs/job_2": job("job_2", "running", {}, 3600),
			},
			WRITE,
		);
		const stalled = await rebuildCoursePage(adminPage(`${PATH}?job=job_1&draft=job_2`));
		expect(stalled.data?.error).toBe("The draft could not be made. Try again.");

		// A lesson's own title may hold words the page would not say itself.
		const error = 'The lesson "Webhooks and your AI budget" could not be written. Try again.';
		monopane(
			{
				"GET /jobs/job_1": job("job_1", "completed", { result: OUTLINE }),
				"GET /jobs/job_2": job("job_2", "failed", { error }),
			},
			WRITE,
		);
		const failed = await rebuildCoursePage(adminPage(`${PATH}?job=job_1&draft=job_2`));
		expect(failed.data?.error).toBe(error);
		expect(stalled.data?.outline?.title).toBe(OUTLINE.title);
	});

	it("deletes the files when asked, and lists the courses read before", async () => {
		const calls = monopane(
			{
				"DELETE /courses/rebuilds/job_1": undefined,
				"GET /jobs": list([job("job_1", "completed", { result: OUTLINE })]),
			},
			WRITE,
		);
		const gone = await rebuildCoursePage(
			adminPage(`${PATH}?job=job_1`, { form: { do: "delete-files", job: "job_1" } }),
		);
		expect(location(gone)).toMatch(/\/rebuild\?done=The%20old/);
		expect(calls.some((c) => c.method === "DELETE")).toBe(true);
		const { data } = await rebuildCoursePage(adminPage(PATH));
		expect(data?.earlier).toMatchObject([{ title: OUTLINE.title, href: `${PATH}?job=job_1` }]);
	});
});
