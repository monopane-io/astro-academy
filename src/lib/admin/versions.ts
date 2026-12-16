import type { PageContext, PageResult } from "../pages";
import type { ApiCourse, CourseHead } from "./content";
import { courseHead } from "./content";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

/**
 * A course's Versions tab: what learners saw after each change to the
 * course, kept by Monopane (the 50 newest), what changed in each, and
 * restoring one, published at once. Restoring keeps what learners saw just
 * before as a version, so it can be undone the same way.
 */

interface ApiItem {
	kind: "course" | "module" | "lesson" | "activity";
	title: string;
}
interface ApiVersion {
	number: number;
	createdAt: string;
	changes: { added: ApiItem[]; changed: ApiItem[]; removed: ApiItem[] };
}

export interface VersionRow {
	number: number;
	title: string;
	/** "Changed: Rules, Read. Added: Wrap-up." */
	changes: string;
	latest: boolean;
}

export interface VersionsData extends AdminPage {
	course: CourseHead;
	versions: VersionRow[];
}

const KINDS: Record<ApiItem["kind"], string> = {
	course: "the course's details",
	module: "module",
	lesson: "lesson",
	activity: "activity",
};

function named(items: ApiItem[]): string {
	return items
		.map((item) => (item.kind === "course" ? KINDS.course : `${KINDS[item.kind]} “${item.title}”`))
		.join(", ");
}

function changesOf({ added, changed, removed }: ApiVersion["changes"], first: boolean): string {
	if (first) return "The first version kept.";
	const parts = [
		changed.length > 0 && `Changed ${named(changed)}.`,
		added.length > 0 && `Added ${named(added)}.`,
		removed.length > 0 && `No longer shown: ${named(removed)}.`,
	].filter(Boolean);
	return parts.length > 0 ? parts.join(" ") : "Nothing learners see changed.";
}

const when = (iso: string) =>
	new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });

export function courseVersionsPage(context: PageContext): Promise<PageResult<VersionsData>> {
	return signedIn(context, async (api, session) => {
		const courseId = encodeURIComponent(context.params.courseId ?? "");
		const base = `/courses/${courseId}/versions`;
		const here = `/admin/courses/${courseId}/versions`;
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "keep") {
				const kept = await api.send<ApiVersion>("POST", base);
				return go(context, here, `Version ${kept.number} kept`);
			}
			const number = Number(text(form, "number"));
			await api.send("POST", `${base}/${number}/restore`);
			return go(context, here, `Version ${number} restored and published`);
		});
		if (result instanceof Response) return result;
		const [course, list] = await Promise.all([
			found(context, api.get<ApiCourse>(`/courses/${courseId}`)),
			api.get<{ data: ApiVersion[] }>(base),
		]);
		if (course instanceof Response) return course;
		return {
			course: courseHead(course),
			versions: list.data.map((version, i) => ({
				number: version.number,
				title: `Version ${version.number}, ${when(version.createdAt)} UTC`,
				changes: changesOf(version.changes, version.number === 1),
				latest: i === 0,
			})),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
