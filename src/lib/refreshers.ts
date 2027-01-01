/**
 * Refreshers: a few questions from a course, sent to a person some weeks
 * after they completed it. This page is where they open and answer them, as
 * themselves, and where they say they want none. Nothing here is graded, and
 * nothing changes the course or its certificate.
 */
import { andList } from "./format";
import type { Words } from "./i18n";
import { courseLang } from "./metadata";
import {
	type Refreshers,
	answerRefresher,
	chooseRefreshers,
	listPublishedCourses,
	listRefreshers,
	openRefreshers,
} from "./monopane";
import type { PageContext, PageResult } from "./pages";
import { isPrefetch, signInUrl } from "./sign-in";

export const REFRESHERS_PAGE = "/refreshers";

export type RefresherCard = Pick<
	Refreshers["data"][number]["cards"][number],
	"id" | "question" | "options" | "chosen" | "correctOption" | "answer"
> & { lesson: { title: string; href: string } | null };

export interface RefreshersPage {
	refreshers: {
		id: string;
		title: string;
		lang: string | null;
		courseChanged: boolean;
		done: boolean;
		cards: RefresherCard[];
	}[];
	off: boolean;
}

/** The one line on My learning; null for someone sent none lately who did not turn them off. */
export function refreshersLine({ data, off }: Refreshers, { t, lang }: Words): string | null {
	const waiting = data.filter(({ done, courseChanged }) => !done && !courseChanged);
	if (waiting.length > 0) {
		const titles = waiting.map(({ course }) => course.title);
		return t("refreshers.waiting", {
			count: titles.length,
			courses: andList(titles, lang),
		});
	}
	if (off) return t("refreshers.isOff");
	return data.length > 0 ? t("refreshers.kept") : null;
}

export async function refreshersPage(context: PageContext): Promise<PageResult<RefreshersPage>> {
	const { user } = context.locals;
	const to = (path: string) => ({ response: context.redirect(path, 303) });
	if (!user) return to(signInUrl(REFRESHERS_PAGE));
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		const value = (name: string) => String(form.get(name) ?? "");
		if (value("do") === "choice") await chooseRefreshers(user.userId, form.get("send") !== "on");
		else await answerRefresher(user.userId, value("refresher"), value("card"), value("option"));
		return to(REFRESHERS_PAGE);
	}
	// A page fetched ahead of a click was not opened by anyone yet.
	const read = isPrefetch(context.request) ? listRefreshers : openRefreshers;
	const [{ data, off }, courses] = await Promise.all([read(user.userId), listPublishedCourses()]);
	return {
		data: {
			off,
			refreshers: data.map(({ id, course, courseChanged, done, cards }) => {
				const published = courses.find((one) => one.id === course.id);
				return {
					id,
					title: course.title,
					lang: published ? courseLang(published) : null,
					courseChanged,
					done,
					cards: cards.map((card) => ({
						...card,
						lesson: card.lesson && {
							title: card.lesson.title,
							href: `/courses/${course.slug}/${card.lesson.id}`,
						},
					})),
				};
			}),
		},
	};
}
