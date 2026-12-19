/**
 * The survey asked once a person completes a course, for the admin area:
 * the academy's (Settings, Course survey), a course's own (a course's
 * Survey tab), and what people answered (Reports, Course feedback). Monopane
 * keeps the answers; anonymous ones are shown only in groups of three or
 * more, as Monopane gives them.
 */
import type { SurveyAnswer, SurveyQuestion } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed, usersById } from "./api";
import { type ApiCourse, type CourseHead, courseHead } from "./content";
import {
	type AdminPage,
	doneMessage,
	download,
	errorMessage,
	found,
	go,
	handle,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

export const ACADEMY_SURVEY_PATH = "/admin/settings/survey";
export const FEEDBACK_PATH = "/admin/reports/feedback";

/** The tabs of Reports. */
export function reportsTabs(path: string) {
	return [
		{ href: "/admin/reports", label: "Completions", current: path === "/admin/reports" },
		{ href: "/admin/reports/trends", label: "Trends", current: path === "/admin/reports/trends" },
		{ href: FEEDBACK_PATH, label: "Course feedback", current: path.startsWith(FEEDBACK_PATH) },
		{
			href: "/admin/reports/activities",
			label: "Quizzes and packages",
			current: path.startsWith("/admin/reports/activities"),
		},
	];
}

/** The most questions after the overall rating. */
const MAX_MORE = 9;

const KIND_LABEL: Record<SurveyQuestion["type"], string> = {
	rating: "Rating from 1 to 5",
	choice: "Choice",
	text: "Written answer",
};

export const QUESTION_KINDS = (Object.keys(KIND_LABEL) as SurveyQuestion["type"][]).map(
	(value) => ({ value, label: KIND_LABEL[value] }),
);

/** One question as the editor lists it. */
export interface QuestionRow {
	id: string;
	text: string;
	/** "Choice, several may be chosen: Readings, Quizzes. Optional." */
	about: string;
	/** The overall rating: its words can change, it cannot be removed. */
	overall: boolean;
}

function rowOf(question: SurveyQuestion, index: number): QuestionRow {
	const parts = [KIND_LABEL[question.type]];
	if (question.type === "choice") {
		parts[0] = `${parts[0]}${question.multiple ? ", several may be chosen" : ""}: ${(question.options ?? []).join(", ")}`;
	}
	if (question.type === "rating" && (question.lowLabel || question.highLabel)) {
		parts.push(`1 is ${question.lowLabel ?? "lowest"}, 5 is ${question.highLabel ?? "highest"}`);
	}
	parts.push(question.required ? "Must be answered" : "Optional");
	return {
		id: question.id,
		text: question.text,
		about: `${parts.join(". ")}.`,
		overall: index === 0,
	};
}

const lines = (value: string) =>
	value
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);

/**
 * The questions after a form of the editor: the overall rating's words, a
 * question added, or one removed. Null when the form was about something else.
 */
export function questionsAfter(
	form: FormData,
	questions: SurveyQuestion[],
): SurveyQuestion[] | null {
	const action = text(form, "do");
	if (action === "rating-words") {
		const [overall, ...more] = questions;
		return [{ ...overall, text: text(form, "text") }, ...more];
	}
	if (action === "remove-question") {
		const id = text(form, "questionId");
		return questions.filter((question, index) => index === 0 || question.id !== id);
	}
	if (action !== "add-question") return null;
	if (questions.length > MAX_MORE) {
		throw new AdminRequestFailed(
			400,
			`A survey has the overall rating and ${MAX_MORE} more questions at most.`,
		);
	}
	const type = text(form, "kind") as SurveyQuestion["type"];
	const question: SurveyQuestion = {
		id: `q${Date.now().toString(36)}`,
		type: KIND_LABEL[type] ? type : "text",
		text: text(form, "text"),
		required: form.get("required") === "yes",
	};
	if (question.type === "choice") {
		question.options = lines(text(form, "options"));
		question.multiple = form.get("multiple") === "yes";
		if (question.options.length < 2 || question.options.length > 10) {
			throw new AdminRequestFailed(400, "A choice needs 2 to 10 options, one per line.");
		}
	}
	if (question.type === "rating") {
		if (text(form, "lowLabel")) question.lowLabel = text(form, "lowLabel");
		if (text(form, "highLabel")) question.highLabel = text(form, "highLabel");
	}
	return [...questions, question];
}

