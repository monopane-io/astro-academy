/**
 * Courses from SCORM packages, where courses are made (`/admin/courses/scorm`):
 *
 * - no `as`: "Add a SCORM course", each zip a new course;
 * - `?as=modules`: "Build a course from SCORM modules", the zips one module
 *   each of a new course, in the order chosen; with `&course=`, "Add modules
 *   from SCORM packages" to that course;
 * - `?as=lesson&course=` (and `&module=`): "Add a lesson from a SCORM
 *   package", one zip.
 *
 * The zips are sent as the import page sends them (`send-packages.ts`), and
 * what became of each is shown as it shows it. "Learners take the modules in
 * order" sets the course's `sequential` once the import is done.
 */
import { forgetContent } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import type { ApiCourse } from "./content";
import { type PackageOutcome, completePackages, packageAddresses } from "./imports";
import { doneMessage, found, minutesLeft, permissionsOf, signedIn, text } from "./pages";

type Mode = "course" | "modules" | "lesson";

export interface ScormCourseData {
	as: Mode;
	title: string;
	description: string;
	canChange: boolean;
	/** The course added to; null when the form makes new ones. */
	course: { title: string; href: string; sequential: boolean } | null;
	/** The module a lesson goes in. */
	module: string | null;
	/** What became of each zip, with the learner's address of a published course. */
	packages: (PackageOutcome & { learnerHref: string | null })[] | null;
	error?: string;
	done?: string;
	minutesLeft: number;
}

const TITLES: Record<Mode, [string, string]> = {
	course: [
		"Add a SCORM course",
		"Each SCORM zip becomes a course with one lesson, titled from its package. Up to 50 at a time and 2 GB in all; one that cannot be used is left out, with why.",
	],
	modules: [
		"Build a course from SCORM modules",
		"One course made of several SCORM zips, each a module with one lesson, in the order you put them. Up to 50 at a time and 2 GB in all.",
	],
	lesson: [
		"Add a lesson from a SCORM package",
		"One SCORM zip becomes a lesson at the end of the course, titled from its package.",
	],
};

/** `/admin/courses/scorm`. */
export function scormCoursePage(context: PageContext): Promise<PageResult<ScormCourseData>> {
	return signedIn(context, async (api, session) => {
		const query = context.url.searchParams;
		const named = query.get("course") ?? "";
		const moduleId = query.get("module") ?? "";
		const as: Mode =
			query.get("as") === "lesson" && named
				? "lesson"
				: query.get("as") === "modules"
					? "modules"
					: "course";
		// New courses are made in course mode: a course named there is not shown.
		const courseId = as === "course" ? "" : named;
		const read = courseId
			? await found(
					context,
					Promise.all([
						api.get<ApiCourse>(`/courses/${encodeURIComponent(courseId)}`),
						as === "lesson" && moduleId
							? api.get<{ title: string }>(
									`/courses/${encodeURIComponent(courseId)}/modules/${encodeURIComponent(moduleId)}`,
								)
							: null,
					]),
				)
			: null;
		if (read instanceof Response) return read;
		const [course, module] = read ?? [null, null];
		const [title, description] =
			as === "modules" && course
				? ["Add modules from SCORM packages", TITLES.modules[1]]
				: TITLES[as];
		const data: ScormCourseData = {
			as,
			title,
			description,
			canChange: (await permissionsOf(api)).has("project.content.write"),
			course: course
				? {
						title: course.title,
						href: `/admin/courses/${course.id}`,
						sequential: course.sequential ?? false,
					}
				: null,
			module: module?.title ?? null,
			packages: null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
		if (context.request.method !== "POST") return data;
		const form = await context.request.formData();
		const whyNot = "Your role in this project lets you see courses, not create or change them.";
		if (text(form, "do") === "package-addresses") {
			// Asked by the page's script, which then sends each zip to Monopane.
			if (!data.canChange) return Response.json({ error: whyNot }, { status: 400 });
			return packageAddresses(
				api,
				form,
				as === "course"
					? {}
					: {
							as,
							...(course ? { courseId: course.id } : {}),
							...(as === "lesson" && moduleId ? { moduleId } : {}),
							...(as === "modules" && !course && text(form, "courseTitle")
								? { courseTitle: text(form, "courseTitle") }
								: {}),
						},
			);
		}
		try {
			if (!data.canChange) throw new AdminRequestFailed(400, whyNot);
			const outcomes = await completePackages(api, text(form, "job"));
			// Shown even if what follows is refused: the zips are in.
			data.packages = outcomes.map((item) => ({ ...item, learnerHref: null }));
			const madeInto = outcomes.find((item) => item.course)?.course?.id;
			const sequential = form.get("sequential") === "on";
			if (as === "modules" && madeInto && sequential !== (course?.sequential ?? false)) {
				await api.send("PATCH", `/courses/${madeInto}`, { sequential });
			}
			// The page is answered, not redirected to, so signedIn does not clear it.
			forgetContent();
			// Each course once: its address for learners, when it is published.
			const ids = new Set(outcomes.flatMap((item) => (item.course ? [item.course.id] : [])));
			const learnerHrefs = new Map(
				await Promise.all(
					[...ids].map(async (id) => {
						const made = await api.get<ApiCourse>(`/courses/${id}`);
						return [id, made.status === "published" ? `/courses/${made.slug}` : null] as const;
					}),
				),
			);
			data.packages = outcomes.map((item) => ({
				...item,
				learnerHref: item.course ? (learnerHrefs.get(item.course.id) ?? null) : null,
			}));
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error = failure.message;
		}
		return data;
	});
}
