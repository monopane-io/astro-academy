import { afterEach, describe, expect, it, vi } from "vitest";
import { assignmentsPage, reportPage } from "../../src/lib/admin/training";
import { adminPage, list, monopane } from "./admin-harness";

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