const SAVED: Record<string, string> = {
	"rating-words": "Rating question saved",
	"add-question": "Question added",
	"remove-question": "Question removed",
};

/** What the two survey editors share. */
export interface SurveyEditor {
	questions: QuestionRow[];
	/** Another question can be added. */
	room: boolean;
	ratingText: string;
	anonymous: boolean;
	kinds: typeof QUESTION_KINDS;
}

const editorOf = (questions: SurveyQuestion[], anonymous: boolean): SurveyEditor => ({
	questions: questions.map(rowOf),
	room: questions.length <= MAX_MORE,
	ratingText: questions[0]?.text ?? "",
	anonymous,
	kinds: QUESTION_KINDS,
});

// --- The academy's survey --------------------------------------------------------

interface ApiAcademySurvey {
	enabled: boolean;
	anonymous: boolean;
	showRatings: boolean;
	questions: SurveyQuestion[];
}

export interface AcademySurveyData extends AdminPage {
	editor: SurveyEditor;
	enabled: boolean;
	showRatings: boolean;
}

export function academySurveyPage(context: PageContext): Promise<PageResult<AcademySurveyData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const current = await api.get<ApiAcademySurvey>("/course-survey");
			const questions = questionsAfter(form, current.questions);
			if (questions) {
				await api.send("PUT", "/course-survey", { questions });
				return go(context, ACADEMY_SURVEY_PATH, SAVED[text(form, "do")] ?? "Saved", "questions");
			}
			await api.send("PUT", "/course-survey", {
				enabled: form.get("enabled") === "yes",
				anonymous: form.get("anonymous") === "yes",
				showRatings: form.get("showRatings") === "yes",
			});
			return go(context, ACADEMY_SURVEY_PATH, "Course survey saved");
		});
		if (result instanceof Response) return result;
		const survey = await api.get<ApiAcademySurvey>("/course-survey");
		return {
			editor: editorOf(survey.questions, survey.anonymous),
			enabled: survey.enabled,
			showRatings: survey.showRatings,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A course's own survey -------------------------------------------------------

interface ApiCourseSurvey {
	mode: "academy" | "own" | "none";
	anonymous: boolean;
	questions: SurveyQuestion[];
}

export interface CourseSurveyData extends AdminPage {
	course: CourseHead;
	mode: ApiCourseSurvey["mode"];
	editor: SurveyEditor;
	/** Where the academy's survey is set. */
	academyHref: string;
}

export function courseSurveyPage(context: PageContext): Promise<PageResult<CourseSurveyData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const path = `/courses/${encodeURIComponent(courseId)}/survey`;
		const here = `/admin/courses/${courseId}/survey`;
		const result = await handle(context, async (form) => {
			const current = await api.get<ApiCourseSurvey>(path);
			const questions = questionsAfter(form, current.questions);
			if (questions) {
				await api.send("PUT", path, { mode: "own", questions });
				return go(context, here, SAVED[text(form, "do")] ?? "Saved", "questions");
			}
			const mode = text(form, "mode");
			// The course's own questions are kept whichever it asks, for when it asks them again.
			await api.send("PUT", path, {
				mode: mode === "academy" || mode === "none" ? mode : "own",
				anonymous: form.get("anonymous") === "yes",
			});
			return go(context, here, "Survey saved");
		});
		if (result instanceof Response) return result;
		const [course, survey] = await Promise.all([
			found(context, api.get<ApiCourse>(`/courses/${encodeURIComponent(courseId)}`)),
			api.get<ApiCourseSurvey>(path),
		]);
		if (course instanceof Response) return course;
		return {
			course: courseHead(course),
			mode: survey.mode,
			editor: editorOf(survey.questions, survey.anonymous),
			academyHref: ACADEMY_SURVEY_PATH,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Course feedback (Reports) -----------------------------------------------------

interface ApiQuestionResult {
	questionId: string;
	type: SurveyQuestion["type"];
	text: string;
	count: number;
	withheld: boolean;
	average: number | null;
	options: { option: string; count: number }[] | null;
	answers: string[] | null;
}

interface ApiCourseResult {
	courseId: string;
	title: string;
	count: number;
	withheld: boolean;
	average: number | null;
	distribution: number[] | null;
	months: { month: string; count: number; average: number | null }[];
	questions: ApiQuestionResult[];
	named: { userId: string; month: string; rating: number; answers: SurveyAnswer[] }[] | null;
}

export interface FeedbackRow {
	title: string;
	href: string;
	count: number;
	/** "4.3", or "Fewer than 3" while too few answered to show anything. */
	average: string;
}

export interface FeedbackCourse {
	title: string;
	count: number;
	withheld: boolean;
	average: string | null;
	/** How many gave each score, 5 first: "5: 12". */
	scores: { score: number; count: number }[];
	months: { month: string; count: number; average: string }[];
	questions: {
		text: string;
		withheld: boolean;
		/** "4.2 on average", or each option's count, or nothing for a written answer. */
		summary: string[];
		/** What people wrote, in no order. */
		written: string[];
	}[];
	/** Answers kept with names: who, and what they gave. */
	named: { name: string; rating: number; month: string; answers: string }[];
}

export interface FeedbackData extends AdminPage {
	courses: FeedbackRow[];
	/** One course's answers, when one is chosen and it has some. */
	course: FeedbackCourse | null;
	/** A course was chosen. */
	oneCourse: boolean;
	csvHref: string;
	backHref: string;
}

const average = (value: number | null) => (value === null ? "Fewer than 3" : value.toFixed(1));

/** "March 2026". */
const monthName = (month: string) =>
	new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-GB", {
		month: "long",
		year: "numeric",
		timeZone: "UTC",
	});

