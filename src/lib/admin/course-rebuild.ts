/**
 * An old course rebuilt as a draft (`/admin/courses/rebuild`): the files of
 * a course that no longer runs, or whose source is lost, in one zip. The
 * browser sends it straight to Monopane (`send-packages.ts`), whose AI reads
 * it and proposes an outline; on the person's yes it writes the lessons and
 * makes a new draft course, with a report of what is the original's and what
 * is not. Both are jobs that carry on when the person leaves the page:
 * `?job=` is the outline's, and `&draft=` the one that makes the course.
 */
import { formatPrice } from "../format";
import type { PageContext, PageResult } from "../pages";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { type AdminApi, AdminRequestFailed, type Page } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { unplainWords } from "./plain-words";

export const REBUILD_PATH = "/admin/courses/rebuild";

/** Still running after this long, a job was cut short (Monopane restarted under it). */
const STALLED_SECONDS = 35 * 60;

const AI_OFF = `Rebuilding a course uses AI, which is off in this academy or has used this month's budget. ${WHO_SETS_AI_BUDGET}`;

interface ApiJob<Result> {
	id: string;
	status: "pending" | "running" | "completed" | "failed" | "cancelled";
	payload: { fileName?: string; outline?: string };
	result: Result | null;
	error: string | null;
	createdAt: string;
	/** The outline's job waits for the upload first. */
	startedAt: string | null;
}

interface ApiOutline {
	title: string;
	summary: string;
	lessons: { title: string; about: string; quiz: boolean }[];
	notes: string[];
	leftOut: string[];
	cost: { reading: number; estimate: number };
}

interface ApiRebuilt {
	courseId: string;
	title: string;
	report: { check: string[]; taken: string[]; written: string[]; leftOut: string[] };
	cost: number;
}

export interface RebuildData extends AdminPage {
	values: Record<string, string>;
	/** What is being done, to which file, and for how long so far. */
	working: { step: "reading" | "writing"; file: string; seconds: number } | null;
	outline: (Omit<ApiOutline, "cost"> & { spent: string; estimate: string }) | null;
	rebuilt: (Omit<ApiRebuilt, "cost" | "courseId"> & { cost: string; href: string }) | null;
	/** Courses sent before, to come back to: the newest few. */
	earlier: { title: string; href: string; on: string }[];
}

const dollars = (amount: number) => formatPrice(Math.round(amount * 100), "usd", "en-US");

const rebuildPath = (jobId: string) => `/courses/rebuilds/${encodeURIComponent(jobId)}`;

const addressOf = (jobId: string, draftId?: string) =>
	`${REBUILD_PATH}?job=${encodeURIComponent(jobId)}${draftId ? `&draft=${encodeURIComponent(draftId)}` : ""}`;

/** Monopane's refusal, with who can turn AI on, or give it more, when that is what is wrong. */
function plainly(failure: unknown): unknown {
	if (!(failure instanceof AdminRequestFailed) || failure.code !== "AI_BUDGET_REACHED") {
		return failure;
	}
	// With details, its message says how much is left and how much is needed.
	return new AdminRequestFailed(
		409,
		failure.details ? `${failure.message} ${WHO_SETS_AI_BUDGET}` : AI_OFF,
	);
}

/** The upload's address, asked for by the page's script before it sends the zip. */
async function uploadAddress(api: AdminApi, form: FormData): Promise<Response> {
	try {
		const [zip] = JSON.parse(text(form, "packages")) as { name: string; size: number }[];
		const { job, uploadUrl, headers } = await api.send<{
			job: { id: string };
			uploadUrl: string;
			headers: Record<string, string>;
		}>("POST", "/courses/rebuilds", {
			fileName: zip?.name,
			size: zip?.size,
			rightsConfirmed: text(form, "rights") === "on",
			notes: text(form, "notes") || undefined,
		});
		return Response.json({ job, uploads: [{ uploadUrl, headers }] });
	} catch (error) {
		const failure = plainly(error);
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return Response.json({ error: failure.message }, { status: 400 });
	}
}

