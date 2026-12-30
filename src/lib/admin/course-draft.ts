/**
 * A draft course from a document (`/admin/courses/draft`): a PDF, a
 * PowerPoint or Word file, or pasted text, and who the course is for.
 * Monopane reads the document, has its AI model write modules, lessons, a
 * reading and a quiz in each, and makes them a new draft course, as a job
 * that carries on when the person leaves the page. The page follows the job
 * (`?job=`) and opens the draft when it is done. The document goes from
 * this site's server to Monopane with the form, and neither keeps it.
 */
import type { PageContext, PageResult } from "../pages";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { type AdminApi, AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, handle, minutesLeft, signedIn, text } from "./pages";
import { unplainWords } from "./plain-words";
import { chosenFile } from "./upload";

export const DRAFT_PATH = "/admin/courses/draft";

/** What the file field accepts: what Monopane reads. */
export const DOCUMENT_ACCEPT =
	".pdf,.pptx,.docx,application/pdf,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** As large a document as Monopane reads: 10 MB. */
const LARGEST_DOCUMENT = 10 * 1024 * 1024;

/** Still running after this long, a draft was cut short (Monopane restarted under it). */
const DRAFT_STALLED_SECONDS = 10 * 60;

const AI_OFF = `Drafting a course uses AI, which is off in this academy or has used this month's budget. ${WHO_SETS_AI_BUDGET}`;

/** What Monopane read of the document. */
interface Source {
	name?: string | null;
	kind?: string;
	pages?: number | null;
	/** Pages, or slides that are shown, with too little text to use. */
	littleText?: number;
	hiddenSlides?: number;
	speakerNotes?: boolean;
}

interface ApiJob {
	status: "pending" | "running" | "completed" | "failed" | "cancelled";
	payload: { source?: Source };
	result: { courseId?: string } | null;
	error: string | null;
	createdAt: string;
}

export interface DraftData extends AdminPage {
	values: Record<string, string>;
	/** The draft being written, from what, and for how long so far. */
	drafting: { from: string; seconds: number } | null;
}

/** What the draft was written from that its author may not expect, and what was not read; "" when there is nothing to say. */
function readingOf(source: Source = {}): string {
	const { kind, pages, littleText = 0, hiddenSlides = 0, speakerNotes } = source;
	const said: string[] = [];
	if (speakerNotes) said.push("The speaker notes were used too, not only what the slides show.");
	if (hiddenSlides > 0) {
		said.push(
			hiddenSlides === 1
				? "1 hidden slide was left out."
				: `${hiddenSlides} hidden slides were left out.`,
		);
	}
	if (littleText > ((pages ?? 0) - hiddenSlides) / 4) {
		const part = kind === "pptx" ? "slide" : "page";
		said.push(
			`${littleText} ${part}${littleText === 1 ? "" : "s"} held too little text to use: pictures and scans are not read.`,
		);
	}
	return said.join(" ");
}

/** Sends the form's document or text to Monopane, and follows the job it starts. */
async function startDraft(context: PageContext, api: AdminApi, form: FormData): Promise<Response> {
	const file = chosenFile(form, "file");
	const pasted = text(form, "text");
	if (Boolean(file) === Boolean(pasted)) {
		throw new AdminRequestFailed(400, "Choose a document or paste its text: one of the two.");
	}
	if (file && file.size > LARGEST_DOCUMENT) {
		throw new AdminRequestFailed(
			413,
			"The document is larger than 10 MB. Send the part the course is about.",
		);
	}
	const source = file
		? {
				document: {
					name: file.name,
					data: Buffer.from(await file.arrayBuffer()).toString("base64"),
				},
			}
		: { text: pasted };
	let job: { id: string };
	try {
		job = await api.send<{ id: string }>("POST", "/courses/drafts", {
			...source,
			audience: text(form, "audience"),
			language: text(form, "language") || undefined,
		});
	} catch (failure) {
		if (failure instanceof AdminRequestFailed && failure.code === "AI_BUDGET_REACHED") {
			throw new AdminRequestFailed(409, AI_OFF);
		}
		throw failure;
	}
	return context.redirect(`${DRAFT_PATH}?job=${encodeURIComponent(job.id)}`, 303);
}

/** `/admin/courses/draft`: the form, the draft being written, or why it was not. */
export function draftCoursePage(context: PageContext): Promise<PageResult<DraftData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, (form) => startDraft(context, api, form));
		if (result instanceof Response) return result;
		const data: DraftData = {
			values: result.typed ?? {},
			error: result.error,
			drafting: null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
		const jobId = context.url.searchParams.get("job");
		if (!jobId || context.request.method === "POST") return data;

		let job: ApiJob;
		try {
			job = await api.get<ApiJob>(`/jobs/${encodeURIComponent(jobId)}`);
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error = failure.message;
			return data;
		}
		if (job.status === "completed" && job.result?.courseId) {
			return go(
				context,
				`/admin/courses/${encodeURIComponent(job.result.courseId)}`,
				"Draft written. Read it through and change what it needs before you publish it.",
				"",
				readingOf(job.payload.source),
			);
		}
		const seconds = Math.max(0, Math.floor((Date.now() - Date.parse(job.createdAt)) / 1000));
		const running = job.status === "pending" || job.status === "running";
		if (running && seconds < DRAFT_STALLED_SECONDS) {
			data.drafting = { from: job.payload.source?.name ?? "the text you pasted", seconds };
		} else if (running) {
			data.error = "The draft stopped before it was finished. Try again.";
		} else {
			data.error =
				job.error && unplainWords(job.error).length === 0
					? job.error
					: "The draft could not be made. Try again.";
		}
		return data;
	});
}
