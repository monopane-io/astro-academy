/**
 * Reports, Quizzes and packages: how each quiz and SCORM package went, and
 * one activity's results. A quiz's by question (how many get each right the
 * first time, which options people pick, the wrong answers given most); a
 * package's people and the time the package itself recorded, the only time
 * shown: nothing else measures it. The numbers are Monopane's own, never
 * counted again here; the CSV is Monopane's too.
 */
import type { PageContext, PageResult } from "../pages";
import {
	type AdminPage,
	download,
	errorMessage,
	found,
	longDate,
	minutesLeft,
	signedIn,
} from "./pages";

export const RESULTS_PATH = "/admin/reports/activities";
const PER_PAGE = 50;

interface ApiRow {
	activityId: string;
	type: "quiz" | "scorm";
	title: string;
	courseTitle: string;
	lessonTitle: string;
	people: number;
	averageFirstScore: number | null;
	passShare: number | null;
	completed: number | null;
	medianSeconds: number | null;
}

export interface ApiQuestion {
	inQuiz: boolean;
	type: string | null;
	text: string | null;
	answered: number;
	correct: number;
	firstAnswered: number;
	firstCorrect: number;
	discrimination: number | null;
	options: { text: string; right: boolean; chosen: number }[] | null;
	other: number | null;
	commonWrongAnswers: { answer: string; count: number }[] | null;
}

interface ApiAttempt {
	displayName: string | null;
	email: string | null;
	status: "passed" | "failed" | "completed" | "in_progress";
	score: number | null;
	seconds: number;
	sessions: number;
	savedAt: string;
}

interface ApiResults {
	type: string;
	title: string;
	courseTitle: string;
	lessonTitle: string;
	started: number;
	completed: number;
	averageScore: number | null;
	sampled: boolean;
	sampledFrom: string | null;
	quiz: {
		submissions: number;
		people: number;
		firstAttempts: number;
		averageScore: number | null;
		averageFirstScore: number | null;
		passShare: number | null;
		questions: ApiQuestion[];
	} | null;
	package: {
		people: number;
		completed: number;
		passed: number;
		failed: number;
		averageScore: number | null;
		medianSessions: number | null;
		time: { people: number; medianSeconds: number | null; totalSeconds: number };
		attempts: ApiAttempt[];
	} | null;
}

const percent = (share: number | null, none = "None yet") =>
	share === null ? none : `${Math.round(share * 100)}%`;

