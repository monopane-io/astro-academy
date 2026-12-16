/**
 * The learning path editor: what the pages under /admin/paths do.
 *
 * A path is courses in order that end in a credential. Each course in it is
 * required (it must be completed to complete the path) or optional, and a
 * path can be taken in order, in which case a course opens only when the
 * required ones before it are completed. A path starts as a draft; users see
 * it, with its published courses, once it is published.
 *
 * As in the course editor, every change is a form post with a `do` field,
 * carried out with the admin's token and answered with a redirect.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import {
	type ApiAchievement,
	type Status,
	achievementFromForm,
	achievementValues,
	byPosition,
	moved,
	optional,
	scheduleFromForm,
	scheduleValues,
	valuesAfter,
	withFreeSlug,
} from "./content";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	submitsForReview,
	text,
} from "./pages";
import { type ItemPrices, itemPrices, priceAction } from "./prices";
import { type State, flip, stateOf, toggledMessage } from "./state";

interface ApiPath {
	id: string;
	title: string;
	slug: string;
	description?: string | null;
	imageUrl: string | null;
	status: Status;
	publishAt?: string | null;
	unpublishAt?: string | null;
	sequential: boolean;
	achievement: ApiAchievement | null;
	courses: { courseId: string; position: number; required: boolean }[];
	updatedAt: string;
}
interface ApiCourse {
	id: string;
	title: string;
	status: Status;
}

const pathsPath = "/admin/paths";
const pathPath = (pathId: string) => `${pathsPath}/${pathId}`;

/** The top of the two pages about a path. */
export interface PathHead {
	id: string;
	title: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	href: string;
	detailsHref: string;
	/** The path as users see it; null while it is a draft. */
	viewHref: string | null;
}

function pathHead(path: ApiPath): PathHead {
	return {
		id: path.id,
		title: path.title,
		published: path.status === "published",
		state: stateOf(path.status),
		href: pathPath(path.id),
		detailsHref: `${pathPath(path.id)}/details`,
		viewHref: path.status === "published" ? `/paths/${path.slug}` : null,
	};
}

// --- The list ----------------------------------------------------------------

export interface AdminPathRow {
	id: string;
	title: string;
	slug: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	courses: number;
	updatedOn: string;
	editHref: string;
}

export interface PathsData extends AdminPage {
	paths: AdminPathRow[];
}

