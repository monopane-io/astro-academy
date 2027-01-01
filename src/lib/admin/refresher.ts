/**
 * A course's Refresher tab: three to five questions a person is sent some
 * weeks after they complete the course. Monopane's AI drafts them or the
 * author writes them; nobody is sent any the author has not saved, and once
 * the course changes none goes until the author has saved them again.
 */
import type { PageContext, PageResult } from "../pages";
import type { RefresherCard } from "../refreshers";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { type AdminApi, AdminRequestFailed, FieldRefused } from "./api";
import { type ApiCourse, type CourseHead, courseHead } from "./content";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

const MOST_CARDS = 5;

interface ApiCard {
	lessonId: string;
	question: string;
	options: string[];
	correctOption: string | null;
	answer: string;
}

interface ApiRefresher {
	enabled: boolean;
	delayDays: number;
	cards: (ApiCard & { id: string; answered: number; missed: number })[];
	courseChanged: boolean;
	approvedAt: string | null;
	sent: number;
	opened: number;
	updatedAt: string | null;
}

/** One question as the form has it. */
export interface CardForm {
	question: string;
	/** One a line, the right one first. */
	options: string;
	answer: string;
	lessonId: string;
}

export interface RefresherData extends AdminPage {
	course: CourseHead;
	enabled: boolean;
	delayDays: string;
	/** Whether anything goes out now, in a sentence. */
	state: string;
	/** The course changed since the questions were approved. */
	courseChanged: boolean;
	hasCards: boolean;
	/** The form holds a draft by AI, or what was refused: not saved. */
	drafted: boolean;
	/** Five places, the empty ones last. */
	cards: CardForm[];
	lessons: { value: string; label: string }[];
	updatedAt: string;
	/** The questions people get, as they see them once answered, and how often each was missed. */
	approved: { card: RefresherCard; result: string | null; missedMost: boolean }[];
	use: { name: string; value: string }[];
}

const lines = (value: string) =>
	value
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);

const cardForm = (card: ApiCard): CardForm => ({
	question: card.question,
	options: [card.correctOption, ...card.options.filter((one) => one !== card.correctOption)]
		.filter(Boolean)
		.join("\n"),
	answer: card.answer,
	lessonId: card.lessonId,
});

const EMPTY: CardForm = { question: "", options: "", answer: "", lessonId: "" };

/** The questions of the form; a place without a question is left out. */
function cardsFrom(form: FormData): ApiCard[] {
	const cards = Array.from({ length: MOST_CARDS }, (_, i) => i).flatMap((i): ApiCard[] => {
		const question = text(form, `question${i}`);
		if (!question) return [];
		const options = lines(text(form, `options${i}`));
		const answer = text(form, `answer${i}`);
		const lessonId = text(form, `lessonId${i}`);
		if (options.length === 1)
			throw new FieldRefused(`options${i}`, "Give at least two answers to choose from, or none.");
		if (options.length > 5) throw new FieldRefused(`options${i}`, "Give five answers at most.");
		if (new Set(options).size < options.length)
			throw new FieldRefused(`options${i}`, "Two of these are the same.");
		if (!answer) throw new FieldRefused(`answer${i}`, "Say what the answer is, and why.");
		if (!lessonId) throw new FieldRefused(`lessonId${i}`, "Choose the lesson that teaches it.");
		return [
			{
				lessonId,
				question,
				// In the order of the alphabet, so the right one is not always first.
				options: options.toSorted((a, b) => a.localeCompare(b, "en", { numeric: true })),
				correctOption: options[0] ?? null,
				answer,
			},
		];
	});
	if (cards.length === 0) throw new FieldRefused("question0", "Write at least one question.");
	return cards;
}

