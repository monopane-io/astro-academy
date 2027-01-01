/**
 * Role-plays: a conversation with a character an AI plays, and the feedback
 * on it, as a lesson shows them. The forms post to the lesson and work
 * without script; with it, the character's answer appears as it is written.
 * Only the person reads what they wrote. Ending a conversation completes the
 * activity, whatever the feedback says.
 */
import type { MessageKey, Translate } from "./i18n";
import {
	type RolePlay,
	type RolePlayTurn,
	type RolePlays,
	finishRolePlay,
	sendRolePlayMessage,
	startRolePlay,
} from "./monopane";

type Config = Record<string, unknown>;

export interface RolePlayTalk {
	/** What the person reads before they start. */
	you: string;
	goal: string;
	/** The character's name and first words. */
	name: string;
	opening: string;
	/**
	 * `start`: not started, or done before and ready to do again. `talk`: it is
	 * the person's turn. `over`: no message is left. `done`: finished, with its
	 * feedback. `closed`: the character cannot answer (the AI budget is used up).
	 */
	stage: "start" | "talk" | "over" | "done" | "closed";
	/** The conversation shown; null before the first. */
	id: string | null;
	turns: { said: string; reply: string; kind: RolePlayTurn["kind"] }[];
	left: number;
	/** Null until it is written; empty when nothing was said. */
	feedback:
		| {
				criterion: string;
				outcome: "did" | "missed" | "unclear";
				label: string;
				comment: string;
				quote: string | null;
		  }[]
		| null;
	/** Why the last message was not answered, in plain words. */
	error: string | null;
	/** What the person typed, kept when it was not answered. */
	typed: string;
}

export interface RolePlayProblem {
	activityId: string;
	error: string;
	typed: string;
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

const OUTCOMES = {
	did: "rolePlay.did",
	missed: "rolePlay.missed",
	unclear: "rolePlay.unclear",
} as const satisfies Record<string, MessageKey>;

/** The conversation as the page draws it: our own words, in the page's language, where the character did not answer. */
export function rolePlayTalk(
	config: Config | undefined,
	latest: Pick<RolePlay, "id" | "status" | "turns" | "turnsLeft" | "feedback"> | null,
	available: boolean,
	problem: Pick<RolePlayProblem, "error" | "typed"> | null,
	t: Translate,
): RolePlayTalk {
	const name = text(config?.characterName);
	const open = latest?.status === "open";
	const done = latest?.status === "finished";
	return {
		you: text(config?.userRole),
		goal: text(config?.goal),
		name,
		opening: text(config?.opening),
		stage: done
			? "done"
			: open && latest.turnsLeft === 0
				? "over"
				: !available
					? "closed"
					: open
						? "talk"
						: "start",
		id: latest?.id ?? null,
		turns: (latest?.turns ?? []).map(({ message, reply, kind }) => ({
			said: message,
			reply: kind === "care" ? t("rolePlay.care") : kind === "ai" ? t("rolePlay.isAi") : reply,
			kind,
		})),
		left: latest?.turnsLeft ?? 0,
		feedback:
			latest?.feedback?.map((line) => ({ ...line, label: t(OUTCOMES[line.outcome]) })) ?? null,
		error: problem?.error ?? null,
		typed: problem?.typed ?? "",
	};
}

/** The conversation a lesson shows: the open one, else the latest. */
export const latestOf = (read: RolePlays): RolePlay | null =>
	read.data.find((one) => one.status === "open") ?? read.data[0] ?? null;

export const isRolePlayForm = (form: FormData) => text(form.get("do")).startsWith("role-play-");

const REFUSALS: Record<string, MessageKey> = {
	AI_BUDGET_REACHED: "rolePlay.budget",
	TOO_MANY_MESSAGES: "rolePlay.tooMany",
	VALIDATION_ERROR: "rolePlay.tooLong",
	NOTHING_SAID: "rolePlay.writeFirst",
	INVALID_STATE: "rolePlay.changed",
	ROLE_PLAY_CHANGED: "rolePlay.changed",
};

/** Why the character did not answer, in the page's words. */
export function refusalText(code: string, name: string, t: Translate): string {
	const known = Object.hasOwn(REFUSALS, code) ? REFUSALS[code] : undefined;
	return known ? t(known) : t("rolePlay.notNow", { name });
}

/**
 * What a role-play's form does, for the person's own enrollment: start one,
 * say something, end it, or finish the activity without one when no
 * character can answer. Returns where to go, or why not, with what they
 * typed. A message sent by the block's script (`Accept: text/event-stream`)
 * gets the answer as Monopane writes it, with where to go after it in
 * `X-Next`.
 */
export async function rolePlayAction(
	enrollmentId: string,
	activity: { id: string; config?: Config },
	form: FormData,
	next: string,
	t: Translate,
	request: Request,
): Promise<{ redirect: string } | { response: Response } | RolePlayProblem> {
	const name = text(activity.config?.characterName);
	const typed = text(form.get("body")).trim();
	const id = text(form.get("rolePlayId"));
	const language = text(form.get("language")) || undefined;
	const refused = (code: string): RolePlayProblem => ({
		activityId: activity.id,
		error: refusalText(code, name, t),
		typed,
	});
	const task = form.get("do");
	if (task === "role-play-start" || task === "role-play-skip") {
		const started = await startRolePlay(enrollmentId, activity.id);
		if (typeof started === "string") return refused(started);
		if (task === "role-play-start") return { redirect: next };
		const ended = await finishRolePlay(enrollmentId, started.id, language);
		return ended === null ? { redirect: next } : refused(ended);
	}
	if (task === "role-play-end") {
		// Ended all the same when the feedback cannot be written: the page then offers it again.
		const ended = await finishRolePlay(enrollmentId, id, language);
		return ended === null || ended === "MODEL_UNAVAILABLE" ? { redirect: next } : refused(ended);
	}
	if (!typed) return refused("NOTHING_SAID");
	const stream = request.headers.get("Accept") === "text/event-stream";
	const answer = await sendRolePlayMessage(enrollmentId, id, { message: typed, language }, stream);
	if (answer === null) return { redirect: next };
	if (typeof answer === "string") return refused(answer);
	const headers = {
		"Content-Type": "text/event-stream; charset=utf-8",
		"Cache-Control": "no-store",
		"X-Next": next,
	};
	return { response: new Response(answer, { headers }) };
}
