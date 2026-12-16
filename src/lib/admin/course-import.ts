/**
 * A course from an export file (`/admin/courses/import`): the JSON Monopane's
 * `exportCourse` returns, from this academy or another project. It is posted
 * through this site's server to Monopane, which makes a new draft course; the
 * page then lists what the file had that the course here does not. A slug a
 * course here already has is refused: the form takes another one.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, handle, minutesLeft, signedIn, text } from "./pages";
import { chosenFile } from "./upload";

/** As large a file as Monopane takes for an import: 1 MB. */
const LARGEST_FILE = 1024 * 1024;

interface ImportedCourse {
	course: { id: string; title: string };
	leftOut: { id: string; reason: string }[];
}

export interface ImportData extends AdminPage {
	values: Record<string, string>;
	/** The course just made and what its file had that it does not. */
	imported: { courseId: string; title: string; leftOut: { id: string; reason: string }[] } | null;
}

const NOT_AN_EXPORT = "That file is not a course export. Choose the file you saved from a course.";

/** Sends the file to Monopane, with the slug the form gives instead of the file's. */
async function importFile(api: AdminApi, form: FormData): Promise<ImportedCourse> {
	const file = chosenFile(form, "file");
	if (!file) throw new AdminRequestFailed(400, "Choose the course's export file.");
	if (file.size > LARGEST_FILE) throw new AdminRequestFailed(413, "The file is larger than 1 MB.");
	let document: { course?: { slug?: string } };
	try {
		document = JSON.parse(await file.text());
	} catch {
		throw new AdminRequestFailed(400, NOT_AN_EXPORT);
	}
	if (typeof document?.course !== "object" || document.course === null) {
		throw new AdminRequestFailed(400, NOT_AN_EXPORT);
	}
	const slug = text(form, "slug");
	if (slug) document.course.slug = slug;
	try {
		return await api.send<ImportedCourse>("POST", "/courses/import", document);
	} catch (failure) {
		if (failure instanceof AdminRequestFailed && failure.status === 409) {
			throw new AdminRequestFailed(
				409,
				`A course here already has the address "${document.course.slug}". Give this one another address, and choose the file again.`,
			);
		}
		throw failure;
	}
}

/** `/admin/courses/import`: the form, or the course it made. */
export function importCoursePage(context: PageContext): Promise<PageResult<ImportData>> {
	return signedIn(context, async (api, session) => {
		let imported: ImportData["imported"] = null;
		const result = await handle(context, async (form) => {
			const made = await importFile(api, form);
			imported = { courseId: made.course.id, title: made.course.title, leftOut: made.leftOut };
			return {};
		});
		if (result instanceof Response) return result;
		return {
			values: result.typed ?? {},
			error: result.error,
			imported,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
