import { describe, expect, it } from "vitest";
import {
	ADMIN_SKELETONS,
	USER_SKELETONS,
	betweenLessons,
	skeletonFor,
} from "../../src/lib/skeleton";

/**
 * The moment a link is followed, the page gives way to the shape of the page
 * coming. Which shape follows from the address alone.
 */
describe("skeletonFor", () => {
	it.each([
		["/", "catalogue"],
		["/courses/hello-world", "course"],
		["/courses/hello-world/", "course"],
		["/paths/my-first-path", "course"],
		["/courses/hello-world/lsn_abc", "lesson"],
		["/courses/hello-world/complete", "page"],
		["/paths/my-first-path/complete", "page"],
		["/my-learning", "learning"],
		["/my-learning/team", "learning"],
		["/my-learning/agent", "page"],
		["/credentials/ABCD-1234", "page"],
		["/admin", "admin-list"],
		["/admin/courses", "admin-list"],
		["/admin/users", "admin-list"],
		["/admin/training/assignments", "admin-list"],
		["/admin/users/single-sign-on", "admin-list"],
		["/admin/courses/crs_1/dispatches", "admin-list"],
		["/admin/courses/crs_1", "admin-item"],
		["/admin/courses/crs_1/lessons/lsn_1", "admin-item"],
		["/admin/users/usr_1", "admin-item"],
		["/admin/courses/new", "admin-form"],
		["/admin/courses/crs_1/details", "admin-form"],
		["/admin/users/usr_1/work", "admin-form"],
		["/admin/settings", "admin-form"],
		["/admin/settings/domain", "admin-form"],
		["/admin/courses/crs_1/lessons/lsn_1/activities/act_1/questions/q_1", "admin-form"],
		["/admin/courses/crs_1/preview", "course"],
		["/admin/courses/crs_1/preview/lsn_1", "lesson"],
	])("%s is %s", (path, kind) => {
		expect(skeletonFor(path)).toBe(kind);
	});

	it.each([
		"/courses/hello-world/lsn_abc/play/act_abc",
		"/sign-in",
		"/sign-out",
		"/signed-out",
		"/auth/verify",
		"/admin/sign-in",
		"/admin/callback",
	])("%s has none: it has a layout of its own", (path) => {
		expect(skeletonFor(path)).toBeNull();
	});

	it("names only shapes the layouts carry", () => {
		const carried = new Set<string>([...USER_SKELETONS, ...ADMIN_SKELETONS]);
		for (const path of [
			"/",
			"/courses/a",
			"/courses/a/b",
			"/my-learning",
			"/x",
			"/admin",
			"/admin/a/b",
			"/admin/courses/new",
		]) {
			expect(carried.has(skeletonFor(path) ?? "")).toBe(true);
		}
	});
});

/**
 * From one lesson to another of the same course, the course contents stay
 * and only the lesson gives way to its shape.
 */
describe("betweenLessons", () => {
	it.each([
		["/courses/a/lsn_1", "/courses/a/lsn_2"],
		["/courses/a/lsn_1/", "/courses/a/lsn_2"],
		["/admin/courses/crs_1/preview/lsn_1", "/admin/courses/crs_1/preview/lsn_2"],
	])("%s to %s is", (from, to) => {
		expect(betweenLessons(from, to)).toBe(true);
	});

	it.each([
		["/courses/a/lsn_1", "/courses/b/lsn_2"],
		["/courses/a", "/courses/a/lsn_1"],
		["/courses/a/lsn_1", "/courses/a"],
		["/courses/a/lsn_1", "/courses/a/complete"],
		["/courses/a/lsn_1", "/admin/courses/crs_1/preview/lsn_1"],
		["/admin/courses/crs_1/preview/lsn_1", "/admin/courses/crs_2/preview/lsn_1"],
	])("%s to %s is not", (from, to) => {
		expect(betweenLessons(from, to)).toBe(false);
	});
});
