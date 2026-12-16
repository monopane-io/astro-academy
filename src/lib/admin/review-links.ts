/**
 * A course's Share for review page (from its header): links that show the course, drafts included, to
 * someone without an admin account (a client, a subject expert), on this
 * site at `/review/<link>`, until each ends or is revoked. Nothing the
 * reviewer does is recorded. A new link is shown once, in the answer to the
 * form that made it.
 */
import { longDate } from "../format";
import type { PageContext, PageResult } from "../pages";
import { type ApiCourse, type CourseHead, courseHead } from "./content";
import { doneMessage, found, go, handle, minutesLeft, signedIn, text } from "./pages";
import { languageName } from "./translations";

interface ApiReviewLink {
	id: string;
	language: string | null;
	createdByName: string | null;
	createdAt: string;
	expiresAt: string;
	revokedAt: string | null;
}

export interface ReviewLinksData {
	course: CourseHead;
	/** The languages a link may show the course in: its own first. */
	languages: { value: string; label: string }[];
	links: {
		id: string;
		language: string;
		madeBy: string;
		made: string;
		until: string;
		state: "Works" | "Ended" | "Revoked";
	}[];
	/** The link just made, shown this once. */
	shown: { url: string; until: string } | null;
	done?: string;
	error?: string;
	minutesLeft: number;
}

export function reviewLinksPage(context: PageContext): Promise<PageResult<ReviewLinksData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const base = `/courses/${encodeURIComponent(courseId)}`;
		const here = `/admin/courses/${courseId}/review`;
		const lang = context.locals.lang;
		let shown: ReviewLinksData["shown"] = null;
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "revoke-review-link") {
				await api.send(
					"DELETE",
					`${base}/review-links/${encodeURIComponent(text(form, "linkId"))}`,
				);
				return go(context, here, "Review link revoked: it no longer opens");
			}
			const language = text(form, "language");
			const made = await api.send<{ token: string; expiresAt: string }>(
				"POST",
				`${base}/review-links`,
				{ language: language || null, days: Number(text(form, "days")) || 7 },
			);
			// On this site's own address, whichever address Monopane knows for it.
			shown = {
				url: new URL(`/review/${made.token}`, context.url).href,
				until: longDate(made.expiresAt, lang),
			};
			return {};
		});
		if (result instanceof Response) return result;
		const [course, links, translations] = await Promise.all([
			found(context, api.get<ApiCourse>(base)),
			api.get<{ data: ApiReviewLink[] }>(`${base}/review-links`),
			api.get<{ data: { language: string }[] }>(`${base}/translations`).catch(() => ({ data: [] })),
		]);
		if (course instanceof Response) return course;
		const now = Date.now();
		return {
			course: courseHead(course),
			languages: [
				{
					value: "",
					label: course.language ? `${languageName(course.language)} (its own)` : "Its own",
				},
				...translations.data.map(({ language }) => ({
					value: language,
					label: languageName(language),
				})),
			],
			links: links.data.map((link) => ({
				id: link.id,
				language: link.language ? languageName(link.language) : "Its own",
				madeBy: link.createdByName || "an admin",
				made: longDate(link.createdAt, lang),
				until: longDate(link.expiresAt, lang),
				state: link.revokedAt
					? "Revoked"
					: new Date(link.expiresAt).getTime() <= now
						? "Ended"
						: "Works",
			})),
			shown,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