/** A time as people say it: "45 s", "12 min", "2 h 5 min". */
export function duration(seconds: number | null): string {
	if (seconds === null) return "None recorded";
	const s = Math.round(seconds);
	if (s < 60) return `${s} s`;
	const minutes = Math.round(s / 60);
	if (minutes < 60) return `${minutes} min`;
	return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

const resultsHref = (activityId: string) => `${RESULTS_PATH}/${encodeURIComponent(activityId)}`;

/** Where a quiz or package's results are, for the course editor. */
export const activityResultsHref = (type: string, activityId: string) =>
	type === "quiz" || type === "scorm" ? resultsHref(activityId) : null;

// --- Every quiz and package ---------------------------------------------------

export interface ResultsRow {
	title: string;
	where: string;
	href: string;
	people: number;
	/** A quiz's average first score; a package's completed. */
	first: string;
	/** A quiz's share passed; a package's median time recorded. */
	second: string;
}

export interface ResultsListData extends AdminPage {
	quizzes: ResultsRow[];
	packages: ResultsRow[];
}

export function resultsListPage(context: PageContext): Promise<PageResult<ResultsListData>> {
	return signedIn(context, async (api, session) => {
		const { data } = await api.get<{ data: ApiRow[] }>("/activity-results");
		const row = (r: ApiRow, first: string, second: string): ResultsRow => ({
			title: r.title,
			where: `${r.courseTitle}, ${r.lessonTitle}`,
			href: resultsHref(r.activityId),
			people: r.people,
			first,
			second,
		});
		return {
			quizzes: data
				.filter((r) => r.type === "quiz")
				.map((r) => row(r, percent(r.averageFirstScore), percent(r.passShare))),
			packages: data
				.filter((r) => r.type === "scorm")
				.map((r) => row(r, String(r.completed ?? 0), duration(r.medianSeconds))),
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One activity ---------------------------------------------------------------

const KINDS: Record<string, string> = {
	multiple_choice: "One answer",
	multi_select: "Every answer that applies",
	fill_in_blank: "Fill in the blank",
	short_answer: "Short answer",
	matching: "Matching",
	ordering: "Ordering",
	numeric: "Number",
};

const TYPE_NAMES: Record<string, string> = { quiz: "Quiz", scorm: "SCORM package" };

const STATUS: Record<ApiAttempt["status"], string> = {
	passed: "Passed",
	failed: "Failed",
	completed: "Completed",
	in_progress: "In progress",
};

const of = (n: number, total: number) => `${n} of ${total}`;
const share = (n: number, total: number) => (total ? n / total : null);

export interface QuestionView {
	title: string;
	kind: string;
	/** "4 of 10 right the first time", and the bar's numbers. */
	firstRight: { value: number; max: number; label: string };
	allRight: string;
	/** Plain-words notes: "Most people get this wrong". */
	notes: string[];
	options: { text: string; right: boolean; chosen: number; max: number; label: string }[];
	other: string | null;
	wrongAnswers: { answer: string; times: string }[];
}

export function questionView(question: ApiQuestion, index: number): QuestionView {
	const firstShare = share(question.firstCorrect, question.firstAnswered);
	const notes: string[] = [];
	if (firstShare !== null && firstShare < 0.3) notes.push("Most people get this wrong.");
	else if (firstShare !== null && firstShare > 0.95) notes.push("Almost everyone gets this right.");
	// A question nearly all get right (or wrong) cannot tell people apart: no note then.
	else if (question.discrimination !== null && question.discrimination < 0.1) {
		notes.push(
			"People who did well overall got this wrong about as often as those who did not: check the question and its answer.",
		);
	}
	const shown = question.firstAnswered;
	return {
		title: question.inQuiz
			? `Question ${index + 1}: ${question.text}`
			: "A question no longer in the quiz",
		kind: question.type ? (KINDS[question.type] ?? "") : "",
		firstRight: {
			value: question.firstCorrect,
			max: question.firstAnswered,
			label: `${percent(firstShare)} right the first time (${of(question.firstCorrect, question.firstAnswered)})`,
		},
		allRight: `${percent(share(question.correct, question.answered))} right over every attempt (${of(question.correct, question.answered)})`,
		notes,
		options: (question.options ?? []).map((option) => ({
			...option,
			max: shown,
			label: `${option.chosen} chose it the first time (${percent(share(option.chosen, shown), "0%")})`,
		})),
		other: question.other ? `${question.other} chose an answer since renamed or removed` : null,
		wrongAnswers: (question.commonWrongAnswers ?? []).map((wrong) => ({
			answer: wrong.answer,
			times: `${wrong.count} times`,
		})),
	};
}

export interface PersonRow {
	name: string;
	status: string;
	score: string;
	time: string;
	sessions: number;
	saved: string;
}

export interface ResultsData extends AdminPage {
	title: string;
	description: string;
	totals: { label: string; value: string; hint?: string }[];
	/** Above 20,000: only the most recent were counted, and from when. */
	sampled: string | null;
	/** A quiz nobody has submitted yet. */
	noAnswers: boolean;
	isPackage: boolean;
	questions: QuestionView[];
	people: PersonRow[];
	pager: { summary: string; firstHref: string | null; nextHref: string | null } | null;
	csvHref: string;
	backHref: string;
}

export function resultsPage(context: PageContext): Promise<PageResult<ResultsData>> {
	return signedIn(context, async (api, session) => {
		const id = context.params.activityId ?? "";
		const results = await found(
			context,
			api.get<ApiResults>(`/activity-results/${encodeURIComponent(id)}`),
		);
		if (results instanceof Response) return results;
		const here = resultsHref(id);
		const { quiz, package: pkg } = results;
		let totals: ResultsData["totals"];
		if (quiz) {
			totals = [
				{
					label: "People",
					value: String(quiz.people),
					hint: `${quiz.submissions} attempts in all`,
				},
				{
					label: "Average first score",
					value: percent(quiz.averageFirstScore),
					hint: `Over every attempt: ${percent(quiz.averageScore)}`,
				},
				{
					label: "Passed",
					value: percent(quiz.passShare),
					hint: "People who passed at least once",
				},
				{ label: "First attempts", value: String(quiz.firstAttempts) },
			];
		} else if (pkg) {
			totals = [
				{ label: "People", value: String(pkg.people), hint: `${pkg.completed} completed` },
				{
					label: "Passed",
					value: String(pkg.passed),
					hint: `${pkg.failed} failed`,
				},
				{ label: "Average score", value: percent(pkg.averageScore, "No score") },
				{
					label: "Time the package recorded",
					value: duration(pkg.time.medianSeconds),
					hint: `The middle of ${pkg.time.people} ${pkg.time.people === 1 ? "person" : "people"}; ${duration(pkg.time.totalSeconds)} in all`,
				},
			];
		} else {
			totals = [
				{ label: "Started", value: String(results.started) },
				{ label: "Completed", value: String(results.completed) },
				{ label: "Average score", value: percent(results.averageScore, "No score") },
			];
		}
		const attempts = pkg?.attempts ?? [];
		const last = Math.max(0, Math.ceil(attempts.length / PER_PAGE) - 1);
		const page = Math.min(
			last,
			Math.max(0, Math.floor(Number(context.url.searchParams.get("page")) || 0)),
		);
		const shown = attempts.slice(page * PER_PAGE, (page + 1) * PER_PAGE);
		return {
			title: results.title,
			description: `${TYPE_NAMES[results.type] ?? "Activity"} in ${results.courseTitle}, ${results.lessonTitle}.`,
			totals,
			sampled:
				results.sampled && results.sampledFrom
					? `More than 20,000 attempts: the most recent 20,000 are counted, from ${longDate(results.sampledFrom)}.`
					: null,
			noAnswers: quiz?.submissions === 0,
			isPackage: Boolean(pkg),
			questions: quiz?.submissions ? quiz.questions.map(questionView) : [],
			people: shown.map((a) => ({
				name: a.displayName || a.email || "Someone",
				status: STATUS[a.status],
				score: percent(a.score, "No score"),
				time: duration(a.seconds || null),
				sessions: a.sessions,
				saved: longDate(a.savedAt),
			})),
			pager:
				attempts.length > PER_PAGE
					? {
							summary: `${page * PER_PAGE + 1} to ${page * PER_PAGE + shown.length} of ${attempts.length}, the last saved first`,
							firstHref: page > 0 ? here : null,
							nextHref: (page + 1) * PER_PAGE < attempts.length ? `${here}?page=${page + 1}` : null,
						}
					: null,
			csvHref: `${here}/results.csv`,
			backHref: RESULTS_PATH,
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** One activity's results as Monopane's CSV. */
export function resultsCsv(context: PageContext): Promise<Response> {
	const id = context.params.activityId ?? "";
	return download(
		context,
		resultsHref(id),
		(api) => api.download(`/activity-results/${encodeURIComponent(id)}`, {}, "text/csv"),
		"text/csv",
		"results.csv",
	);
}
