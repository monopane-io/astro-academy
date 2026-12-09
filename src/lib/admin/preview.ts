/**
 * Preview as a learner, for the admin area: a course and its lessons drawn
 * by the very blocks a learner's pages use, from the admin's own token, so
 * drafts show too (archived parts do not). Nobody is enrolled: no user,
 * enrolment, progress, quiz attempt or anything else is made or recorded.
 * The buttons a learner would press are shown, turned off, and the page
 * answers a form sent to it by drawing itself again, sending nothing.
 * With `?language=fr` it shows the course in that language, its draft
 * translation included (the Translations tab's "Preview in French").
 */
import type { Activity, Course, Lesson, Module } from "@monopane/sdk";
import type { LiveSessionState } from "../live-session";
import { objectivesOf } from "../metadata";
import type { LiveSession, OutlineSection } from "../monopane";
import {
	type ActivityView,
	type CourseCard,
	type Outline,
	type PageContext,
	type PageResult,
	activityView,
	courseCard,
	lessonDuration,
	outline,
	releaseNotes,
} from "../pages";
import type { AdminApi } from "./api";
import { byPosition } from "./content";
import { found, signedIn } from "./pages";

const shown = (item: { status?: string }) => item.status !== "archived";

/** Where each part of a course's preview is. */
const previewPath = (courseId: string) => `/admin/courses/${courseId}/preview`;

/** The language asked for (`?language=fr`): Monopane's reads in it, drafts included, and the link that keeps it. */
function inLanguage(url: URL) {
	let language: string | null = null;
	try {
		// A tag that is not a language shows the course in its own.
		language = Intl.getCanonicalLocales(url.searchParams.get("language") ?? [])[0] ?? null;
	} catch {}
	return {
		query: (language ? { language, drafts: "true" } : {}) as Record<string, string>,
		keep: (href: string) => (language ? `${href}?language=${encodeURIComponent(language)}` : href),
	};
}

/**
 * A course's lessons in order, as a learner's outline has them, drafts
 * included: lessons outside a module first, then each module with its own.
 */
async function previewOutline(
	api: AdminApi,
	courseId: string,
	query: Record<string, string>,
): Promise<OutlineSection[]> {
	const [modules, lessons] = await Promise.all([
		api.all<Module>(`/courses/${courseId}/modules`, query),
		api.all<Lesson>(`/courses/${courseId}/lessons`, query),
	]);
	const liveModules = modules.filter(shown).sort(byPosition);
	const liveLessons = lessons.filter(shown).sort(byPosition);
	const sections: OutlineSection[] = [];
	// As learners' pages: a lesson of a module that is not shown is not shown.
	const loose = liveLessons.filter((lesson) => !lesson.moduleId);
	if (loose.length > 0) sections.push({ module: null, lessons: loose });
	for (const module of liveModules) {
		const inModule = liveLessons.filter((lesson) => lesson.moduleId === module.id);
		if (inModule.length > 0) sections.push({ module, lessons: inModule });
	}
	return sections;
}

/** What every preview page carries. */
interface PreviewFrame {
	/** The course in the editor, to go back to. */
	editHref: string;
	/** Drafts are shown: the course, or some of what is in it, is not published. */
	hasDrafts: boolean;
}

export interface CoursePreview extends PreviewFrame {
	course: CourseCard;
	outline: Outline[];
	/** The first lesson's preview; null with none. */
	startHref: string | null;
}

export function coursePreviewPage(context: PageContext): Promise<PageResult<CoursePreview>> {
	return signedIn(context, async (api) => {
		const courseId = context.params.courseId ?? "";
		const { query, keep } = inLanguage(context.url);
		const course = await found(
			context,
			api.get<Course>(`/courses/${encodeURIComponent(courseId)}`, query),
		);
		if (course instanceof Response) return course;
		const sections = await previewOutline(api, course.id, query);
		const lessons = sections.flatMap((section) => section.lessons);
		const here = previewPath(course.id);
		return {
			course: courseCard(course, context.locals),
			// Every lesson is shown; one that opens later for a learner says when.
			outline: outline(course, sections, new Map(), context.locals, undefined, {
				hrefOf: (lessonId) => keep(`${here}/${lessonId}`),
				notes: releaseNotes(course, sections, context.locals),
			}),
			startHref: lessons[0] ? keep(`${here}/${lessons[0].id}`) : null,
			editHref: `/admin/courses/${course.id}`,
			hasDrafts:
				course.status !== "published" ||
				sections.some(
					(section) =>
						(section.module && section.module.status !== "published") ||
						section.lessons.some((lesson) => lesson.status !== "published"),
				),
		};
	});
}

