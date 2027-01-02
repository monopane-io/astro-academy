/**
 * Hand-ins: work a person at the academy grades. What a lesson shows of a
 * `hand_in` activity, and what its form does, with no markup.
 *
 * The form posts to the lesson, and the site's server sends each file to
 * Monopane (an address, then the bytes), then hands in: three steps from the
 * server, so the form works without script and no upload address reaches
 * the page. Everything the user wrote and every word of feedback is plain
 * text, shown as text. Who graded is never shown here: the feedback speaks
 * for the academy.
 */
import { FILE_ACCEPT, keptType, largestOf } from "./admin/upload";
import { longDate } from "./format";
import type { MessageKey, Words } from "./i18n";
import { type HandIn, HandInRefused, handIn } from "./monopane";

type Config = Record<string, unknown>;

/** The most files one hand-in has. */
export const HAND_IN_FILES = 5;

/**
 * The most the files of one hand-in weigh together. They come to this site's
 * server in one form, which it holds while it sends them on.
 */
export const HAND_IN_TOTAL_MB = 50;
const TOTAL_BYTES = HAND_IN_TOTAL_MB * 1024 * 1024;

/**
 * A form too large to read: its files are over the limit together, with a
 * megabyte to spare for the rest of the form. Asked before the body is read.
 */
export function handInFormTooLarge(request: Request): boolean {
	return Number(request.headers.get("Content-Length") ?? 0) > TOTAL_BYTES + 1024 * 1024;
}

/** What may be handed in, from the activity's settings: text and files, unless one is off. */
export function handInAllows(config: Config | undefined): { text: boolean; files: boolean } {
	return { text: config?.text !== false, files: config?.files !== false };
}

/** The most points the activity gives, or null for one graded passed or not. */
export const maxScoreOf = (config: Config | undefined): number | null =>
	typeof config?.maxScore === "number" ? config.maxScore : null;

/** The points that pass: the pass mark, or all of them when none is set. */
export const passMarkOf = (config: Config | undefined): number | null =>
	typeof config?.passMark === "number" ? config.passMark : maxScoreOf(config);

export interface HandInEntry {
	id: string;
	number: number;
	status: HandIn["status"];
	/** Its state in words: "Waiting to be graded", "Passed" ... */
	state: string;
	/** "Handed in on 6 December 2026". */
	handedIn: string;
	text: string | null;
	/** Each file's name, and the site's own address that opens it. */
	files: { name: string; href: string }[];
	/** Once graded: whether it passed, the headline, "7 of 10 points", the feedback. */
	grade: { passed: boolean; headline: string; points: string | null; note: string } | null;
	/** That AI read graded work and suggested scores, and a person decided. */
	aiNote: string | null;
}

const STATES: Record<HandIn["status"], MessageKey> = {
	waiting: "handIn.waiting",
	passed: "handIn.passed",
	not_passed: "handIn.notPassed",
	replaced: "handIn.replaced",
	// Practice AI gave its feedback on, which a site other than this one asked for.
	done: "activity.done",
};

/** One hand-in as the lesson shows it; `base` is the lesson's address. */
export function handInEntry(
	item: HandIn,
	maxScore: number | null,
	base: string,
	{ t, lang }: Words,
	passMark: number | null = null,
): HandInEntry {
	const result = item.result;
	return {
		id: item.id,
		number: item.number,
		status: item.status,
		state: t(STATES[item.status]),
		handedIn: t("handIn.handedInOn", { date: longDate(item.handedInAt, lang) }),
		text: item.text,
		files: item.files.map((file) => ({
			name: file.name,
			href: `${base}/hand-in/${item.id}/${file.id}`,
		})),
		grade: result
			? {
					passed: result.passed,
					headline: result.headline ?? (result.passed ? t("handIn.passed") : t("handIn.notPassed")),
					points:
						maxScore !== null && typeof result.score === "number"
							? t(!result.passed && passMark !== null ? "handIn.pointsToPass" : "handIn.points", {
									points: Math.round(result.score * maxScore * 100) / 100,
									max: maxScore,
									pass: passMark ?? 0,
								})
							: null,
					note: result.note ?? "",
				}
			: null,
		aiNote: result && item.ai?.use === "counts" && item.ai.readAt ? t("handIn.aiAfter") : null,
	};
}

/** What the form's file field accepts: the types Monopane keeps. */
export const HAND_IN_ACCEPT = FILE_ACCEPT;

/** A refused hand-in, said in words, with the text that was typed so it is not lost. */
export interface HandInProblem {
	activityId: string;
	text: string;
	typed: string;
}

const REFUSALS: Record<string, MessageKey> = {
	FILE_NOT_ACCEPTED: "handIn.notAccepted",
	ALREADY_PASSED: "handIn.alreadyPassed",
	TOO_MANY_FILES: "handIn.tooManyFiles",
};

/**
 * Hands in what the form sent: null once handed in, or why not. Files are
 * checked here first by name and size, to say plainly what Monopane would
 * refuse; Monopane checks their bytes.
 */
export async function handInFromForm(
	enrollmentId: string,
	activity: { id: string; config?: Config },
	form: FormData,
	{ t }: Words,
): Promise<HandInProblem | null> {
	const allows = handInAllows(activity.config);
	// Kept as written: only a text of nothing but spaces is no text.
	const written = allows.text ? String(form.get("text") ?? "") : "";
	const typed = written.trim() ? written : "";
	const chosen = allows.files
		? form
				.getAll("files")
				.filter((value): value is File => typeof value === "object" && value.size > 0)
		: [];
	const problem = (key: MessageKey, values?: Record<string, string>) => ({
		activityId: activity.id,
		text: t(key, values),
		typed,
	});
	if (!typed && chosen.length === 0) return problem("handIn.empty");
	if (chosen.length > HAND_IN_FILES) return problem("handIn.tooManyFiles");
	const files: Parameters<typeof handIn>[3] = [];
	for (const file of chosen) {
		const type = keptType(file);
		if (!type) return problem("handIn.fileType", { name: file.name });
		if (file.size > largestOf(type)) return problem("handIn.fileTooLarge", { name: file.name });
		files.push({ file, type });
	}
	if (chosen.reduce((sum, file) => sum + file.size, 0) > TOTAL_BYTES) {
		return problem("handIn.tooLargeTogether", { total: String(HAND_IN_TOTAL_MB) });
	}
	try {
		await handIn(enrollmentId, activity.id, typed, files);
		return null;
	} catch (failure) {
		const code = failure instanceof HandInRefused ? failure.code : "unavailable";
		return problem(REFUSALS[code] ?? "handIn.unavailable");
	}
}
