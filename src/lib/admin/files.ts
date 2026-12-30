/**
 * The Files page (/admin/files): the pictures, PDFs and videos kept with
 * Monopane for course covers and lessons, the storage the project uses, and
 * deleting a file, after asking. Sending one is ./upload.ts.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	minutesLeft,
	projectOf,
	signedIn,
	text,
} from "./pages";
import { type ApiStorage, type ApiUpload, sizeOf } from "./upload";

export const FILES_PATH = "/admin/files";

interface ApiUploadList {
	data: ApiUpload[];
	nextCursor: string | null;
	hasMore: boolean;
	storage: ApiStorage;
}

/** One file, as its row shows it. */
export interface FileRow {
	id: string;
	name: string;
	url: string;
	isImage: boolean;
	/** "PDF", "Video", "Captions" or "Image". */
	kindLabel: string;
	/** What uses it: "Cover of Photography", "Light, in Photography". */
	usedFor: string;
	/** Where that is edited. */
	usedHref: string;
	size: string;
	uploadedOn: string;
}

export interface FilesData extends AdminPage {
	files: FileRow[];
	/** Files that have not arrived: on their way, or an upload or a course import that was cut off. */
	missing: FileRow[];
	moreMissing: boolean;
	storage: {
		total: string;
		uploads: string;
		uploadCount: string;
		packages: string;
		packageCount: string;
	};
	/** Whether the signed-in person may delete a file. */
	canDelete: boolean;
	moreHref: string | null;
	firstHref: string | null;
}

const PAGE_SIZE = 50;

const counted = (count: number, thing: string) => `${count} ${thing}${count === 1 ? "" : "s"}`;

const shortDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "medium", timeZone: "UTC" });

export function fileRow(upload: ApiUpload): FileRow {
	const course = `/admin/courses/${upload.courseId}`;
	return {
		id: upload.id,
		name: upload.name,
		url: upload.url ?? "",
		isImage: upload.kind === "image",
		kindLabel: { image: "Image", pdf: "PDF", video: "Video", captions: "Captions" }[upload.kind],
		usedFor:
			upload.purpose === "course_cover"
				? `Cover of ${upload.courseTitle}`
				: `${upload.lessonTitle}, in ${upload.courseTitle}`,
		usedHref:
			upload.purpose === "course_cover" || !upload.lessonId
				? `${course}/details`
				: `${course}/lessons/${upload.lessonId}`,
		size: sizeOf(upload.size),
		uploadedOn: shortDate(upload.createdAt),
	};
}

export function filesPage(context: PageContext): Promise<PageResult<FilesData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "delete-file") {
				await api.send("DELETE", `/uploads/${encodeURIComponent(text(form, "fileId"))}`);
				return go(context, FILES_PATH, "File deleted");
			}
			throw new AdminRequestFailed(400, "That is not something this page does.");
		});
		if (result instanceof Response) return result;

		const cursor = context.url.searchParams.get("after") ?? undefined;
		const [list, missing, project] = await Promise.all([
			api.get<ApiUploadList>("/uploads", { limit: PAGE_SIZE, cursor }),
			api.get<ApiUploadList>("/uploads", { limit: 100, status: "pending" }),
			projectOf(api),
		]);
		return {
			files: list.data.map(fileRow),
			missing: missing.data.map(fileRow),
			moreMissing: missing.hasMore,
			storage: {
				total: sizeOf(list.storage.bytes),
				uploads: sizeOf(list.storage.uploads.bytes),
				uploadCount: counted(list.storage.uploads.count, "file"),
				packages: sizeOf(list.storage.scormPackages.bytes),
				packageCount: counted(list.storage.scormPackages.count, "package"),
			},
			canDelete: project.permissions?.includes("project.uploads.write") ?? false,
			moreHref:
				list.hasMore && list.nextCursor
					? `${FILES_PATH}?after=${encodeURIComponent(list.nextCursor)}`
					: null,
			firstHref: cursor ? FILES_PATH : null,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
