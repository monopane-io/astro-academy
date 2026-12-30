/**
 * Sending a file to Monopane from the admin area: a course's cover picture,
 * a picture or PDF for a reading, or a video's captions (the Files page lists
 * them, ./files.ts). A video goes from the browser instead (./send-file.ts).
 *
 * A file goes in three steps, all from this site's server, so a form works
 * without script: ask for an upload address, send the file there, then ask
 * Monopane to check it. Monopane reads what the file is from its first
 * bytes, refuses anything but a PNG, JPEG, GIF, WebP or AVIF image or a PDF
 * (an SVG among them), and serves it from the project's own content address,
 * never from this site.
 */
import type { CreateHandInFile } from "@monopane/sdk";
import { type AdminApi, AdminRequestFailed } from "./api";

/** What the file fields accept: the types Monopane keeps. */
export const IMAGE_ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif";
export const FILE_ACCEPT = `${IMAGE_ACCEPT},application/pdf`;

/** An uploaded file, as Monopane describes it. */
export interface ApiUpload {
	id: string;
	purpose: "course_cover" | "lesson";
	courseId: string;
	courseTitle: string;
	lessonId: string | null;
	lessonTitle: string | null;
	name: string;
	contentType: string;
	kind: "image" | "pdf" | "video" | "captions";
	size: number;
	status: "pending" | "ready";
	url: string | null;
	createdAt: string;
}

interface StorageUse {
	count: number;
	bytes: number;
}

/** What the project keeps in Monopane's file storage, every environment together. */
export interface ApiStorage {
	bytes: number;
	uploads: StorageUse;
	scormPackages: StorageUse;
}

type KeptType = CreateHandInFile["contentType"];

const TYPES_BY_EXTENSION: Record<string, KeptType> = {
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	gif: "image/gif",
	webp: "image/webp",
	avif: "image/avif",
	pdf: "application/pdf",
};
const ACCEPTED = new Set<string>(Object.values(TYPES_BY_EXTENSION));

/** The file a form sent under `name`, when one was chosen. */
export function chosenFile(form: FormData, name: string): File | null {
	const value = form.get(name);
	return typeof value === "object" && value !== null && value.size > 0 ? value : null;
}

/**
 * The type to tell Monopane, from what the browser said or the file's
 * extension. Monopane checks the bytes anyway; this only refuses early what
 * it would refuse, with a plain reason.
 */
export function declaredType(file: { name: string; type: string }): string {
	const type = keptType(file);
	if (type) return type;
	const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
	if (file.type === "image/svg+xml" || extension === "svg") {
		throw new AdminRequestFailed(
			400,
			"An SVG cannot be uploaded: it can carry script. Save it as a PNG or WebP image and upload that.",
		);
	}
	throw new AdminRequestFailed(400, "Choose a PNG, JPEG, GIF, WebP or AVIF image, or a PDF.");
}

/** A file's type, from what the browser said or its extension, when it is one Monopane keeps; null otherwise. */
export function keptType(file: { name: string; type: string }): KeptType | null {
	if (ACCEPTED.has(file.type)) return file.type as KeptType;
	if (file.type === "image/svg+xml") return null;
	const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
	return TYPES_BY_EXTENSION[extension] ?? null;
}

/** The largest file Monopane keeps of a type: a PDF 50 MB, a picture 10 MB. */
export const largestOf = (type: string) => (type === "application/pdf" ? 50 : 10) * 1024 * 1024;

/** What a file is for: a course's cover, or a lesson's reading. */
export type FileUse =
	| { purpose: "course_cover"; courseId: string }
	| { purpose: "lesson"; lessonId: string };

/** Sends a file to Monopane and has it checked. Refusals come back as AdminRequestFailed, with Monopane's reason. */
export async function uploadFile(
	api: AdminApi,
	file: File,
	use: FileUse,
	contentType = declaredType(file),
): Promise<ApiUpload> {
	const started = await api.send<{
		upload: ApiUpload;
		uploadUrl: string;
		headers?: Record<string, string>;
	}>("POST", "/uploads", {
		name: file.name,
		contentType,
		size: file.size,
		...use,
	});
	// The address is the authority: no token goes with it, only the headers
	// Monopane's answer names (If-None-Match, without which it is refused).
	const sent = await fetch(started.uploadUrl, {
		method: "PUT",
		body: file,
		headers: started.headers ?? {},
	});
	if (!sent.ok) {
		throw new AdminRequestFailed(502, "The file did not reach Monopane. Try again.");
	}
	return api.send<ApiUpload>("POST", `/uploads/${started.upload.id}/complete`);
}

/** The words a file stands for in a reading: its name without the extension. */
const labelOf = (name: string) =>
	name
		.replace(/\.[^.]+$/, "")
		.replace(/[-_]+/g, " ")
		.trim() || "File";

/**
 * The line of a reading that shows a file: a picture where it stands, or a
 * PDF as a link to download it.
 */
export function markdownFor(upload: Pick<ApiUpload, "name" | "kind" | "url">): string {
	const label = labelOf(upload.name);
	return upload.kind === "image" ? `![${label}](${upload.url})` : `[${label} (PDF)](${upload.url})`;
}

/** A reading's text with a file's line added at its end. */
export function withFile(
	content: string,
	upload: Pick<ApiUpload, "name" | "kind" | "url">,
): string {
	const before = content.trimEnd();
	return before ? `${before}\n\n${markdownFor(upload)}` : markdownFor(upload);
}

/** "1.2 MB", "340 KB": a size people read. */
export function sizeOf(bytes: number): string {
	if (bytes < 1024) return `${bytes} bytes`;
	if (Math.round(bytes / 1024) < 1024) return `${Math.round(bytes / 1024)} KB`;
	const megabytes = bytes / 1024 / 1024;
	return `${megabytes < 10 ? megabytes.toFixed(1) : Math.round(megabytes)} MB`;
}
