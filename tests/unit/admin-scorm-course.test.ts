import { afterEach, describe, expect, it, vi } from "vitest";
import { scormCoursePage } from "../../src/lib/admin/scorm-course";
import { adminPage, monopane } from "./admin-harness";

/**
 * Courses from SCORM zips where courses are made (src/lib/admin/scorm-course.ts):
 * what each way in asks Monopane for, and "Learners take the modules in order".
 */

afterEach(() => {
	vi.unstubAllGlobals();
});

const WRITE = ["project.content.write"];
const zips = JSON.stringify([
	{ name: "01-intro.zip", size: 10 },
	{ name: "02-more.zip", size: 20 },
]);

describe("SCORM zips where courses are made", () => {
	it("asks for the right kind of import from each way in", async () => {
		const asked = async (path: string, form: Record<string, string>) => {
			const calls = monopane(
				{
					"GET /courses/crs_1": { id: "crs_1", title: "Safety", slug: "safety", status: "draft" },
					"GET /courses/crs_1/modules/mod_1": { id: "mod_1", title: "Fire" },
					"POST /imports/scorm": { job: { id: "job_1" }, uploads: [] },
				},
				WRITE,
			);
			await scormCoursePage(
				adminPage(path, { form: { do: "package-addresses", packages: zips, ...form } }),
			);
			return calls.find((call) => call.method === "POST")?.body;
		};
		const packages = [
			{ fileName: "01-intro.zip", size: 10 },
			{ fileName: "02-more.zip", size: 20 },
		];
		expect(await asked("/admin/courses/scorm", { publish: "on" })).toEqual({
			packages,
			status: "published",
		});
		expect(
			await asked("/admin/courses/scorm?as=modules", { publish: "on", courseTitle: "Safety" }),
		).toEqual({ packages, status: "published", as: "modules", courseTitle: "Safety" });
		expect(await asked("/admin/courses/scorm?as=modules&course=crs_1", {})).toEqual({
			packages,
			status: "draft",
			as: "modules",
			courseId: "crs_1",
		});
		expect(await asked("/admin/courses/scorm?as=lesson&course=crs_1&module=mod_1", {})).toEqual({
			packages,
			status: "draft",
			as: "lesson",
			courseId: "crs_1",
			moduleId: "mod_1",
		});
	});

	it("takes the new course's modules in order when the box is ticked, and opens it as a learner", async () => {
		const calls = monopane(
			{
				"POST /imports/scorm/job_1/complete": {
					id: "job_1",
					status: "completed",
					result: {
						packages: [
							{
								fileName: "01-intro.zip",
								courseId: "crs_new",
								moduleId: "mod_a",
								title: "Intro",
								status: "published",
								error: null,
							},
						],
					},
				},
				"PATCH /courses/crs_new": { id: "crs_new" },
				"GET /courses/crs_new": {
					id: "crs_new",
					title: "Intro",
					slug: "intro",
					status: "published",
				},
			},
			WRITE,
		);
		const result = await scormCoursePage(
			adminPage("/admin/courses/scorm?as=modules", {
				form: { do: "complete-packages", job: "job_1", sequential: "on" },
			}),
		);
		expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ sequential: true });
		expect(result.data?.packages?.[0]).toMatchObject({
			course: { href: "/admin/courses/crs_new#mod_a" },
			learnerHref: "/courses/intro",
		});
	});

	it("offers a viewer no form, and starts no upload for one", async () => {
		const calls = monopane({}, []);
		const page = await scormCoursePage(adminPage("/admin/courses/scorm"));
		expect(page.data?.canChange).toBe(false);
		const asked = await scormCoursePage(
			adminPage("/admin/courses/scorm", { form: { do: "package-addresses", packages: zips } }),
		);
		expect(asked.response?.status).toBe(400);
		expect(calls.some((call) => call.method === "POST")).toBe(false);
	});
});
