import type { MessageKey, Translate } from "./i18n";
import { askTutor, suggestTutorQuestions, tutorConversations } from "./monopane";

/**
 * The AI tutor on the catalogue and beside a lesson: the signed-in user's
 * latest conversation and a box to ask in. Beside a lesson it also suggests
 * questions, explains words of the lesson, shows an example, and asks
 * questions of its own (a quiz that counts for nothing, a talk). Monopane answers from the site's own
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
		/** The choices of a question the tutor asked, to answer with a tap. */
		choices: string[];
		/** The lessons the answer came from, in the order it numbers them. */
		sources: { title: string; href: string }[];
	}[];
	/** "Start a new conversation", while one is shown. */
	newHref: string | null;
	/** Why the last question was not answered, in plain words. */
	error: string | null;
	/** What the person typed, kept when it was not answered. */
	typed: string;
	/** The words of the lesson they asked about, kept with it. */
	words: string;
	/** Beside a lesson; null on the catalogue. */
	panel: {
		open: boolean;
		openHref: string;
		closeHref: string;
		/** Null until they are asked for: the script does, once the panel is open. */
		offers: TutorOffers | null;
	} | null;
}

export type TutorOffers = { suggestions: string[]; hasText: boolean; error: string | null };

export type TutorProblem = { error: string; typed: string; words?: string };

/** The lesson a question is asked from; nothing on the catalogue. */
type Place = { courseId?: string; lessonId?: string };

/** The ways to be helped with a lesson by a tap, and what each is called. */
export const TUTOR_HELP = {
	explain: "tutor.explain",
	quiz: "tutor.quiz",
	example: "tutor.example",
	talk: "tutor.talk",
} as const satisfies Record<string, MessageKey>;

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
	place: Place,
	t: Translate,
	request: Request,
): Promise<{ redirect: string } | { response: Response } | TutorProblem> {
	const field = (name: string) => String(form.get(name) ?? "").trim();
	const conversationId = field("conversationId") || undefined;
	const typed = field("body");
	const words = field("selection");
	const way = field("help");
	const help =
		place.lessonId && Object.hasOwn(TUTOR_HELP, way) ? (way as keyof typeof TUTOR_HELP) : undefined;
	// A suggestion or a choice tapped, a way tapped, or what they wrote.
	const message = field("say") || (help ? t(TUTOR_HELP[help]) : typed);
	const problem = { typed, words };
	if (help === "explain" && !words) return { error: t("tutor.chooseWords"), ...problem };
	if (!message) return { error: t("tutor.writeFirst"), ...problem };
	const selection =
		place.lessonId && words && !field("say") && (!help || help === "explain") ? words : undefined;
	// The pill taken off: what they write is about the courses. What is tapped is this lesson's.
	const about = help || selection || field("say") || field("about") === "lesson" ? place : {};
	const stream = request.headers.get("Accept") === "text/event-stream";
	const question = {
		message,
		conversationId,
		courseId: about.courseId,
		lessonId: about.lessonId,
		help,
		selection,
	};
	const code = await askTutor(userId, question, stream);
	// Beside a lesson: the conversation just had, also when it was not about the lesson.
	const next = tutorHref(here, place.lessonId ? "last" : undefined);
	if (code === null) return { redirect: next };
	if (typeof code !== "string") {
		const headers = {
			"Content-Type": "text/event-stream; charset=utf-8",
			"Cache-Control": "no-store",
			"X-Tutor-Next": next,
		};
		return { response: new Response(code, { headers }) };
	}
	return {
		error: t(Object.hasOwn(REFUSALS, code) ? (REFUSALS[code] as MessageKey) : "tutor.notNow"),
		...problem,
		typed: typed || message,
	};
}

/** What to offer as the tutor opens beside a lesson with nothing asked yet. */
export async function tutorOffers(
	userId: string,
	place: Place,
	t: Translate,
): Promise<TutorOffers> {
	const { courseId, lessonId = "" } = place;
	const offers = await suggestTutorQuestions(userId, { courseId, lessonId }).catch(() => "");
	if (typeof offers !== "string") return { ...offers, error: null };
	const error = offers === "AI_BUDGET_REACHED" ? t("tutor.budgetReached") : null;
	return { suggestions: [], hasText: true, error };
}

/**
 * This page at the tutor, keeping only the catalogue's search and topic
 * (`q`, `tag`): never a notice or an open form of another part of the page.
 */
function tutorHref(here: URL, tutor?: "new" | "open" | "last"): string {
	const kept = new URLSearchParams();
	for (const name of ["q", "tag"]) {
		const value = here.searchParams.get(name);
		if (value) kept.set(name, value);
	}
	if (tutor) kept.set("tutor", tutor);
	const query = kept.toString();
	return `${here.pathname}${query ? `?${query}` : ""}#tutor`;
}

// A lesson is the place; the catalogue has none. (The API fills `courseId` from an answer's
// first source, so a catalogue question can carry a course.)
export const askedFrom = (exchange: { lessonId: string | null }, place: { lessonId?: string }) =>
	exchange.lessonId === (place.lessonId ?? null);

/**
 * The tutor for this page, or null while the site has it off. In the
 * address, `tutor=new` starts over, `tutor=last` goes on with the latest
 * conversation wherever it was asked, and any `tutor` opens it beside a lesson.
 */
export async function tutorView(
	userId: string,
	here: URL,
	problem: TutorProblem | null,
	place: Place,
	t: Translate,
): Promise<TutorView | null> {
	const conversations = await tutorConversations(userId);
	if (!conversations) return null;
	const [first] = conversations;
	const last = first?.messages.at(-1);
	// Only a conversation last asked from this place (a lesson, or the catalogue) goes on here.
	const asked = here.searchParams.get("tutor");
	const latest =
		asked === "new" || !last || !(asked === "last" || askedFrom(last, place)) ? undefined : first;
	// Asked for here only where the address opens the tutor or a question was
	// refused, which work without script: a lesson is never slower for them.
	const offers =
		place.lessonId && (asked !== null || problem) && !latest
			? await tutorOffers(userId, place, t)
			: null;
	return {
		conversationId: latest?.id ?? null,
		exchanges: (latest?.messages ?? []).map((exchange) => ({
			question: exchange.message,
			answer: exchange.answer,
			choices: exchange.choices ?? [],
			sources: exchange.sources.map((source) => ({
				title: t("tutor.source", { lesson: source.lessonTitle, course: source.courseTitle }),
				href: `/courses/${source.courseSlug}/${source.lessonId}`,
			})),
		})),
		newHref: latest ? tutorHref(here, "new") : null,
		error: problem?.error ?? offers?.error ?? null,
		typed: problem?.typed ?? "",
		words: problem?.words ?? "",
		panel: place.lessonId
			? {
					open: asked !== null || problem !== null,
					openHref: tutorHref(here, "open"),
					closeHref: here.pathname,
					offers,
				}
			: null,
	};
}
