/**
 * The page skeleton shown the moment a link is followed (PageSkeleton,
 * src/layouts/Document.astro): the shape of the page on its way, in grey,
 * until it arrives. Which shape follows from the address alone, except from
 * one lesson to another of the same course (`betweenLessons`).
 *
 * The user pages (Base and Lesson layouts) carry the user shapes, and the
 * admin area carries the admin ones; a link from one to the other finds no
 * shape where it is, and shows the line across the top only.
 */

export const USER_SKELETONS = [
	"catalogue",
	"course",
	"lesson",
	"lesson-body",
	"learning",
	"page",
] as const;
export const ADMIN_SKELETONS = ["admin-list", "admin-item", "admin-form"] as const;

export type SkeletonKind = (typeof USER_SKELETONS)[number] | (typeof ADMIN_SKELETONS)[number];

/** Shapes that use the page's full width, as the catalogue and a lesson do. */
export const WIDE_SKELETONS: ReadonlySet<SkeletonKind> = new Set(["catalogue", "lesson"]);

/** Admin pages that are one form. */
const ADMIN_FORM =
	/\/(new|draft|details|work|import|assign|reminders|domain|settings|payments|lti|limits)$|\/questions\/[^/]+$/;

/** Admin pages that are a list: a section of the sidebar, or a list under a thing. */
const ADMIN_LIST =
	/^\/admin(\/(courses|paths|users|orders|files|reports|platforms|ready-made|training|training\/assignments|training\/rules|users\/single-sign-on))?$|^\/admin\/courses\/[^/]+\/dispatches$/;

/**
 * The shape for a page, or null for one that has none: signing in and out
 * and a package's player, which have a layout of their own.
 */
export function skeletonFor(pathname: string): SkeletonKind | null {
	const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
	if (path === "/") return "catalogue";
	if (/^\/(sign-in|sign-out|signed-out|auth)(\/|$)/.test(path)) return null;
	if (/^\/admin\/(sign-in|sign-out|callback)$/.test(path)) return null;
	if (/^\/courses\/[^/]+\/[^/]+\/play\/[^/]+$/.test(path)) return null;

	// An admin's preview of a course is the user's page.
	const preview = path.match(/^\/admin\/courses\/[^/]+\/preview(\/[^/]+)?$/);
	if (preview) return preview[1] ? "lesson" : "course";

	if (path.startsWith("/admin")) {
		if (ADMIN_LIST.test(path)) return "admin-list";
		if (ADMIN_FORM.test(path)) return "admin-form";
		return "admin-item";
	}

	if (/^\/courses\/[^/]+$/.test(path) || /^\/paths\/[^/]+$/.test(path)) return "course";
	if (/^\/courses\/[^/]+\/[^/]+$/.test(path) && !path.endsWith("/complete")) return "lesson";
	if (path === "/my-learning" || path === "/my-learning/team") return "learning";
	return "page";
}

/**
 * True from one lesson to another of the same course (or of the same
 * course's preview). The course contents beside the lesson then stay where
 * they are, and only the lesson gives way, to the `lesson-body` shape.
 */
export function betweenLessons(from: string, to: string): boolean {
	if (skeletonFor(from) !== "lesson" || skeletonFor(to) !== "lesson") return false;
	const course = (path: string) => path.replace(/\/+$/, "").replace(/\/[^/]+$/, "");
	return course(from) === course(to);
}
