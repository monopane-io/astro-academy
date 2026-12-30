import { afterEach, describe, expect, it, vi } from "vitest";
import { APPROVAL_REQUIRED } from "../../src/lib/admin/api";
import { courseOutlinePage } from "../../src/lib/admin/content";
import { reviewPage } from "../../src/lib/admin/review";
import { canToggle, flip, toggleLabel } from "../../src/lib/admin/state";
import { adminPage, json, list, location, monopane, refusal } from "./admin-harness";

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const PUBLISH = "project.content.publish";
const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T10:00:00Z`;

/** A project asking for approval, with one of each kind in review. */
const answers = (permissions: string[]) => ({
	"GET ": json({ id: "prj_test", contentApproval: true, permissions }),
	"GET /courses": list([
		{ id: "crs_1", title: "Safety", status: "in_review", updatedAt: at(1) },
		{ id: "crs_2", title: "Fire", status: "published", updatedAt: at(2) },
	]),
	"GET /modules": list([
		{ id: "mod_1", courseId: "crs_2", title: "Exits", status: "in_review", updatedAt: at(3) },
	]),
	"GET /lessons": list([
		{ id: "lsn_1", courseId: "crs_2", title: "Alarms", status: "in_review", updatedAt: at(4) },
	]),
	"GET /activities": list([
		{
			id: "act_1",
			courseId: "crs_2",
			lessonId: "lsn_2",
			title: "Quiz",
			status: "in_review",
			updatedAt: at(5),
		},
	]),
	"GET /paths": list([{ id: "pth_1", title: "Onboarding", status: "in_review", updatedAt: at(6) }]),
});

describe("the Review page", () => {
	it("lists everything in review, newest change first, each with its course and editor", async () => {
		const calls = monopane(answers([PUBLISH]));
		const { data } = await reviewPage(adminPage("/admin/review"));
		expect(data?.canApprove).toBe(true);
		expect(
			data?.items.map((item) => [item.kindLabel, item.title, item.courseTitle, item.editHref]),
		).toEqual([
			["Learning path", "Onboarding", null, "/admin/paths/pth_1"],
			["Activity", "Quiz", "Fire", "/admin/courses/crs_2/lessons/lsn_2/activities/act_1"],
			["Lesson", "Alarms", "Fire", "/admin/courses/crs_2/lessons/lsn_1"],
			["Module", "Exits", "Fire", "/admin/courses/crs_2/modules/mod_1"],
			["Course", "Safety", null, "/admin/courses/crs_1"],
		]);
		for (const path of ["/modules", "/lessons", "/activities", "/paths"]) {
			expect(calls.find((call) => call.path === path)?.query.get("status")).toBe("in_review");
		}
	});

	it("knows when what waits was left over from approval, and not when it cannot tell", async () => {
		const off = json({ id: "prj_test", contentApproval: false, permissions: [] });
		for (const [project, approvalOff] of [
			[off, true],
			[answers([])["GET "], false],
			[refusal(500, "Down"), false],
		] as const) {
			monopane({ ...answers([]), "GET ": project });
			const { data } = await reviewPage(adminPage("/admin/review"));
			expect(data?.approvalOff).toBe(approvalOff);
		}
	});

	it("is read-only for someone who may not approve", async () => {
		monopane(answers(["project.content.write"]));
		const { data } = await reviewPage(adminPage("/admin/review"));
		expect(data?.canApprove).toBe(false);
		expect(data?.canSubmit).toBe(true);
		expect(data?.items).toHaveLength(5);
	});

	it("approves and sends back at the part's own address", async () => {
		const calls = monopane({ "PATCH /courses/crs_2/lessons/lsn_2/activities/act_1": {} });
		const form = { kind: "activity", id: "act_1", courseId: "crs_2", lessonId: "lsn_2" };
		const approved = await reviewPage(
			adminPage("/admin/review", { form: { do: "approve", ...form } }),
		);
		expect(location(approved)).toBe("/admin/review?done=Approved%20and%20published");
		expect(calls.at(-1)?.body).toEqual({ status: "published" });
		await reviewPage(adminPage("/admin/review", { form: { do: "send-back", ...form } }));
		expect(calls.at(-1)?.body).toEqual({ status: "draft" });
	});
});

describe("publishing while the academy asks for approval", () => {
	it("submits a lesson for review when the person may not approve", async () => {
		const calls = monopane({
			"GET ": json({ id: "prj_test", contentApproval: true, permissions: [] }),
			"PATCH /courses/crs_1/lessons/lsn_1": {},
		});
		const form = { do: "toggle-lesson", id: "lsn_1", status: "draft" };
		await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { form, params: { courseId: "crs_1" } }),
		);
		expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { status: "in_review" } });
	});

	it("publishes it for someone who may approve", async () => {
		const calls = monopane({
			"GET ": json({ id: "prj_test", contentApproval: true, permissions: [PUBLISH] }),
			"PATCH /courses/crs_1/lessons/lsn_1": {},
		});
		const form = { do: "toggle-lesson", id: "lsn_1", status: "in_review" };
		await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { form, params: { courseId: "crs_1" } }),
		);
		expect(calls.at(-1)).toMatchObject({ method: "PATCH", body: { status: "published" } });
	});

	it("shows Monopane's refusal in plain words", async () => {
		monopane({
			...answers([]),
			"PATCH /courses/crs_1": refusal(
				403,
				"This project publishes content after approval: submit a draft with status in_review",
				"APPROVAL_REQUIRED",
			),
		});
		const form = { do: "approve", kind: "course", id: "crs_1" };
		const { data } = await reviewPage(adminPage("/admin/review", { form }));
		expect(data?.error).toBe(APPROVAL_REQUIRED);
	});

	it("offers a take-down to an approver and when approval is off, not to someone who may not approve", () => {
		expect(canToggle("published", true)).toBe(false);
		expect(canToggle("published", false)).toBe(true);
		expect(canToggle("draft", true)).toBe(true);
		expect(canToggle("in_review", true)).toBe(true);
	});

	it("names each button by the state it is in", () => {
		expect([flip("draft", true), toggleLabel("draft", true)]).toEqual([
			"in_review",
			"Submit for review",
		]);
		expect([flip("in_review", true), toggleLabel("in_review", true)]).toEqual([
			"draft",
			"Withdraw from review",
		]);
		expect([flip("in_review", false), toggleLabel("in_review", false)]).toEqual([
			"published",
			"Publish",
		]);
		expect([flip("draft", false), flip("published", true)]).toEqual(["published", "draft"]);
	});
});