export interface LessonPreview extends PreviewFrame {
	course: { title: string; href: string };
	lesson: {
		title: string;
		description: string | null;
		objectives: string[];
		duration: string | null;
		draft: boolean;
		/** For a learner it opens later: when, in words ("Opens 7 days after enrolling"). */
		opens: string | null;
	};
	action: string;
	outline: Outline[];
	activities: ActivityView[];
	previous: { title: string; href: string } | null;
	following: { title: string; href: string } | null;
}

export function lessonPreviewPage(context: PageContext): Promise<PageResult<LessonPreview>> {
	return signedIn(context, async (api) => {
		const courseId = context.params.courseId ?? "";
		const { query, keep } = inLanguage(context.url);
		const course = await found(
			context,
			api.get<Course>(`/courses/${encodeURIComponent(courseId)}`, query),
		);
		if (course instanceof Response) return course;
		const sections = await previewOutline(api, course.id, query);
		const lessons = sections.flatMap((section) => section.lessons);
		const index = lessons.findIndex((item) => item.id === context.params.lessonId);
		const lesson = lessons[index];
		if (!lesson) return context.rewrite("/404");
		const here = previewPath(course.id);
		// As a learner's page asks for them: without quiz answer keys.
		const activities = (
			await api.all<Activity>(`/courses/${course.id}/lessons/${lesson.id}/activities`, {
				...query,
				answers: "omit",
			})
		)
			.filter(shown)
			.sort(byPosition);
		// Each live session's coming times, as a learner sees them, with no place of the admin's.
		const live = new Map<string, LiveSessionState | null>(
			await Promise.all(
				activities
					.filter((activity) => (activity.type as string) === "live_session")
					.map(async (activity) => {
						const read = await api
							.get<{ data: LiveSession[] }>(
								`/courses/${course.id}/lessons/${lesson.id}/activities/${activity.id}/live-sessions`,
							)
							.catch(() => null);
						return [activity.id, read && { sessions: read.data, registrations: [] }] as const;
					}),
			),
		);
		const link = (item: Lesson | undefined) =>
			item ? { title: item.title, href: keep(`${here}/${item.id}`) } : null;
		const notes = releaseNotes(course, sections, context.locals);
		return {
			course: { title: course.title, href: keep(here) },
			lesson: {
				title: lesson.title,
				description: lesson.description ?? null,
				objectives: objectivesOf(lesson),
				duration: lessonDuration(lesson, context.locals.t),
				draft: lesson.status !== "published",
				opens: notes.get(lesson.id) ?? null,
			},
			// A form sent here (a button can be enabled in the browser's tools)
			// draws the page again and sends nothing.
			action: keep(`${here}/${lesson.id}`),
			outline: outline(course, sections, new Map(), context.locals, lesson.id, {
				hrefOf: (lessonId) => keep(`${here}/${lessonId}`),
				notes,
			}),
			activities: activities
				.map((activity) =>
					activityView(
						activity,
						context.locals,
						undefined,
						null,
						new Map(),
						new Map(),
						null,
						new Map(),
						new Map(),
						null,
						new Map(),
						undefined,
						true,
						new Map(),
						{ states: live, here: "", refused: null },
					),
				)
				.filter((view): view is ActivityView => view !== null),
			previous: link(lessons[index - 1]),
			following: link(lessons[index + 1]),
			editHref: `/admin/courses/${course.id}/lessons/${lesson.id}`,
			hasDrafts:
				course.status !== "published" ||
				lesson.status !== "published" ||
				sections.some(
					(section) =>
						section.lessons.includes(lesson) &&
						!!section.module &&
						section.module.status !== "published",
				) ||
				activities.some((activity) => activity.status !== "published"),
		};
	});
}
