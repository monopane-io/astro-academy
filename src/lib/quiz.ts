/**
 * Quizzes as the site shows them. Questions arrive from Monopane without
 * their answer keys (see listLessonActivities), are drawn as a plain HTML
 * form, and the answers are posted back to Monopane to be graded.
 */
import type { SubmissionAnswer } from "@monopane/sdk";
import { formatMinutes } from "./format";
import type { Translate } from "./i18n";

export type QuestionType =
	| "multiple_choice"
	| "multi_select"
	| "fill_in_blank"
	| "short_answer"
	| "matching"
	| "ordering"
	| "numeric";

export interface Question {
	id: string;
	type: QuestionType;
	text: string;
	/** Choices, for multiple_choice and multi_select; for matching, what each prompt may be paired with. */
	options: string[];
	/** For matching: the prompts, each paired with one of the options. */
	prompts: string[];
	/** For ordering: the items to put in order, as Monopane shuffled them. */
	items: string[];
	/** For numeric: shown after the box, never graded. */
	unit: string | null;
	/** A picture shown above the question, and what it shows. */
	image: { url: string; alt: string } | null;
}

const TYPES: readonly string[] = [
	"multiple_choice",
	"multi_select",
	"fill_in_blank",
	"short_answer",
	"matching",
	"ordering",
	"numeric",
];

/**
 * An answer as Monopane takes it. Matching, ordering and numeric answers are
 * newer than the SDK's types this site was written against.
 */
export type QuizAnswer =
	| SubmissionAnswer
	| { questionId: string; type: "matching"; matches: { prompt: string; match: string }[] }
	| { questionId: string; type: "ordering"; order: string[] }
	| { questionId: string; type: "numeric"; answer: string };

const strings = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** The value of an ordering question's place field: the place and the item. */
export function placeValue(place: number, item: string): string {
	return `${place}:${item}`;
}

/**
 * An attempt's questions in the words of the quiz as read: Monopane serves
 * an attempt in the course's own words, and the quiz itself in the visitor's
 * language. A question takes the read's text, unit and picture, and a choice
 * its options, which an attempt serves in the quiz's own order (a matching
 * question's and an ordering question's are shuffled, and not translated).
 */
export function inWordsOf(questions: Question[], read: Question[]): Question[] {
	const byId = new Map(read.map((question) => [question.id, question]));
	return questions.map((question) => {
		const words = byId.get(question.id);
		if (!words) return question;
		const choice = question.type === "multiple_choice" || question.type === "multi_select";
		return {
			...question,
			text: words.text,
			unit: words.unit,
			image: words.image,
			...(choice ? { options: words.options } : {}),
		};
	});
}

/** The questions of a quiz activity's config. Anything unrecognised is skipped. */
export function readQuestions(config: Record<string, unknown>): Question[] {
	const raw = config.questions;
	if (!Array.isArray(raw)) return [];
	const questions: Question[] = [];
	for (const item of raw) {
		if (!item || typeof item !== "object") continue;
		const q = item as Record<string, unknown>;
		if (typeof q.id !== "string" || typeof q.text !== "string") continue;
		if (typeof q.type !== "string" || !TYPES.includes(q.type)) continue;
		questions.push({
			id: q.id,
			type: q.type as QuestionType,
			text: q.text,
			options: strings(q.options),
			prompts: strings(q.prompts),
			items: strings(q.items),
			unit: typeof q.unit === "string" && q.unit ? q.unit : null,
			image:
				typeof q.imageUrl === "string" && q.imageUrl
					? { url: q.imageUrl, alt: typeof q.imageAlt === "string" ? q.imageAlt : "" }
					: null,
		});
	}
	return questions;
}

export function passingThreshold(config: Record<string, unknown>): number {
	return typeof config.passingThreshold === "number" ? config.passingThreshold : 0.7;
}

/** The name of the form field that holds the answer to a question. */
export function fieldName(questionId: string): string {
	return `answer:${questionId}`;
}

