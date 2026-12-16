/**
 * The Trash page (/admin/trash): the courses, modules, lessons, activities
 * and learning paths deleted in the last 30 days, each restored with what it
 * held and its learners' progress, or deleted for good by an owner or admin.
 * Monopane keeps them, and deletes them for good after 30 days.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

export const TRASH_PATH = "/admin/trash";

interface ApiTrashItem {
	id: string;
	kind: "course" | "module" | "lesson" | "activity" | "path";
	itemId: string;
	title: string;
	courseId: string | null;
	deletedAt: string;
	expiresAt: string;
}

interface ApiTrashList {
	data: ApiTrashItem[];
	nextCursor: string | null;
	hasMore: boolean;
}

/** One deleted item, as its row shows it. */
export interface TrashRow {
	id: string;
	title: string;
	/** "Course", "Lesson", ... */
	kindLabel: string;
	deletedOn: string;
	/** When it goes for good. */
	goesOn: string;
}

export interface TrashData extends AdminPage {
	items: TrashRow[];
	canRestore: boolean;
	canDelete: boolean;
	moreHref: string | null;
	firstHref: string | null;
}

const KIND_LABELS: Record<ApiTrashItem["kind"], string> = {
	course: "Course",
	module: "Module",
	lesson: "Lesson",
	activity: "Activity",
	path: "Learning path",
};

const shortDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export function trashPage(context: PageContext): Promise<PageResult<TrashData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const id = encodeURIComponent(text(form, "trashId"));
			if (text(form, "do") === "restore") {
				await api.send("POST", `/trash/${id}/restore`);
				return go(context, TRASH_PATH, "Restored");
			}
			if (text(form, "do") === "delete-for-good") {
				await api.send("DELETE", `/trash/${id}`);
				return go(context, TRASH_PATH, "Deleted for good");
			}
			throw new AdminRequestFailed(400, "That is not something this page does.");
		});
		if (result instanceof Response) return result;

		const cursor = context.url.searchParams.get("after") ?? undefined;
		const list = await api.get<ApiTrashList>("/trash", { limit: 50, cursor });
		return {
			items: list.data.map((item) => ({
				id: item.id,
				title: item.title,
				kindLabel: KIND_LABELS[item.kind] ?? "Item",
				deletedOn: shortDate(item.deletedAt),
				goesOn: shortDate(item.expiresAt),
			})),
			canRestore: await mayChange(context, "project.content.write"),
			canDelete: await mayChange(context, "project.content.purge"),
			moreHref:
				list.hasMore && list.nextCursor
					? `${TRASH_PATH}?after=${encodeURIComponent(list.nextCursor)}`
					: null,
			firstHref: cursor ? TRASH_PATH : null,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
