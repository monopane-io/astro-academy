/**
 * A course rehearsed before anyone takes it: AI readers go through it, take
 * its quizzes and say what does not work. The Rehearsal section of a
 * course's page starts one, follows its job as Draft from a document does,
 * and shows what the latest one found.
 */
import { formatPrice } from "../format";
import type { PageContext } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page } from "./api";
import { go, longDate, text } from "./pages";
import { unplainWords } from "./plain-words";

/** How many findings show before the rest are asked for. */
const SHOWN = 10;

const WHO_SETS_IT =
	"An owner or admin of the project sets the monthly AI budget in Monopane's console, under Settings, AI.";

interface ApiCoverage {
	lessons: number;
	questions: number;
	unread: { title: string }[];
}

interface ApiFinding {
	id: string;
	code: "not_taught" | "two_answers" | "guessable" | "not_explained";
	lessonId: string;
	lessonTitle: string;
	activityId: string | null;
	question: string | null;
	term: string | null;
	quote: string | null;
	answers: { answer: string; readers: number; right: boolean; quote: string | null }[];
	dismissed: boolean;
}

interface ApiRehearsal extends ApiCoverage {
	changedSince: boolean;
	rehearsedAt: string;
	stopped: "budget" | "incomplete" | null;
	/** The ones that matter most first. */
	findings: ApiFinding[];
}

interface ApiJob {
	id: string;
	status: "pending" | "running" | "completed" | "failed" | "cancelled";
	payload: { courseId?: string };
	error: string | null;
	createdAt: string;
}

export interface FindingRow {
	id: string;
	title: string;
	means: string;
	/** The lesson, and the question or term in it. */
	about: string;
	/** Where it is changed: the quiz, or the lesson. */
	href: string;
	quote: string | null;
	/** What the readers answered, each with who gave it and the sentence they relied on. */
	answers: { answer: string; by: string; quote: string | null }[];
	dismissed: boolean;
}

export interface RehearsalView {
	/** Seconds since the one under way started; null when none is. */
	running: number | null;
	/** What one would go through, or that there is nothing yet. */
	estimate: string;
	/** Whether there is anything to rehearse. */
	ready: boolean;
	/** Why there can be none now, and who can change it: no AI budget, or a spent one. */
	budget: string | null;
	/** Why the last one failed. */
	failed: string | null;
	latest: {
		/** "3 findings, the ones that matter most first." */
		summary: string;
		on: string;
		changedSince: boolean;
		stopped: string | null;
		unread: string | null;
		first: FindingRow[];
		rest: FindingRow[];
		dismissed: FindingRow[];
	} | null;
}

const count = (n: number, thing: string) => `${n} ${thing}${n === 1 ? "" : "s"}`;
const wentThrough = ({ lessons, questions }: ApiCoverage) =>
	[count(lessons, "lesson"), count(questions, "quiz question")] as const;

const FOUND: Record<ApiFinding["code"], { title: string; means: string }> = {
	not_taught: {
		title: "The lesson never says it",
		means: "Readers found no sentence in the course so far that answers this question.",
	},
	two_answers: {
		title: "Two right answers",
		means: "Readers who each quoted the course did not all give the answer marked right.",
	},
	guessable: {
		title: "You could have guessed",
		means: "A reader who had not read the lesson answered this question right. What gave it away:",
	},
	not_explained: {
		title: "Not explained yet",
		means: "The course uses this term before it says what it means.",
	},
};

/** Readers who split are not readers of whom none gave the marked answer. */
const foundOf = ({ code, answers }: ApiFinding) =>
	code === "two_answers" && !answers.some((given) => given.right && given.readers > 0)
		? {
				title: "Readers chose another answer",
				means:
					"Every reader who quoted the course gave an answer that is not the one marked right. Check the marked answer, and whether the course says two things.",
			}
		: FOUND[code];

function findingRow(courseId: string, finding: ApiFinding): FindingRow {
	const lesson = `/admin/courses/${courseId}/lessons/${finding.lessonId}`;
	return {
		id: finding.id,
		...foundOf(finding),
		about: `${finding.lessonTitle}: ${finding.term ?? finding.question}`,
		href: finding.activityId ? `${lesson}/activities/${finding.activityId}` : lesson,
		quote: finding.quote,
		answers: finding.answers.map(({ answer, readers, right, quote }) => ({
			answer: answer || "No answer",
			by:
				readers === 0
					? "marked right, no reader gave it"
					: `${count(readers, "reader")}, ${right ? "" : "not "}marked right`,
			quote,
		})),
		dismissed: finding.dismissed,
	};
}

