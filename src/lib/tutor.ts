import type { MessageKey, Translate } from "./i18n";
import { askTutor, tutorConversations } from "./monopane";

/**
 * The AI tutor on the catalogue and on a lesson: the signed-in user's latest
 * conversation and a box to ask in. Monopane answers from the academy's own
 * lessons, names the ones it used, refuses a question of a quiz the person
 * has open, and keeps a conversation 30 days for the person only. It is shown
 * only while the academy has the tutor on: Monopane says so when asked for
 * the conversations.
 */

export interface TutorView {
	/** The conversation shown, which a question goes on with; null for a new one. */
	conversationId: string | null;
	exchanges: {
		question: string;
		answer: string;
		/** The lessons the answer came from, in the order it numbers them. */
		sources: { title: string; href: string }[];
	}[];
	/** "Start a new conversation", while one is shown. */
	newHref: string | null;
	/** Why the last question was not answered, in plain words. */
	error: string | null;
	/** What the person typed, kept when it was not answered. */
	typed: string;
}

export type TutorProblem = { error: string; typed: string };

export const isTutorForm = (form: FormData) => form.get("do") === "tutor-ask";

const REFUSALS: Record<string, MessageKey> = {
	AI_BUDGET_REACHED: "tutor.budgetReached",
	VALIDATION_ERROR: "tutor.tooLong",
};

/**
 * Asks the tutor the question in the form, as the user, from where they are
 * (`courseId` and `lessonId` on a lesson; none on the catalogue). Returns where
 * to go once it is answered, or why it was not (in the page's words, `t`),
 * with what they typed. Sent by the tutor box's script (`Accept:
 * text/event-stream`), the answer as Monopane writes it instead, with where
 * to go once it is answered in `X-Tutor-Next`.
 */
export async function tutorAction(
	userId: string,
	form: FormData,
	here: URL,
	place: { courseId?: string; lessonId?: string },
	t: Translate,
	request: Request,
): Promise<{ redirect: string } | { response: Response } | TutorProblem> {
	const message = String(form.get("body") ?? "").trim();
	const conversationId = String(form.get("conversationId") ?? "") || undefined;
	if (!message) return { error: t("tutor.writeFirst"), typed: "" };
	const stream = request.headers.get("Accept") === "text/event-stream";
	const code = await askTutor(userId, { message, conversationId, ...place }, stream);
	if (code === null) return { redirect: tutorHref(here) };
	if (typeof code !== "string") {
		const headers = {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Tutor-Next": tutorHref(here),
		};
		return { response: new Response(code, { headers }) };
	}
	return {
		error: t(Object.hasOwn(REFUSALS, code) ? (REFUSALS[code] as MessageKey) : "tutor.notNow"),
		typed: message,
	};
}

/**
 * This page at the tutor, keeping only the catalogue's search and topic
 * (`q`, `tag`): never a notice or an open form of another part of the page.
 */
function tutorHref(here: URL, fresh = false): string {
	const kept = new URLSearchParams();
	for (const name of ["q", "tag"]) {
		const value = here.searchParams.get(name);
		if (value) kept.set(name, value);
	}
	if (fresh) kept.set("tutor", "new");
	const query = kept.toString();
	return `${here.pathname}${query ? `?${query}` : ""}#tutor`;
}

// A lesson is the place; the catalogue has none. (The API fills `courseId` from an answer's
// first source, so a catalogue question can carry a course.)
export const askedFrom = (exchange: { lessonId: string | null }, place: { lessonId?: string }) =>
	exchange.lessonId === (place.lessonId ?? null);

/** The tutor for this page, or null while the academy has it off. `?tutor=new` starts over. */
export async function tutorView(
	userId: string,
	here: URL,
	problem: TutorProblem | null,
	place: { lessonId?: string },
	t: Translate,
): Promise<TutorView | null> {
	const conversations = await tutorConversations(userId);
	if (!conversations) return null;
	const [first] = conversations;
	const last = first?.messages.at(-1);
	// Only a conversation last asked from this place (a lesson, or the catalogue) goes on here.
	const latest =
		here.searchParams.get("tutor") === "new" || !last || !askedFrom(last, place)
			? undefined
			: first;
	return {
		conversationId: latest?.id ?? null,
		exchanges: (latest?.messages ?? []).map((exchange) => ({
			question: exchange.message,
			answer: exchange.answer,
			sources: exchange.sources.map((source) => ({
				title: t("tutor.source", { lesson: source.lessonTitle, course: source.courseTitle }),
				href: `/courses/${source.courseSlug}/${source.lessonId}`,
			})),
		})),
		newHref: latest ? tutorHref(here, true) : null,
		error: problem?.error ?? null,
		typed: problem?.typed ?? "",
	};
}