async function act(context: PageContext, api: AdminApi, form: FormData): Promise<Response> {
	const action = text(form, "do");
	if (action === "package-addresses") return uploadAddress(api, form);
	const jobId = text(form, "job");
	if (!jobId) throw new AdminRequestFailed(400, "Choose the zip of the old course's files.");
	try {
		if (action === "delete-files") {
			await api.send("DELETE", rebuildPath(jobId));
			return go(context, REBUILD_PATH, "The old course's files are deleted.");
		}
		if (action === "make-draft") {
			const draft = await api.send<{ id: string }>("POST", `${rebuildPath(jobId)}/approve`);
			return context.redirect(addressOf(jobId, draft.id), 303);
		}
		await api.send("POST", `${rebuildPath(jobId)}/read`);
		return context.redirect(addressOf(jobId), 303);
	} catch (failure) {
		throw plainly(failure);
	}
}

/** Why a job ended with nothing, in words a person running an academy reads. */
function whyNot(job: ApiJob<unknown>, otherwise: string): string {
	// A lesson's title, in quotes, is the person's own words, whatever they are.
	const ours = job.error?.replace(/".*"/g, "") ?? "";
	if (ours.includes("AI budget")) return AI_OFF;
	return job.error && unplainWords(ours).length === 0 ? job.error : otherwise;
}

/** `/admin/courses/rebuild`: the form, the outline to approve, the report, or what is being done. */
export function rebuildCoursePage(context: PageContext): Promise<PageResult<RebuildData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, (form) => act(context, api, form));
		if (result instanceof Response) return result;
		const data: RebuildData = {
			values: result.typed ?? {},
			error: result.error,
			working: null,
			outline: null,
			rebuilt: null,
			earlier: [],
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
		const jobId = context.url.searchParams.get("job");
		const draftId = context.url.searchParams.get("draft");
		/** The job's result; until it has one, says on the page why. */
		const follow = async <T>(id: string, step: "reading" | "writing", otherwise: string) => {
			const job = await api.get<ApiJob<T>>(`/jobs/${encodeURIComponent(id)}`);
			if (job.status === "completed" && job.result) return job.result;
			const seconds = Math.max(
				0,
				Math.floor((Date.now() - Date.parse(job.startedAt ?? new Date().toISOString())) / 1000),
			);
			const ended = job.status !== "pending" && job.status !== "running";
			if (!ended && seconds < STALLED_SECONDS) {
				data.working = { step, file: job.payload.fileName ?? "the old course", seconds };
			} else {
				data.error ??= whyNot(job, otherwise);
			}
			return null;
		};
		try {
			if (!jobId) {
				const jobs = await api.get<Page<ApiJob<ApiOutline>>>(
					"/jobs?type=course_rebuild_outline&status=completed&limit=5",
				);
				data.earlier = jobs.data.map((job) => ({
					title: job.result?.title ?? job.payload.fileName ?? "An old course",
					href: addressOf(job.id),
					on: longDate(job.createdAt),
				}));
				return data;
			}
			/** Shows the draft's job. False when it made none, and the outline is shown again. */
			const draftOf = async (id: string) => {
				const rebuilt = await follow<ApiRebuilt>(
					id,
					"writing",
					"The draft could not be made. Try again.",
				);
				if (rebuilt) {
					const { courseId, cost, ...rest } = rebuilt;
					data.rebuilt = {
						...rest,
						cost: dollars(cost),
						href: `/admin/courses/${encodeURIComponent(courseId)}`,
					};
				}
				return Boolean(rebuilt || data.working);
			};
			if (draftId && (await draftOf(draftId))) return data;
			const outline = await follow<ApiOutline>(
				jobId,
				"reading",
				"The files could not be read. Send them again.",
			);
			if (!outline) return data;
			if (!draftId) {
				// Come back to without the draft's job in the address: the newest made from this outline.
				const made = await api.get<Page<ApiJob<ApiRebuilt>>>("/jobs?type=course_rebuild&limit=100");
				const job = made.data.find(({ payload }) => payload.outline === jobId);
				if (job && (await draftOf(job.id))) return data;
			}
			const { cost, ...rest } = outline;
			data.outline = { ...rest, spent: dollars(cost.reading), estimate: dollars(cost.estimate) };
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error ??= failure.message;
		}
		return data;
	});
}
