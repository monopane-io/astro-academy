/**
 * Practice tasks: what a lesson shows of a `practice` activity, with no markup.
 *
 * A practice task is done on the project's own site, at the address in the
 * activity's `url`, and graded there (by a model, a person or rules). The
 * project's backend then reports the result to Monopane, and this site shows
 * it: a verdict per answer, what went well, what to consider next time, a
 * level per skill. Nothing here can mark a practice task done.
 *
 * The start link tells the task where to report: it carries the enrollment,
 * the activity and the address to come back to, as `monopane_enrollment`,
 * `monopane_activity` and `monopane_return`. The task's backend checks that
 * the enrollment is the signed-in person's before it reports.
 */
import type { MessageKey, Words } from "./i18n";
import type { AssessmentResult } from "./monopane";

type Config = Record<string, unknown>;

/** The task's address with where to report added, or null unless it is an https one. */
export function practiceStartHref(
	config: Config | undefined,
	ids: { enrollmentId: string; activityId: string; returnUrl: string },
): string | null {
	if (typeof config?.url !== "string") return null;
	let url: URL;
	try {
		url = new URL(config.url);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || url.username || url.password) return null;
	url.searchParams.set("monopane_enrollment", ids.enrollmentId);
	url.searchParams.set("monopane_activity", ids.activityId);
	url.searchParams.set("monopane_return", ids.returnUrl);
	return url.toString();
}

export type FieldState = "right" | "wrong" | "blank" | "unclear";

/** Each verdict in words, as its badge says it. */
const FIELD_LABELS: Record<FieldState, MessageKey> = {
	right: "practice.right",
	wrong: "practice.wrong",
	blank: "practice.blank",
	unclear: "practice.unclear",
};

export interface FieldView {
	id: string;
	label: string;
	state: FieldState;
	/** The state in words. */
	verdict: string;
	given: string | null;
	note: string | null;
}

export interface ResultView {
	attempt: number;
	passed: boolean;
	/** "80%", or null when the result has no score. */
	score: string | null;
	/** The result in one line: the headline, or whether it passed. */
	headline: string;
	fields: FieldView[];
	didWell: { text: string; quote: string | null }[];
	revisit: { topic: string; note: string }[];
	/** A level per skill: "Level 3 of 5". */
	levels: { id: string; label: string; level: string; rationale: string | null }[];
	/** Who wrote the feedback, in a line for the user; null when the result does not say. */
	writtenBy: string | null;
	/** Whether a model wrote it: the page then says it can be wrong. */
	byAi: boolean;
}

const WRITTEN_BY: Record<string, MessageKey> = {
	ai: "practice.byAi",
	human: "practice.byReviewer",
	rules: "practice.byRules",
};

/**
 * A reported result, as the page shows it in its language `lang`. All of it
 * is plain text; what the project's backend wrote is shown as it wrote it.
 */
export function resultView(result: AssessmentResult, { t, lang }: Words): ResultView {
	const verdict = (state: string) =>
		Object.hasOwn(FIELD_LABELS, state) ? t(FIELD_LABELS[state as FieldState]) : state;
	const by = result.generatedBy;
	return {
		attempt: result.attempt,
		passed: result.passed,
		score:
			typeof result.score === "number"
				? new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(
						result.score,
					)
				: null,
		headline:
			result.headline ?? (result.passed ? t("practice.passed") : t("practice.notPassedYet")),
		fields: result.fields.map((field) => ({
			id: field.id,
			label: field.label,
			state: field.state,
			verdict: verdict(field.state),
			given: field.given ?? null,
			note: field.note ?? null,
		})),
		didWell: result.didWell.map((item) => ({ text: item.text, quote: item.quote ?? null })),
		revisit: result.revisit.map((item) => ({ topic: item.topic, note: item.note })),
		levels: result.dimensions.map((dimension) => ({
			id: dimension.id,
			label: dimension.label,
			level: t("practice.level", { level: dimension.level, max: dimension.maxLevel }),
			rationale: dimension.rationale ?? null,
		})),
		writtenBy: by && Object.hasOwn(WRITTEN_BY, by) ? t(WRITTEN_BY[by] as MessageKey) : null,
		byAi: result.generatedBy === "ai",
	};
}