/**
 * Read a submitted quiz form into the answers Monopane expects. Every question
 * gets an answer; one left blank is sent blank, and is marked wrong.
 */
export function answersFromForm(questions: Question[], form: FormData): QuizAnswer[] {
	return questions.map((question): QuizAnswer => {
		const values = form
			.getAll(fieldName(question.id))
			.filter((value): value is string => typeof value === "string");
		if (question.type === "matching") {
			// One choice per prompt, in the prompts' order; only choices offered count.
			const matches = question.prompts.map((prompt, i) => {
				const match = values[i] ?? "";
				return { prompt, match: question.options.includes(match) ? match : "" };
			});
			return { questionId: question.id, type: "matching", matches };
		}
		if (question.type === "ordering") {
			return { questionId: question.id, type: "ordering", order: orderFrom(question, values) };
		}
		if (question.type === "numeric") {
			const answer = (values[0] ?? "").trim().slice(0, 50);
			return { questionId: question.id, type: "numeric", answer };
		}
		if (question.type === "multi_select") {
			// Only choices the question offers count.
			const chosen = values.filter((value) => question.options.includes(value)).slice(0, 10);
			return { questionId: question.id, type: "multi_select", answers: chosen };
		}
		const first = (values[0] ?? "").trim();
		if (question.type === "multiple_choice") {
			return {
				questionId: question.id,
				type: "multiple_choice",
				answer: question.options.includes(first) ? first : "",
			};
		}
		if (question.type === "fill_in_blank") {
			return { questionId: question.id, type: "fill_in_blank", answer: first.slice(0, 500) };
		}
		return { questionId: question.id, type: "short_answer", answer: first.slice(0, 2000) };
	});
}

/**
 * An ordering question's items in the order the user gave them. Each item's
 * place is sent as "2:the item", so it holds however Monopane shuffled the
 * items when the page was drawn. Unless every place has an item, the order
 * is sent empty, and is marked wrong.
 */
function orderFrom(question: Question, values: string[]): string[] {
	const places = new Map<number, string>();
	for (const value of values) {
		const found = /^(\d+):(.*)$/s.exec(value);
		if (found && question.items.includes(found[2] as string)) {
			places.set(Number(found[1]), found[2] as string);
		}
	}
	const order = question.items.map((_, i) => places.get(i + 1));
	return order.every((item) => item !== undefined) ? (order as string[]) : [];
}

/**
 * What the user gave for a question, to draw it again with their answer: a
 * matching question's choices in the prompts' order, an ordering's items in
 * their order, anything else its value or values.
 */
export function quizGiven(answer: QuizAnswer): string[] {
	if ("answers" in answer) return answer.answers;
	if ("matches" in answer) return answer.matches.map((m) => m.match);
	if ("order" in answer) return answer.order;
	return [answer.answer];
}

/** Whether a quiz serves each attempt questions drawn from a larger set. */
export function drawsQuestions(config: Record<string, unknown>): boolean {
	return typeof config.drawCount === "number";
}

/** "Attempt 2 of 3", for a quiz that limits attempts; null for one that does not. */
export function attemptsText(
	attempt: { attemptNumber: number; maxAttempts: number | null },
	t: Translate,
): string | null {
	if (attempt.maxAttempts === null) return null;
	return t("quiz.attemptOf", { attempt: attempt.attemptNumber, max: attempt.maxAttempts });
}

/** "You can try again in 30 min.": the wait after a failed attempt, rounded up. */
export function waitText(retryAt: string, now: Date, t: Translate): string {
	const minutes = Math.max(1, Math.ceil((Date.parse(retryAt) - now.getTime()) / 60_000));
	return t("quiz.tryAgainIn", { wait: formatMinutes(minutes, t) });
}

/** "You have used all 3 attempts at this quiz." */
export function exhaustedText(maxAttempts: number | null, t: Translate): string {
	if (maxAttempts === 1) return t("quiz.usedYourOne");
	return maxAttempts === null
		? t("quiz.noAttemptsLeft")
		: t("quiz.usedAll", { count: maxAttempts });
}