async function act(
	context: PageContext,
	api: AdminApi,
	courseId: string,
	form: FormData,
): Promise<Response | { draft: ApiCard[] }> {
	const path = `/courses/${encodeURIComponent(courseId)}/refresher`;
	const here = `/admin/courses/${courseId}/refresher`;
	switch (text(form, "do")) {
		case "draft": {
			const { cards } = await api.send<{ cards: ApiCard[] }>("POST", `${path}/draft`);
			return { draft: cards };
		}
		case "approve":
			await api.send("PATCH", path, {
				cards: cardsFrom(form),
				expectedUpdatedAt: text(form, "updatedAt") || undefined,
			});
			return go(context, here, "Approved: these are the questions people get", "questions");
		default: {
			const enabled = form.get("enabled") === "on";
			const delayDays = Number(text(form, "delayDays"));
			if (!Number.isInteger(delayDays) || delayDays < 7 || delayDays > 180)
				throw new FieldRefused("delayDays", "Give a number of days from 7 to 180.");
			await api.send("PATCH", path, { enabled, delayDays });
			return go(context, here, enabled ? "Saved: refreshers are on" : "Saved: refreshers are off");
		}
	}
}

export function refresherPage(context: PageContext): Promise<PageResult<RefresherData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const path = `/courses/${encodeURIComponent(courseId)}`;
		let draft: ApiCard[] | null = null;
		const result = await handle(context, async (form) => {
			try {
				const done = await act(context, api, courseId, form);
				if (done instanceof Response) return done;
				draft = done.draft;
				return {};
			} catch (failure) {
				if (failure instanceof AdminRequestFailed && failure.code === "AI_BUDGET_REACHED") {
					throw new AdminRequestFailed(
						409,
						`This uses AI, which is off for this site or has used this month's budget. You can write the questions yourself. ${WHO_SETS_AI_BUDGET}`,
					);
				}
				throw failure;
			}
		});
		if (result instanceof Response) return result;
		const [course, refresher, lessons] = await Promise.all([
			found(context, api.get<ApiCourse>(path)),
			found(context, api.get<ApiRefresher>(`${path}/refresher`)),
			api.all<{ id: string; title: string; position: number; status: string }>(`${path}/lessons`),
		]);
		if (course instanceof Response) return course;
		if (refresher instanceof Response) return refresher;
		const typed = result.typed?.do === "approve" ? result.typed : undefined;
		const setting = result.typed && !typed ? result.typed : undefined;
		const filled = typed
			? Array.from({ length: MOST_CARDS }, (_, i) => ({
					question: typed[`question${i}`] ?? "",
					options: typed[`options${i}`] ?? "",
					answer: typed[`answer${i}`] ?? "",
					lessonId: typed[`lessonId${i}`] ?? "",
				}))
			: (draft ?? refresher.cards).map(cardForm);
		const most = Math.max(0, ...refresher.cards.map(({ missed }) => missed));
		const hasCards = refresher.cards.length > 0;
		return {
			course: courseHead(course),
			enabled: setting ? setting.enabled === "on" : refresher.enabled,
			delayDays: setting?.delayDays ?? String(refresher.delayDays),
			state: !hasCards
				? "Nobody is sent a refresher yet: it has no questions."
				: !refresher.enabled
					? "Nobody is sent a refresher while this is off."
					: refresher.courseChanged
						? "Nobody is sent a refresher until you have looked at the questions again."
						: course.status === "published"
							? `People get the questions approved on ${longDate(refresher.approvedAt ?? "")}.`
							: "Nobody is sent a refresher while the course is not published.",
			courseChanged: refresher.courseChanged,
			hasCards,
			drafted: draft !== null || typed !== undefined,
			cards: Array.from({ length: MOST_CARDS }, (_, i) => filled[i] ?? EMPTY),
			lessons: lessons
				.filter(({ status }) => status !== "archived")
				.sort((a, b) => a.position - b.position)
				.map(({ id, title }) => ({ value: id, label: title })),
			updatedAt: typed?.updatedAt ?? refresher.updatedAt ?? "",
			approved: refresher.cards.map(({ id, answered, missed, lessonId, ...card }) => ({
				card: { ...card, id, chosen: null, lesson: null },
				result: answered > 0 ? `Missed by ${missed} of ${answered}` : null,
				missedMost: missed > 0 && missed === most,
			})),
			use:
				refresher.sent > 0
					? [
							{ name: "Sent", value: String(refresher.sent) },
							{ name: "Opened", value: String(refresher.opened) },
						]
					: [],
			done: doneMessage(context),
			error: result.error,
			errors: result.errors,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