export function pathsPage(context: PageContext): Promise<PageResult<PathsData>> {
	return signedIn(context, async (api, session) => {
		const paths = await api.all<ApiPath>("/paths");
		return {
			paths: paths.map((path) => ({
				id: path.id,
				title: path.title,
				slug: path.slug,
				published: path.status === "published",
				state: stateOf(path.status),
				courses: path.courses.length,
				updatedOn: longDate(path.updatedAt),
				editHref: pathPath(path.id),
			})),
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A new path ----------------------------------------------------------------

export interface NewPathData extends AdminPage {
	values: Record<string, string>;
}

export function newPathPage(context: PageContext): Promise<PageResult<NewPathData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const title = text(form, "title");
			const path = await withFreeSlug(
				title,
				"path",
				(slug) =>
					api.send<ApiPath>("POST", "/paths", {
						title,
						slug,
						description: optional(form, "description"),
						sequential: text(form, "sequential") === "on",
					}),
				"A path already has that address. Try another title.",
			);
			return go(context, pathPath(path.id), "Path created as a draft. Add its courses.");
		});
		if (result instanceof Response) return result;
		return {
			values: result.typed ?? {},
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A path's courses ------------------------------------------------------------

export interface EditorPathCourse {
	id: string;
	title: string;
	/** The course itself: a draft course is in the path but users do not see it. */
	published: boolean;
	required: boolean;
	href: string;
	first: boolean;
	last: boolean;
}

export interface PathCoursesData extends AdminPage {
	path: PathHead;
	sequential: boolean;
	courses: EditorPathCourse[];
	/** Courses that can be added: the project's courses not in the path yet. */
	addable: { id: string; title: string }[];
	/** Its prices, while the academy has Stripe connected (prices.ts): a path sold as one. */
	prices: ItemPrices;
	/** What was typed in a price that was refused, to show it again. */
	typedPrice?: Record<string, string>;
}

type Entry = { courseId: string; required: boolean };

export function pathCoursesPage(context: PageContext): Promise<PageResult<PathCoursesData>> {
	return signedIn(context, async (api, session) => {
		const pathId = context.params.pathId ?? "";
		const base = `/paths/${pathId}`;
		const here = pathPath(pathId);

		const result = await handle(context, async (form) => {
			const priced = await priceAction(api, { pathId }, form);
			if (priced) return go(context, here, priced, "prices");
			const action = text(form, "do");
			if (action === "toggle-path") {
				const status = flip(text(form, "status"), await submitsForReview(context));
				await api.send("PATCH", base, { status });
				return go(context, here, toggledMessage("Path", status));
			}
			const path = await api.get<ApiPath>(base);
			const entries: Entry[] = path.courses
				.sort(byPosition)
				.map(({ courseId, required }) => ({ courseId, required }));
			const id = text(form, "id");
			let next = entries;
			let message = "";
			if (action === "add-course") {
				if (!id) throw new AdminRequestFailed(400, "Choose a course to add.");
				next = [...entries, { courseId: id, required: text(form, "required") !== "no" }];
				message = "Course added";
			} else if (action === "move-course") {
				const order = moved(
					entries.map((entry) => entry.courseId),
					id,
					text(form, "direction"),
				);
				next = order.map((courseId) => entries.find((e) => e.courseId === courseId) as Entry);
				message = "Course moved";
			} else if (action === "toggle-required") {
				next = entries.map((entry) =>
					entry.courseId === id ? { ...entry, required: !entry.required } : entry,
				);
				const now = next.find((entry) => entry.courseId === id);
				message = now?.required ? "The course is now required" : "The course is now optional";
			} else if (action === "remove-course") {
				next = entries.filter((entry) => entry.courseId !== id);
				message = "Course removed from the path";
			} else {
				throw new AdminRequestFailed(400, "That form is not one this page knows.");
			}
			await api.send("PUT", `${base}/courses`, { courses: next });
			return go(context, here, message, "courses");
		});
		if (result instanceof Response) return result;

		const path = await found(context, api.get<ApiPath>(base));
		if (path instanceof Response) return path;
		const [all, prices] = await Promise.all([
			api.all<ApiCourse>("/courses"),
			itemPrices(api, { pathId }, path.status === "published", context.url),
		]);
		const byId = new Map(all.map((course) => [course.id, course]));
		const ordered = [...path.courses].sort(byPosition);
		return {
			prices,
			typedPrice: result.typed?.do === "add-price" ? result.typed : undefined,
			path: pathHead(path),
			sequential: path.sequential,
			courses: ordered.map((entry, i) => {
				const course = byId.get(entry.courseId);
				return {
					id: entry.courseId,
					title: course?.title ?? entry.courseId,
					published: course?.status === "published",
					required: entry.required,
					href: `/admin/courses/${entry.courseId}`,
					first: i === 0,
					last: i === ordered.length - 1,
				};
			}),
			addable: all
				.filter((course) => !path.courses.some((entry) => entry.courseId === course.id))
				.map((course) => ({ id: course.id, title: course.title })),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A path's details ----------------------------------------------------------

export interface PathDetailsData extends AdminPage {
	path: PathHead;
	values: Record<string, string>;
}

export function pathDetailsPage(context: PageContext): Promise<PageResult<PathDetailsData>> {
	return signedIn(context, async (api, session) => {
		const pathId = context.params.pathId ?? "";
		const base = `/paths/${pathId}`;
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "delete-path") {
				if (text(form, "confirm") !== "yes") {
					throw new AdminRequestFailed(400, "Tick the box to confirm deleting the path.");
				}
				await api.send("DELETE", base);
				return go(context, pathsPath, "Path moved to the trash");
			}
			if (text(form, "do") === "save-badge") {
				await api.send("PATCH", base, { achievement: achievementFromForm(form) });
				return go(context, `${pathPath(pathId)}/details`, "Badge saved", "badge");
			}
			await api.send("PATCH", base, {
				title: text(form, "title"),
				slug: text(form, "slug"),
				description: text(form, "description"),
				imageUrl: optional(form, "imageUrl") ?? null,
				sequential: text(form, "sequential") === "on",
				...scheduleFromForm(form),
			});
			return go(context, `${pathPath(pathId)}/details`, "Path saved");
		});
		if (result instanceof Response) return result;

		const path = await found(context, api.get<ApiPath>(base));
		if (path instanceof Response) return path;
		return {
			path: pathHead(path),
			values: valuesAfter(
				{
					title: path.title,
					slug: path.slug,
					description: path.description ?? "",
					imageUrl: path.imageUrl ?? "",
					sequential: path.sequential ? "on" : "",
					...scheduleValues(path),
					...achievementValues(path.achievement),
				},
				result.typed,
			),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
