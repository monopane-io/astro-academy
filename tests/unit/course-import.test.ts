import { afterEach, describe, expect, it, vi } from "vitest";
import { importCoursePage } from "../../src/lib/admin/course-import";
import { adminPage, monopane, refusal } from "./admin-harness";

/** Importing a course from an export file (`/admin/courses/import`), against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const WRITE = ["project.content.write"];
const exported = JSON.stringify({ schemaVersion: 1, course: { title: "Safety", slug: "safety" } });
const file = (body = exported) => new File([body], "safety.json", { type: "application/json" });
const send = (form: Record<string, unknown>) =>
	importCoursePage(adminPage("/admin/courses/import", { form: { do: "import-course", ...form } }));

describe("Import a course", () => {
	it("sends the file with the slug given, and lists what was left out", async () => {
		const calls = monopane(
			{
				"POST /courses/import": {
					course: { id: "crs_new", title: "Safety" },
					leftOut: [{ id: "act_1", reason: "A prerequisite" }],
				},
			},
			WRITE,
		);
		const { data } = (await send({ file: file(), slug: "safety-2" })) as {
			data: { imported: unknown };
		};
		expect(calls.find((c) => c.method === "POST")?.body).toEqual({
			schemaVersion: 1,
			course: { title: "Safety", slug: "safety-2" },
		});
		expect(data.imported).toEqual({
			courseId: "crs_new",
			title: "Safety",
			leftOut: [{ id: "act_1", reason: "A prerequisite" }],
		});
	});

	it("asks for another slug when one is in use, and refuses what is not an export", async () => {
		monopane({ "POST /courses/import": refusal(409, "Slug in use", "CONFLICT") }, WRITE);
		const { data } = (await send({ file: file() })) as { data: { error?: string } };
		expect(data.error).toContain('already has the address "safety"');

		const bad = (await send({ file: file("not json") })) as { data: { error?: string } };
		expect(bad.data.error).toContain("not a course export");
	});
});