function latestView(courseId: string, latest: ApiRehearsal): RehearsalView["latest"] {
	const rows = latest.findings.map((finding) => findingRow(courseId, finding));
	const open = rows.filter((row) => !row.dismissed);
	const [lessons, questions] = wentThrough(latest);
	return {
		summary:
			open.length > 0
				? `${count(open.length, "finding")}, the ones that matter most first.`
				: rows.length > 0
					? "Everything the readers found is dismissed."
					: "The readers found nothing to change.",
		on: longDate(latest.rehearsedAt),
		changedSince: latest.changedSince,
		stopped: latest.stopped
			? `${
					latest.stopped === "budget"
						? "The AI budget was spent before the readers finished"
						: "The readers could not finish this time"
				}: these come from ${lessons} and ${questions}.`
			: null,
		unread:
			latest.unread.length > 0
				? `Not read, so the quiz after it is left out: ${latest.unread.map(({ title }) => title).join(", ")}.`
				: null,
		first: open.slice(0, SHOWN),
		rest: open.slice(SHOWN),
		dismissed: rows.filter((row) => row.dismissed),
	};
}

/** For a read this section can do without: refused, it is null. */
const orNull = (failure: unknown): null => {
	if (failure instanceof AdminRequestFailed) return null;
	throw failure;
};

/**
 * The course's Rehearsal section; null, and no section, on a Monopane that
 * has no rehearsals. It never keeps the course's page from being shown.
 */
export async function rehearsalView(
	api: AdminApi,
	courseId: string,
): Promise<RehearsalView | null> {
	const base = `/courses/${courseId}/rehearsals`;
	const [estimate, latest, jobs, budget] = await Promise.all([
		api.get<ApiCoverage & { cost: number }>(`${base}/estimate`).catch(orNull),
		// 404 before the first one; any other refusal is no answer.
		api
			.get<ApiRehearsal>(`${base}/latest`)
			.catch((failure) => {
				orNull(failure);
				return failure.status === 404 ? null : undefined;
			}),
		api.get<Page<ApiJob>>("/jobs", { type: "course_rehearsal", limit: 100 }).catch(orNull),
		api.get<{ monthlyLimit: number; spent: number }>("/ai/budget").catch(orNull),
	]);
	// Jobs not read are not "none running": the page following one would say it has finished.
	if (!estimate || latest === undefined || !jobs) return null;

	let job = jobs.data.find((each) => each.payload.courseId === courseId);
	const isRunning = () => job?.status === "pending" || job?.status === "running";
	// Read by itself, Monopane ends one that was cut off.
	if (job && isRunning()) job = (await api.get<ApiJob>(`/jobs/${job.id}`).catch(orNull)) ?? job;
	const failed =
		job?.status === "failed" && (!latest || job.createdAt > latest.rehearsedAt) ? job : null;

	const ready = estimate.lessons > 0;
	const [lessons, questions] = wentThrough(estimate);
	const cost =
		estimate.cost < 0.01
			? "less than $0.01"
			: `about ${formatPrice(Math.round(estimate.cost * 100), "usd", "en-US")}`;
	return {
		running:
			job && isRunning()
				? Math.max(0, Math.floor((Date.now() - Date.parse(job.createdAt)) / 1000))
				: null,
		estimate: ready
			? `A rehearsal reads ${lessons} and answers ${questions}, for ${cost} of the monthly AI budget.`
			: "Nothing to rehearse yet: the readers need a reading, a video with a transcript or a quiz.",
		ready,
		budget:
			budget && budget.spent >= budget.monthlyLimit
				? `${
						budget.monthlyLimit === 0
							? "A rehearsal uses AI, which is off in this academy."
							: "A rehearsal uses AI, and this month's AI budget is spent."
					} ${WHO_SETS_IT}`
				: null,
		failed:
			failed &&
			(failed.error && unplainWords(failed.error).length === 0
				? failed.error
				: "The last rehearsal could not be finished. Try again."),
		latest: latest && latestView(courseId, latest),
	};
}

/** Rehearse, Dismiss and Bring back; null for any other form. */
export async function rehearsalAction(
	context: PageContext,
	api: AdminApi,
	courseId: string,
	form: FormData,
): Promise<Response | null> {
	const base = `/courses/${courseId}/rehearsals`;
	const here = `/admin/courses/${courseId}`;
	switch (text(form, "do")) {
		case "rehearse":
			try {
				await api.send("POST", base);
			} catch (failure) {
				if (failure instanceof AdminRequestFailed && failure.code === "AI_BUDGET_REACHED") {
					throw new AdminRequestFailed(
						409,
						`A rehearsal uses AI, which is off in this academy or has used this month's budget. ${WHO_SETS_IT}`,
					);
				}
				throw failure;
			}
			return go(context, here, "Rehearsal started", "rehearsal");
		case "dismiss-finding": {
			const dismissed = text(form, "dismissed") === "yes";
			const finding = encodeURIComponent(text(form, "id"));
			await api.send("PATCH", `${base}/latest/findings/${finding}`, { dismissed });
			return go(
				context,
				here,
				dismissed ? "Finding dismissed" : "Finding brought back",
				"rehearsal",
			);
		}
		default:
			return null;
	}
}
