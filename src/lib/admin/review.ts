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
	projectOf,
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
	/** The academy no longer asks for approval: what is listed was left over. */
	approvalOff: boolean;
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
 * Everything in review, in five lists whatever the number of courses: each
 * module, lesson and activity says its course (a module shared by several
 * courses, its home course).
 */
export async function inReview(api: AdminApi): Promise<ReviewRow[]> {
	const inReviewOnly = { status: "in_review" };
	const [courses, modules, lessons, activities, paths] = await Promise.all([
		api.all<ApiItem>("/courses"),
		api.all<ApiItem & { courseId: string }>("/modules", inReviewOnly),
		api.all<ApiItem & { courseId: string }>("/lessons", inReviewOnly),
		api.all<ApiItem & { courseId: string; lessonId: string }>("/activities", {
			...inReviewOnly,
			fields: "summary",
		}),
		api.all<ApiItem>("/paths", inReviewOnly),
	]);
	const titles = new Map(courses.map((course) => [course.id, course.title]));
	const row = (
		kind: Kind,
		item: ApiItem,
		editHref: string,
		courseId: string | null = null,
		lessonId: string | null = null,
	): ReviewRow => ({
		kind,
		kindLabel: KIND_LABELS[kind],
		id: item.id,
		title: item.title,
		courseTitle: courseId ? (titles.get(courseId) ?? null) : null,
		courseId,
		lessonId,
		changedOn: longDate(item.updatedAt),
		updatedAt: item.updatedAt,
		editHref,
	});
	const href = (courseId: string) => `/admin/courses/${courseId}`;
	return [
		...courses
			.filter((course) => course.status === "in_review")
			.map((course) => row("course", course, href(course.id))),
		...modules.map((item) =>
			row("module", item, `${href(item.courseId)}/modules/${item.id}`, item.courseId),
		),
		...lessons.map((item) =>
			row("lesson", item, `${href(item.courseId)}/lessons/${item.id}`, item.courseId),
		),
		...activities.map((item) =>
			row(
				"activity",
				item,
				`${href(item.courseId)}/lessons/${item.lessonId}/activities/${item.id}`,
				item.courseId,
				item.lessonId,
			),
		),
		...paths.map((item) => row("path", item, `/admin/paths/${item.id}`)),
	].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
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
		// Read here, not from `adminApproval`, which is off when the read fails.
		const project = await projectOf<{ contentApproval?: boolean; permissions?: string[] }>(
			api,
		).catch(() => null);
		return {
			approvalOff: project?.contentApproval === false,
			items: await inReview(api),
			canApprove: await mayChange(context, "project.content.publish"),
			canSubmit: await mayChange(context, "project.content.write"),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