function courseView(result: ApiCourseResult, names: Map<string, string>): FeedbackCourse {
	const questionText = new Map(
		result.questions.map((question) => [question.questionId, question.text]),
	);
	return {
		title: result.title,
		count: result.count,
		withheld: result.withheld,
		average: result.withheld || result.average === null ? null : average(result.average),
		scores: (result.distribution ?? []).map((count, i) => ({ score: i + 1, count })).reverse(),
		months: result.months.map((month) => ({
			month: monthName(month.month),
			count: month.count,
			average: average(month.average),
		})),
		questions: result.questions.map((question) => ({
			text: question.text,
			withheld: question.withheld,
			summary:
				question.type === "rating" && question.average !== null
					? [`${question.average.toFixed(1)} on average`]
					: (question.options ?? []).map((option) => `${option.option}: ${option.count}`),
			written: question.answers ?? [],
		})),
		named: (result.named ?? []).map((answer) => ({
			name: names.get(answer.userId) ?? "Someone since removed",
			rating: answer.rating,
			month: monthName(answer.month),
			answers: answer.answers
				.filter((given) => given.questionId !== "rating")
				.map(
					(given) =>
						`${questionText.get(given.questionId) ?? "A question since removed"}: ${[given.value].flat().join(", ")}`,
				)
				.join(" · "),
		})),
	};
}

export function feedbackPage(context: PageContext): Promise<PageResult<FeedbackData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.url.searchParams.get("course");
		const results = await api.get<{ courses: ApiCourseResult[] }>(
			"/survey-results",
			courseId ? { courseId } : undefined,
		);
		const chosen = courseId ? results.courses[0] : undefined;
		const people = await usersById<{
			id: string;
			displayName: string | null;
			email: string | null;
		}>(
			api,
			(chosen?.named ?? []).map((answer) => answer.userId),
		);
		const names = new Map(
			[...people].map(([id, user]) => [
				id,
				user?.displayName || user?.email || "Someone since removed",
			]),
		);
		return {
			courses: courseId
				? []
				: results.courses.map((course) => ({
						title: course.title,
						href: `${FEEDBACK_PATH}?course=${encodeURIComponent(course.courseId)}`,
						count: course.count,
						average: average(course.withheld ? null : course.average),
					})),
			course: chosen ? courseView(chosen, names) : null,
			oneCourse: Boolean(courseId),
			csvHref: `${FEEDBACK_PATH}.csv${courseId ? `?course=${encodeURIComponent(courseId)}` : ""}`,
			backHref: FEEDBACK_PATH,
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Every answer the results count, as Monopane's CSV. */
export function feedbackCsv(context: PageContext): Promise<Response> {
	const courseId = context.url.searchParams.get("course") ?? undefined;
	return download(
		context,
		FEEDBACK_PATH,
		(api) => api.download("/survey-results", { courseId }, "text/csv"),
		"text/csv",
		"course-feedback.csv",
	);
}
