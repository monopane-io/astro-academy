import { afterEach, describe, expect, it, vi } from "vitest";
import { courseOutlinePage } from "../../src/lib/admin/content";
import { type Call, adminPage, list, location, monopane } from "./admin-harness";

/**
 * A course or a module that is one SCORM package: its course page shows the
 * package, and replaces it, with no lesson page to open.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const lesson = (id: string, moduleId: string | null, status = "published", position = 0) => ({
	id,
	title: `Lesson ${id}`,
	moduleId,
	position,
	status,
});
const scorm = (id: string, lessonId: string) => ({
	id,
	lessonId,
	title: `Package ${id}`,
	type: "scorm",
	config: {},
	position: 0,
	status: "published",
});
const PACKAGE = {
	version: "1.2",
	edition: null,
	title: "Hello, SCORM",
	launchPath: "index.html",
	scoCount: 1,
	fileCount: 3,
	size: 2048,
	uploadedAt: "2026-12-01T00:00:00Z",
};

function course(modules: unknown[], lessons: unknown[], activities: unknown[], more = {}) {
	return monopane(
		{
			"GET /courses/crs_1": { id: "crs_1", title: "Safety", slug: "safety", status: "published" },
			"GET /courses/crs_1/modules": list(modules),
			"GET /courses/crs_1/lessons": list(lessons),
			"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
			"GET /courses/crs_1/checks": { ready: true, findings: [] },
			"GET /payments": { connected: false },
			"GET /activities": list(activities),
			// Each module is in this course only.
			...Object.fromEntries(
				(modules as { id: string }[]).map((m) => [
					`GET /modules/${m.id}`,
					{ courseIds: ["crs_1"] },
				]),
			),
			...more,
		},
		["project.content.write"],
	);
}

const page = (form?: Record<string, string>) =>
	courseOutlinePage(adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" }, form }));

describe("a course that is one SCORM package", () => {
	it("shows the package's facts on its page", async () => {
		course([], [lesson("lsn_1", null)], [scorm("act_1", "lsn_1")], {
			"GET /courses/crs_1/lessons/lsn_1/activities/act_1/package": PACKAGE,
		});
		const result = await page();
		expect(result.data?.package).toMatchObject({ lessonId: "lsn_1", activityId: "act_1" });
		expect(result.data?.package?.facts?.items).toContainEqual({ name: "SCORM", value: "1.2" });
		expect(result.data?.sections.every((section) => section.package === null)).toBe(true);
	});

	it("stays one beside a draft lesson, and is not one when its lesson holds more", async () => {
		course(
			[],
			[lesson("lsn_1", null), lesson("lsn_2", null, "draft", 1)],
			[scorm("act_1", "lsn_1")],
			{ "GET /courses/crs_1/lessons/lsn_1/activities/act_1/package": PACKAGE },
		);
		// A draft beside it changes nothing learners see.
		expect((await page()).data?.package?.activityId).toBe("act_1");
		vi.unstubAllGlobals();
		course(
			[],
			[lesson("lsn_1", null)],
			[scorm("act_1", "lsn_1"), { ...scorm("act_2", "lsn_1"), type: "reading" }],
		);
		expect((await page()).data?.package).toBeNull();
	});

	it("replaces the package from the course page and comes back to it", async () => {
		const calls: Call[] = course([], [lesson("lsn_1", null)], [scorm("act_1", "lsn_1")], {
			"POST /courses/crs_1/lessons/lsn_1/activities/act_1/package": {
				uploadUrl: "https://upload.example.com/zip",
			},
			"POST /courses/crs_1/lessons/lsn_1/activities/act_1/package/complete": PACKAGE,
		});
		const address = await page({
			do: "package-address",
			lessonId: "lsn_1",
			activityId: "act_1",
			size: "2048",
		});
		expect(await address.response?.json()).toEqual({
			uploadUrl: "https://upload.example.com/zip",
			headers: {},
		});
		const done = await page({ do: "complete-package", lessonId: "lsn_1", activityId: "act_1" });
		expect(location(done)).toMatch(/^\/admin\/courses\/crs_1\?/);
		expect(calls.map((call) => `${call.method} ${call.path}`)).toContain(
			"POST /courses/crs_1/lessons/lsn_1/activities/act_1/package/complete",
		);
	});
});

describe("a module that is one SCORM package", () => {
	it("is shown on its row; a module of two lessons is not", async () => {
		course(
			[
				{ id: "mod_1", title: "Basics", position: 0, status: "published" },
				{ id: "mod_2", title: "More", position: 1, status: "published" },
				{ id: "mod_3", title: "Draft", position: 2, status: "draft" },
			],
			[
				lesson("lsn_1", "mod_1"),
				lesson("lsn_2", "mod_2"),
				lesson("lsn_3", "mod_2", "published", 1),
				lesson("lsn_4", "mod_3"),
			],
			[
				scorm("act_1", "lsn_1"),
				scorm("act_2", "lsn_2"),
				scorm("act_3", "lsn_3"),
				scorm("act_4", "lsn_4"),
			],
		);
		const result = await page();
		expect(result.data?.package).toBeNull();
		const [basics, more, draft] = result.data?.sections ?? [];
		expect(basics?.package).toMatchObject({
			activityId: "act_1",
			href: "/admin/courses/crs_1/lessons/lsn_1/activities/act_1",
		});
		expect(more?.package).toBeNull();
		// Learners do not see a draft module.
		expect(draft?.package).toBeNull();
	});
});
