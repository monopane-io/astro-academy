/**
 * Taught sessions: the tutor teaches a subject section by section, to the
 * outline its author wrote. A session has a page of its own, whose forms work
 * without script; with it, the tutor's answer appears as it is written. Only
 * the person reads what they wrote. Covering every section completes the
 * activity: nothing is graded.
 */
import type { MessageKey, Translate } from "./i18n";
import {
	type TaughtSession,
	type TaughtSessionTurn,
	type TaughtSessions,
	finishTaughtSession,
	sendTaughtSessionMessage,
	startTaughtSession,
} from "./monopane";

type Config = Record<string, unknown>;

export interface SessionSectionView {
	id: string;
	title: string;
	goals: string[];
	state: "todo" | "started" | "done";
	turns: {
		said: string;
		answer: string;
		sources: { title: string; href: string | null }[];
	}[];
}

export interface SessionTalk {
	/**
	 * `start`: not started. `talk`: a section is being taught. `next`: one is
	 * covered and another waits, or the first is not open yet. `closed`: the
	 * tutor cannot teach (the AI budget is used up). `done`: finished.
	 */
	stage: "start" | "talk" | "next" | "closed" | "done";
	/** The session shown; null before the first. */
	id: string | null;
	sections: SessionSectionView[];
	/** The section the page shows open, by its place in `sections`; -1 before the first. */
	at: number;
	/** The section being taught, or that "go on" opens. */
	next: { id: string; title: string } | null;
	/** Why the last message was not answered, in plain words. */
	error: string | null;
	/** What the person typed, kept when it was not answered. */
	typed: string;
}

export interface SessionProblem {
	error: string;
	typed: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown) => (Array.isArray(value) ? (value as unknown[]) : []);

/** The outline of a taught session's settings. */
export const sectionsOf = (config: Config | undefined) =>
	(list(config?.outline) as Config[]).map((section) => ({
		id: text(section.id),
		title: text(section.title),
		goals: list(section.goals).map(text),
		sources: list(section.sources).map(text),
	}));

/** The session as the page draws it: our own words, in the page's language, where the tutor did not answer. */
export function sessionTalk(
	config: Config | undefined,
	latest: Pick<TaughtSession, "id" | "status" | "turns" | "covered" | "section"> | null,
	available: boolean,
	problem: SessionProblem | null,
	t: Translate,
): SessionTalk {
	const turns = latest?.turns ?? [];
	const covered = new Set(latest?.covered);
	const answerOf = ({ kind, answer }: TaughtSessionTurn) =>
		kind === "open_quiz"
			? t("session.openQuiz")
			: kind === "not_open"
				? t("session.notOpen")
				: answer;
	const sections = sectionsOf(config).map(({ id, title, goals }): SessionSectionView => {
		const own = turns.filter((turn) => turn.section === id);
		return {
			id,
			title,
			goals,
			state: covered.has(id) ? "done" : own.length > 0 ? "started" : "todo",
			turns: own.map((turn) => ({
				said: turn.message,
				answer: answerOf(turn),
				sources: turn.sources.map(({ title, courseSlug, lessonId }) => ({
					title,
					href: courseSlug && lessonId ? `/courses/${courseSlug}/${lessonId}` : null,
				})),
			})),
		};
	});
	const waiting = sections.find((section) => section.id === latest?.section);
	return {
		stage:
			latest?.status === "finished"
				? "done"
				: !available
					? "closed"
					: !latest
						? "start"
						: waiting?.state === "started"
							? "talk"
							: "next",
		id: latest?.id ?? null,
		sections,
		at: sections.findIndex((section) => section.id === turns.at(-1)?.section),
		next: waiting ?? null,
		error: problem?.error ?? null,
		typed: problem?.typed ?? "",
	};
}

/** The session a page shows: the open one, else the latest. */
export const latestSession = (read: TaughtSessions): TaughtSession | null =>
	read.data.find((one) => one.status === "open") ?? read.data[0] ?? null;

export const isSessionForm = (form: FormData) => text(form.get("do")).startsWith("session-");

/** What the person knows already, as the first question offers it. */
export const KNOWN = {
	new: "session.knownNew",
	some: "session.knownSome",
	well: "session.knownWell",
} as const satisfies Record<string, MessageKey>;

export const knownFrom = (form: FormData) => {
	const known = text(form.get("known"));
	return Object.hasOwn(KNOWN, known) ? (known as keyof typeof KNOWN) : "new";
};

/** What the person wrote, or the way to be helped they tapped; empty for "go on". */
export const saidFrom = (form: FormData) =>
	(text(form.get("say")) || text(form.get("body"))).trim();

const REFUSALS: Record<string, MessageKey> = {
	AI_BUDGET_REACHED: "session.budget",
	TOO_MANY_MESSAGES: "rolePlay.tooMany",
	VALIDATION_ERROR: "rolePlay.tooLong",
	NOTHING_SAID: "rolePlay.writeFirst",
	INVALID_STATE: "rolePlay.changed",
	SESSION_CHANGED: "rolePlay.changed",
	SESSION_NOT_COVERED: "session.notCovered",
};

/** Why the tutor did not answer, in the page's words. */
export function sessionRefusal(code: string, t: Translate): string {
	const known = Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : undefined;
	return t(known ?? "tutor.notNow");
}

/**
 * What a session's form does, for the person's own enrollment: start one with
 * its first section, go on to the next, say something, or finish the activity
 * when the tutor cannot teach. Returns where to go, or why not, with what they
 * typed. Sent by the block's script (`Accept: text/event-stream`), it gets the
 * answer as Monopane writes it, with where to go after it in `X-Next`.
 */
export async function sessionAction(
	enrollmentId: string,
	activityId: string,
	form: FormData,
	next: string,
	t: Translate,
	request: Request,
): Promise<{ redirect: string } | { response: Response } | SessionProblem> {
	const task = form.get("do");
	const message = saidFrom(form) || undefined;
	const refused = (code: string): SessionProblem => ({
		error: sessionRefusal(code, t),
		typed: text(form.get("body")).trim(),
	});
	let id = text(form.get("sessionId"));
	if (task === "session-start" || task === "session-skip") {
		const started = await startTaughtSession(enrollmentId, activityId, knownFrom(form));
		if (typeof started === "string") return refused(started);
		// Started already, in another window: shown where it is.
		if (started.turns.length > 0) return { redirect: next };
		id = started.id;
	}
	if (task === "session-finish" || task === "session-skip") {
		const finished = await finishTaughtSession(enrollmentId, id);
		return finished === null ? { redirect: next } : refused(finished);
	}
	if (task === "session-say" && !message) return refused("NOTHING_SAID");
	const stream = request.headers.get("Accept") === "text/event-stream";
	const body = { message, language: text(form.get("language")) || undefined };
	const answer = await sendTaughtSessionMessage(enrollmentId, id, body, stream);
	if (answer === null) return { redirect: next };
	if (typeof answer === "string") return refused(answer);
	const headers = {
		"Content-Type": "text/event-stream; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Next": next,
	};
	return { response: new Response(answer, { headers }) };
}
