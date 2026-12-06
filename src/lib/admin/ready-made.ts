/**
 * Ready-made courses, for the admin area: the catalogue of a content
 * provider the academy licenses (Go1), searched by words, topic and
 * language a page at a time, and a course added from it. Connecting the
 * provider with the company's own credential is done by an owner or admin in
 * the Monopane console; this page only reads whether it is connected.
 *
 * A course added here is the academy's like any other: it starts as a draft,
 * and the admin is taken to it to look at it and publish it. It plays in the
 * provider's player, and its completion comes back from the provider.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import { signedIn } from "./pages";

/** The one provider so far. */
const PROVIDER = "go1";
/** How many courses a page of the catalogue shows. */
const PAGE_SIZE = 20;

interface ApiConnection {
	connected: boolean;
}
interface ApiCatalogCourse {
	providerCourseId: string;
	title: string;
	description: string | null;
	imageUrl: string | null;
	estimatedMinutes: number | null;
	language: string | null;
	kind: string | null;
	publisher: string | null;
	courseId: string | null;
}
interface ApiCatalogPage {
	data: ApiCatalogCourse[];
	total: number;
	offset: number;
	nextOffset: number | null;
}

/** The languages the filter offers, as Go1 names them. */
export const CATALOG_LANGUAGES = [
	{ value: "en", label: "English" },
	{ value: "fr", label: "French" },
	{ value: "de", label: "German" },
	{ value: "es", label: "Spanish" },
	{ value: "pt", label: "Portuguese" },
	{ value: "it", label: "Italian" },
	{ value: "nl", label: "Dutch" },
	{ value: "ja", label: "Japanese" },
	{ value: "zh", label: "Chinese" },
];

const LANGUAGE_NAMES = new Map(
	CATALOG_LANGUAGES.map((language) => [language.value, language.label]),
);

/** "Interactive", "Video": how the provider calls a course, in a word. */
const KINDS: Record<string, string> = {
	course: "Course",
	video: "Video",
	interactive: "Interactive",
	document: "Document",
	audio: "Audio",
	text: "Reading",
	link: "Link",
	playlist: "Playlist",
};

export interface CatalogRow {
	/** The provider's own reference, sent back to add the course. */
	reference: string;
	title: string;
	description: string;
	imageUrl: string | null;
	/** "45 minutes", "3 hours"; empty when the provider does not say. */
	length: string;
	language: string;
	kind: string;
	publisher: string;
	/** The academy's course made from it, when it was added already. */
	courseHref: string | null;
}

export interface ReadyMadeData {
	/** Whether the academy is connected to the provider in this environment. */
	connected: boolean;
	courses: CatalogRow[];
	search: string;
	topic: string;
	language: string;
	clearHref: string | null;
	moreHref: string | null;
	firstHref: string | null;
	summary: string;
	done?: string;
	error?: string;
	minutesLeft: number;
}

function lengthOf(minutes: number | null): string {
	if (!minutes) return "";
	if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"}`;
	const hours = Math.round(minutes / 6) / 10;
	return `${hours} hour${hours === 1 ? "" : "s"}`;
}

function languageOf(tag: string | null): string {
	if (!tag) return "";
	return LANGUAGE_NAMES.get(tag.slice(0, 2).toLowerCase()) ?? tag;
}

function readyMadeHref(query: {
	q?: string;
	topic?: string;
	language?: string;
	offset?: number;
	done?: string;
}) {
	const params = new URLSearchParams();
	if (query.q) params.set("q", query.q);
	if (query.topic) params.set("topic", query.topic);
	if (query.language) params.set("language", query.language);
	if (query.offset) params.set("offset", String(query.offset));
	if (query.done) params.set("done", query.done);
	const text = params.toString();
	return text ? `/admin/ready-made?${text}` : "/admin/ready-made";
}

/**
 * GET reads whether the provider is connected and searches its catalogue.
 * POST adds a course (`do=add`, `reference`) and goes to it.
 */
export function readyMadePage(context: PageContext): Promise<PageResult<ReadyMadeData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const search = (asked.get("q") ?? "").trim().slice(0, 200);
		const topic = (asked.get("topic") ?? "").trim().slice(0, 100);
		const askedLanguage = asked.get("language") ?? "";
		const language = LANGUAGE_NAMES.has(askedLanguage) ? askedLanguage : "";
		const offset = Math.min(
			Math.max(Number.parseInt(asked.get("offset") ?? "0", 10) || 0, 0),
			9_950,
		);
		const done = asked.get("done") ?? undefined;
		let error: string | undefined;

		if (context.request.method === "POST") {
			const form = await context.request.formData();
			const reference = String(form.get("reference") ?? "").trim();
			if (form.get("do") === "add" && reference) {
				try {
					const course = await api.send<{ id: string }>(
						"POST",
						`/content-connections/${PROVIDER}/courses`,
						{ providerCourseId: reference, status: "draft" },
					);
					const message = "Course added as a draft. Look through it, then publish it.";
					return context.redirect(
						`/admin/courses/${encodeURIComponent(course.id)}?done=${encodeURIComponent(message)}`,
						303,
					);
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					error = failure.message;
				}
			}
		}

		const connection = await api.get<ApiConnection>(`/content-connections/${PROVIDER}`);
		const base = {
			connected: connection.connected,
			search,
			topic,
			language,
			clearHref: search || topic || language ? readyMadeHref({}) : null,
			done,
			error,
			minutesLeft: Math.max(1, Math.floor((session.expires - Date.now()) / 60000)),
		};
		if (!connection.connected) {
			return { ...base, courses: [], moreHref: null, firstHref: null, summary: "" };
		}

		let page: ApiCatalogPage = { data: [], total: 0, offset, nextOffset: null };
		try {
			page = await api.get<ApiCatalogPage>(`/content-connections/${PROVIDER}/catalog`, {
				q: search || undefined,
				topic: topic || undefined,
				language: language || undefined,
				limit: PAGE_SIZE,
				offset,
			});
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			base.error = base.error ?? failure.message;
		}
		const shown = page.data.length;
		const from = offset + 1;
		return {
			...base,
			courses: page.data.map((course) => ({
				reference: course.providerCourseId,
				title: course.title,
				description: course.description ?? "",
				imageUrl: course.imageUrl,
				length: lengthOf(course.estimatedMinutes),
				language: languageOf(course.language),
				kind: course.kind ? (KINDS[course.kind] ?? "") : "",
				publisher: course.publisher ?? "",
				courseHref: course.courseId
					? `/admin/courses/${encodeURIComponent(course.courseId)}`
					: null,
			})),
			moreHref:
				page.nextOffset === null
					? null
					: readyMadeHref({ q: search, topic, language, offset: page.nextOffset }),
			firstHref: offset > 0 ? readyMadeHref({ q: search, topic, language }) : null,
			summary:
				shown === 0
					? ""
					: `${from.toLocaleString("en")} to ${(offset + shown).toLocaleString("en")} of ${page.total.toLocaleString("en")}`,
		};
	});
}
