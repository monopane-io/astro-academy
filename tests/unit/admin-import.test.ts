import { afterEach, describe, expect, it, vi } from "vitest";
import { importHistoryPage } from "../../src/lib/admin/imports";
import { unplainWords } from "../../src/lib/admin/plain-words";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/**
 * The Import page (src/lib/admin/imports.ts): a file checked line by line
 * and shown in plain words, made only with the plan it was checked with,
 * the course codes, and the packages checked together.
 */

afterEach(() => {
	vi.unstubAllGlobals();
});

const ALL = ["project.enrollments.write", "project.assignments.manage", "project.content.write"];
const COURSES = list([
	{ id: "crs_fire", title: "Fire safety" },
	{ id: "crs_data", title: "Data protection" },
]);

describe("the Import page", () => {
	it("checks a file of completions and lists each line in plain words, changing nothing", async () => {
		const calls = monopane(
			{
				"GET /courses": COURSES,
				"GET /imports/course-map": { data: [{ externalCourseId: "FS-1", courseId: "crs_fire" }] },
				"POST /imports/completions": {
					plan: "p1",
					rows: 3,
					created: 1,
					matched: 0,
					skipped: 0,
					errors: 2,
					ignoredColumns: ["Notes"],
					results: [
						{
							row: 2,
							action: "create",
							externalId: "email:ann@acme.com",
							courseId: "crs_fire",
							reason: null,
						},
						{
							row: 3,
							action: "error",
							externalId: null,
							courseId: null,
							reason: { code: "USER_NOT_FOUND", message: "No user here has this externalId" },
						},
						{
							row: 4,
							action: "error",
							externalId: "email:bo@acme.com",
							courseId: "crs_fire",
							reason: { code: "INVALID_DATA", message: "completedAt is in the future" },
						},
					],
				},
			},
			ALL,
		);
		const file = new File(["email,course,completion date\n"], "done.csv", { type: "text/csv" });
		const result = await importHistoryPage(
			adminPage("/admin/import", { form: { do: "check-records", kind: "completions", file } }),
		);
		const check = result.data?.check;
		expect(calls.find((call) => call.method === "POST")?.body).toMatchObject({ dryRun: true });
		expect(check).toMatchObject({
			kind: "completions",
			plan: "p1",
			changes: true,
			ignored: ["Notes"],
		});
		expect(check?.lines.map((line) => [line.line, line.who, line.course, line.refused])).toEqual([
			[3, "Nobody here", "No course here", true],
			[4, "bo@acme.com", "Fire safety", true],
			[2, "ann@acme.com", "Fire safety", false],
		]);
		expect(check?.lines[1]?.what).toBe("Completion date is in the future.");
		expect(unplainWords(check?.lines.map((line) => line.what).join("\n") ?? "")).toEqual([]);
		expect(result.data?.courses).toEqual([
			{ id: "crs_data", title: "Data protection", codes: "" },
			{ id: "crs_fire", title: "Fire safety", codes: "FS-1" },
		]);
	});

	it("makes the changes with the plan it checked, and says when something changed since", async () => {
		const calls = monopane(
			{
				"GET /courses": COURSES,
				"GET /imports/course-map": { data: [] },
				"POST /imports/assignments": refusal(409, "The records changed", "IMPORT_CHANGED"),
			},
			ALL,
		);
		const result = await importHistoryPage(
			adminPage("/admin/import", {
				form: { do: "apply-records", kind: "assignments", csv: "a,b", plan: "p2" },
			}),
		);
		expect(calls.find((call) => call.method === "POST")?.body).toEqual({
			csv: "a,b",
			dryRun: false,
			expectedPlan: "p2",
		});
		expect(result.data?.error).toMatch(/^Something changed since the file was checked/);
	});

	it("saves the codes typed, and takes out those removed", async () => {
		const calls = monopane(
			{
				"GET /courses": COURSES,
				"GET /imports/course-map": { data: [{ externalCourseId: "FS-1", courseId: "crs_fire" }] },
				"PUT /imports/course-map": { data: [] },
			},
			ALL,
		);
		const result = await importHistoryPage(
			adminPage("/admin/import", {
				form: { do: "save-codes", "codes-crs_fire": "", "codes-crs_data": "DP-1, DP-2" },
			}),
		);
		expect(location(result)).toMatch(/^\/admin\/import\?done=/);
		expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
			entries: [
				{ externalCourseId: "DP-1", courseId: "crs_data" },
				{ externalCourseId: "DP-2", courseId: "crs_data" },
				{ externalCourseId: "FS-1", courseId: null },
			],
		});
	});

	it("says what became of each package", async () => {
		monopane(
			{
				"GET /courses": COURSES,
				"GET /imports/course-map": { data: [] },
				"POST /imports/scorm/job_1/complete": {
					id: "job_1",
					status: "completed",
					result: {
						packages: [
							{
								fileName: "fire.zip",
								courseId: "crs_new",
								title: "Fire safety 2",
								status: "published",
								error: null,
							},
							{
								fileName: "lost.zip",
								courseId: null,
								title: null,
								status: null,
								error: { code: "UPLOAD_NOT_RECEIVED", message: "The zip has not arrived" },
							},
						],
					},
				},
			},
			ALL,
		);
		const result = await importHistoryPage(
			adminPage("/admin/import", { form: { do: "complete-packages", job: "job_1" } }),
		);
		expect(result.data?.packages).toEqual([
			{
				name: "fire.zip",
				course: { id: "crs_new", title: "Fire safety 2", href: "/admin/courses/crs_new" },
				status: "published",
				problem: null,
			},
			{
				name: "lost.zip",
				course: null,
				status: null,
				problem: "The file did not arrive. Add it again.",
			},
		]);
	});

	it("asks for the packages published only when the box is ticked", async () => {
		const sent: unknown[] = [];
		for (const publish of [undefined, "on"]) {
			const calls = monopane(
				{
					"GET /courses": COURSES,
					"GET /imports/course-map": { data: [] },
					"POST /imports/scorm": { job: { id: "job_1" }, uploads: [] },
				},
				ALL,
			);
			await importHistoryPage(
				adminPage("/admin/import", {
					form: {
						do: "package-addresses",
						packages: JSON.stringify([{ name: "fire.zip", size: 10 }]),
						...(publish ? { publish } : {}),
					},
				}),
			);
			sent.push(calls.find((call) => call.method === "POST")?.body);
		}
		expect(sent).toEqual([
			{ packages: [{ fileName: "fire.zip", size: 10 }], status: "draft" },
			{ packages: [{ fileName: "fire.zip", size: 10 }], status: "published" },
		]);
	});

	it("offers a viewer no form, and changes nothing for one", async () => {
		const calls = monopane(
			{ "GET /courses": COURSES, "GET /imports/course-map": { data: [] } },
			[],
		);
		const result = await importHistoryPage(
			adminPage("/admin/import", { form: { do: "save-codes", "codes-crs_fire": "FS-1" } }),
		);
		expect(result.data).toMatchObject({ canRecords: false, canContent: false });
		expect(result.data?.error).toBeDefined();
		expect(calls.some((call) => call.method === "PUT")).toBe(false);
	});
});
