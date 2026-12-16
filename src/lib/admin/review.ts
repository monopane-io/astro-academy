/**
 * Approval before publishing. While the academy asks for it, a person
 * Monopane does not let approve (`project.content.publish`) submits a draft
 * for review instead of publishing it, and an owner or admin publishes it or
 * sends it back. The Review page (/admin/review) lists everything in review,
 * newest change first; state.ts is how every editor shows a part's state and
 * what its publish button does.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	longDate,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

export const REVIEW_PATH = "/admin/review";

// --- The Review page ------------------------------------------------------------

type Kind = "course" | "module" | "lesson" | "activity" | "path";

interface ApiItem {
	id: string;
	title: string;
	status: string;
	updatedAt: string;
}

/** One part in review, as its row shows it. */
export interface ReviewRow {
	kind: Kind;
	/** "Course", "Lesson", ... */
	kindLabel: string;
	id: string;
	title: string;
	/** The course it is in; null for a course or a path. */
	courseTitle: string | null;
	courseId: string | null;
	lessonId: string | null;
	changedOn: string;
	updatedAt: string;
	editHref: string;
}

export interface ReviewData extends AdminPage {
	items: ReviewRow[];
	canApprove: boolean;
	/** May change drafts and submit them; a viewer may not. */
	canSubmit: boolean;
}

const KIND_LABELS: Record<Kind, string> = {
	course: "Course",
	module: "Module",
	lesson: "Lesson",
	activity: "Activity",
	path: "Learning path",
};

/** Where Monopane keeps a part, from what its row's form sends. */
function apiPath(form: FormData): string {
	const id = encodeURIComponent(text(form, "id"));
	const course = `/courses/${encodeURIComponent(text(form, "courseId"))}`;
	switch (text(form, "kind")) {
		case "course":
			return `/courses/${id}`;
		case "module":
			return `${course}/modules/${id}`;
		case "lesson":
			return `${course}/lessons/${id}`;
		case "activity":
			return `${course}/lessons/${encodeURIComponent(text(form, "lessonId"))}/activities/${id}`;
		case "path":
			return `/paths/${id}`;
		default:
			throw new AdminRequestFailed(400, "That is not something this page does.");
	}
}

/**
 * Everything in review: courses, activities and paths from one list each;
 * modules and lessons from each course's own lists, as Monopane lists them
 * only by course.
 */
async function inReview(api: AdminApi): Promise<ReviewRow[]> {
	const [courses, activities, paths] = await Promise.all([
		api.all<ApiItem>("/courses"),
		api.all<ApiItem & { lessonId: string }>("/activities", {
			status: "in_review",
			fields: "summary",
		}),
		api.all<ApiItem>("/paths", { status: "in_review" }),
	]);
	const perCourse = await Promise.all(
		courses.map(async (course) => {
			const base = `/courses/${course.id}`;
			const [modules, lessons] = await Promise.all([
				api.all<ApiItem>(`${base}/modules`, { status: "in_review" }),
				api.all<ApiItem>(`${base}/lessons`),
			]);
			return { course, modules, lessons };
		}),
	);
	const row = (
		kind: Kind,
		item: ApiItem,
		editHref: string,
		course: ApiItem | null = null,
		lessonId: string | null = null,
	): ReviewRow => ({
		kind,
		kindLabel: KIND_LABELS[kind],
		id: item.id,
		title: item.title,
		courseTitle: course?.title ?? null,
		courseId: course?.id ?? null,
		lessonId,
		changedOn: longDate(item.updatedAt),
		updatedAt: item.updatedAt,
		editHref,
	});
	const rows: ReviewRow[] = [];
	const lessonCourse = new Map<string, ApiItem>();
	for (const { course, modules, lessons } of perCourse) {
		const href = `/admin/courses/${course.id}`;
		if (course.status === "in_review") rows.push(row("course", course, href));
		for (const item of modules) {
			rows.push(row("module", item, `${href}/modules/${item.id}`, course));
		}
		for (const lesson of lessons) {
			lessonCourse.set(lesson.id, course);
			if (lesson.status === "in_review") {
				rows.push(row("lesson", lesson, `${href}/lessons/${lesson.id}`, course));
			}
		}
	}
	for (const item of activities) {
		const course = lessonCourse.get(item.lessonId);
		if (!course) continue;
		const href = `/admin/courses/${course.id}/lessons/${item.lessonId}/activities/${item.id}`;
		rows.push(row("activity", item, href, course, item.lessonId));
	}
	for (const item of paths) rows.push(row("path", item, `/admin/paths/${item.id}`));
	// A module shared by several courses, and its lessons, are in each one's lists: listed once.
	const once = new Map(rows.map((item) => [`${item.kind}:${item.id}`, item]));
	return [...once.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function reviewPage(context: PageContext): Promise<PageResult<ReviewData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action !== "approve" && action !== "send-back") {
				throw new AdminRequestFailed(400, "That is not something this page does.");
			}
			const approve = action === "approve";
			await api.send("PATCH", apiPath(form), { status: approve ? "published" : "draft" });
			return go(context, REVIEW_PATH, approve ? "Approved and published" : "Sent back to draft");
		});
		if (result instanceof Response) return result;
		return {
			items: await inReview(api),
			canApprove: await mayChange(context, "project.content.publish"),
			canSubmit: await mayChange(context, "project.content.write"),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
