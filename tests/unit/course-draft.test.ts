import { afterEach, describe, expect, it, vi } from "vitest";
import { draftCoursePage } from "../../src/lib/admin/course-draft";
import { adminPage, location, monopane, refusal } from "./admin-harness";

/** Drafting a course from a document (`/admin/courses/draft`), against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const job = (status: string, ago: number, more: Record<string, unknown> = {}) => ({
	id: "job_1",
	type: "course_draft",
	status,
	payload: {
		audience: "Drivers",
		language: null,
		source: { kind: "pdf", name: "fire.pdf", pages: 3 },
	},
	result: null,
	error: null,
	createdAt: new Date(Date.now() - ago * 1000).toISOString(),
	...more,
});

const WRITE = ["project.content.write"];

describe("Draft a course", () => {
	it("sends the document with who it is for, and follows the job", async () => {
		const calls = monopane({ "POST /courses/drafts": job("pending", 0) }, WRITE);
		const file = new File(["%PDF-1.4 fire safety"], "fire.pdf", { type: "application/pdf" });
		const result = await draftCoursePage(
			adminPage("/admin/courses/draft", {
				form: { do: "draft-course", file, text: "", audience: "Drivers", language: "fr" },
			}),
		);
		expect(calls.find((c) => c.method === "POST")?.body).toEqual({
			document: { name: "fire.pdf", data: btoa("%PDF-1.4 fire safety") },
			audience: "Drivers",
			language: "fr",
		});
		expect(location(result)).toBe("/admin/courses/draft?job=job_1");
	});

	it("sends pasted text, and asks for one of document and text", async () => {
		const calls = monopane({ "POST /courses/drafts": job("pending", 0) }, WRITE);
		await draftCoursePage(
			adminPage("/admin/courses/draft", {
				form: { do: "draft-course", text: "Fire safety", audience: "Drivers" },
			}),
		);
		expect(calls.find((c) => c.method === "POST")?.body).toEqual({
			text: "Fire safety",
			audience: "Drivers",
		});

		const neither = await draftCoursePage(
			adminPage("/admin/courses/draft", {
				form: { do: "draft-course", text: "", audience: "Drivers" },
			}),
		);
		expect(neither.data?.error).toBe("Choose a document or paste its text: one of the two.");
		expect(neither.data?.values.audience).toBe("Drivers");
	});

	it("says in plain words that AI is off when the budget is", async () => {
		monopane(
			{
				"POST /courses/drafts": refusal(
					409,
					"AI features are off in this environment: an owner or admin sets a monthly AI budget to turn them on (setAiBudget)",
					"AI_BUDGET_REACHED",
				),
			},
			WRITE,
		);
		const result = await draftCoursePage(
			adminPage("/admin/courses/draft", {
				form: { do: "draft-course", text: "Fire safety", audience: "Drivers" },
			}),
		);
		expect(result.data?.error).toContain("sets the monthly AI budget in Settings.");
	});

	it("shows the draft while it is written, and opens it once it is", async () => {
		monopane({ "GET /jobs/job_1": job("running", 20) }, WRITE);
		const running = await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"));
		expect(running.data?.drafting?.from).toBe("fire.pdf");
		expect(running.data?.drafting?.seconds).toBeGreaterThanOrEqual(20);

		monopane({ "GET /jobs/job_1": job("completed", 90, { result: { courseId: "crs_1" } }) }, WRITE);
		const done = await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"));
		expect(location(done)).toMatch(/^\/admin\/courses\/crs_1\?done=Draft/);
	});

	it("says on the finished draft what was read of the document and what was not", async () => {
		const kept = async (source: Record<string, unknown>) => {
			monopane(
				{
					"GET /jobs/job_1": job("completed", 90, {
						payload: { source },
						result: { courseId: "crs_1" },
					}),
				},
				WRITE,
			);
			const done = await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"));
			return new URL(location(done) ?? "", "http://localhost").searchParams.get("keep");
		};
		expect(
			await kept({ kind: "pptx", pages: 10, littleText: 3, hiddenSlides: 2, speakerNotes: true }),
		).toBe(
			"The speaker notes were used too, not only what the slides show. 2 hidden slides were left out. 3 slides held too little text to use: pictures and scans are not read.",
		);
		expect(await kept({ kind: "pdf", pages: 8, littleText: 2 })).toBeNull();
		expect(await kept({ kind: "text", pages: null })).toBeNull();
	});

	it("says why a draft was not made, in plain words only", async () => {
		monopane(
			{
				"GET /jobs/job_1": job("failed", 60, {
					error: "The draft could not be made this time: try again.",
				}),
			},
			WRITE,
		);
		expect((await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"))).data?.error).toBe(
			"The draft could not be made this time: try again.",
		);
		monopane(
			{ "GET /jobs/job_1": job("failed", 60, { error: "budget spent (setAiBudget)" }) },
			WRITE,
		);
		expect((await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"))).data?.error).toBe(
			"The draft could not be made. Try again.",
		);
		monopane({ "GET /jobs/job_1": job("running", 3600) }, WRITE);
		expect((await draftCoursePage(adminPage("/admin/courses/draft?job=job_1"))).data?.error).toBe(
			"The draft stopped before it was finished. Try again.",
		);
	});
});
