/**
 * What each page does, with no markup. A page file calls one function here,
 * returns its `response` if there is one (a redirect, or "Page not found"),
 * and otherwise draws `data`.
 *
 * Everything about how the site behaves is in this file and the ones it
 * imports; everything about how it looks is in src/pages, src/layouts,
 * src/components and src/styles. To restyle the site, or rebuild it on
 * another UI library, change the second group and leave this alone.
 */
import { env } from "cloudflare:workers";
import type { APIContext } from "astro";
import {
	AGENT_PAGE,
	type AgentSetup,
	DEFAULT_KEY_NAME,
	agentSetups,
	connectorUrl,
	serverName,
} from "./agent";
import { getAuthAdapter } from "./auth";
import { loginRedirect, verifyHandoff } from "./auth/jwt";
import {
	OIDC_PENDING_MAX_AGE,
	addPending,
	createOidcClient,
	pendingFor,
	readPendingList,
} from "./auth/oidc";
import {
	SSO_CALLBACK_PATH,
	SSO_PENDING_MAX_AGE,
	type SsoWho,
	beginSingleSignOn,
	connectionIdOf,
	readSsoPending,
} from "./auth/single-sign-on";
import { type AuthAdapter, type Identity, normaliseEmail } from "./auth/types";
import { buildCatalog, catalogText, searchResults } from "./catalog";
import type { Config } from "./config";
import { BADGE_VERIFIER_URL, badgeFileName, badgeSummary, linkedInUrl } from "./credential";
import {
	type DiscussionView,
	discussionAction,
	discussionOn,
	discussionView,
	isDiscussionForm,
} from "./discussion";
import { type EmbedFrame, type LinkCard, embedFrame, linkCard } from "./embeds";
import { formatMinutes, formatSeconds } from "./format";
import {
	type LabEmbed,
	STEP_LABELS,
	type StepStatus,
	checkProblemText,
	isEmbeddedLab,
	labEmbed,
	labSteps,
	stepMessage,
} from "./labs";
import {
	type LiveSessionState,
	type LiveSessionView,
	cancelledWithSession,
	isLiveSessionForm,
	joinNow,
	liveSessionAction,
	liveSessionStates,
	liveSessionView,
	whenText,
} from "./live-session";
import {
	type Caption,
	type Chapter,
	captionsOf,
	chaptersOf,
	courseAudience,
	courseLanguage,
	lessonMinutes,
	levelLabel,
	objectivesOf,
	transcriptOf,
} from "./metadata";
import {
	type Activity,
	type AssessmentResult,
	type Assignment,
	type BoughtDispatch,
	type Course,
	type CourseRating,
	type Credential,
	type Enrollment,
	type EnrollmentProgress,
	type GradedSubmission,
	type LabStepStanding,
	type Launch,
	type Leaderboard,
	type Lesson,
	type LessonOpening,
	MAX_AGENT_KEYS,
	type MyPoints,
	type OutlineSection,
	type Path,
	type PathEnrollment,
	PrerequisitesNotMet,
	type Progress,
	type QuizAttempt,
	type QuizRefusal,
	type ReleaseRule,
	SEARCH_MAX_LENGTH,
	type SearchHit,
	type SurveyAnswer,
	type SurveyQuestion,
	type TeamMember,
	acknowledge,
	acknowledgedAt,
	answerSurvey,
	changeDiscussionSettings,
	completeActivity,
	courseRatings,
	discussionSettings,
	enrol,
	enrolInPath,
	enrollmentSurvey,
	findEnrollment,
	finishSingleSignOn,
	forgetContent,
	getLeaderboard,
	getMyPoints,
	getOutline,
	getPublishedCourse,
	getPublishedPath,
	handOutSeat,
	isPaid,
	isSequential,
	issueCredential,
	issuePathCredential,
	labStanding,
	latestPracticeResult,
	launchActivity,
	launchProviderCourse,
	lessonOpenings,
	listAgentKeys,
	listAllOffers,
	listBoughtCodes,
	listBoughtDispatches,
	listEnrollments,
	listLessonActivities,
	listMyAssignments,
	listMyTeam,
	listOffers,
	listPathEnrollments,
	listPublishedCourses,
	listPublishedPaths,
	lmsPeopleOf,
	lmsSetupLink,
	makeAgentKey,
	managesSomeone,
	newReplies,
	openBadge,
	prerequisitesOf,
	progressByActivity,
	publishedTags,
	readDiscussion,
	readEnrollment,
	readOrder,
	redeemAccessCode,
	releaseRuleOf,
	remindMyTeam,
	revokeAgentKey,
	runLabCheck,
	searchCatalog,
	seatsOf,
	sessionCalendar,
	setLeaderboardHidden,
	startCheckout,
	startQuizAttempt,
	startSingleSignOn,
	submitQuiz,
	syncProviderProgress,
	userSessions,
	verify,
} from "./monopane";
import type { BoughtCode } from "./monopane";
import { type ResultView, practiceStartHref, resultView } from "./practice";
import { type LessonState, isDone, lessonStates, totals } from "./progress";
import {
	type Question,
	answersFromForm,
	attemptsText,
	drawsQuestions,
	exhaustedText,
	fieldName,
	passingThreshold,
	readQuestions,
	waitText,
} from "./quiz";
import {
	type LmsPersonView,
	type LmsSale,
	type Offer,
	type PriceView,
	type SeatView,
	type TeamSale,
	lmsPeopleViews,
	lmsSaleOf,
	priceView,
	saleFor,
	seatViews,
	seatsCsv,
	takenHere,
	teamSaleOf,
	tilePrice,
} from "./selling";
import { openValue, safeNext, safeReturn, sealValue } from "./session";
import {
	AccessEnded,
	isPrefetch,
	keepSession,
	keepState,
	noSignInForPrefetch,
	readState,
	signIn,
	signInUrl,
	signOut,
	takeState,
} from "./sign-in";
import { renderText } from "./text";
import { type TutorProblem, type TutorView, isTutorForm, tutorAction, tutorView } from "./tutor";
import { type VideoPlayer, videoPlayer } from "./video";

/** The parts of Astro a page hands over. `Astro` itself satisfies this. */
export type PageContext = Pick<
	APIContext,
	"locals" | "params" | "url" | "request" | "cookies" | "redirect" | "rewrite"
>;

/** A page either answers at once (redirect, not found) or has data to draw. */
export type PageResult<T> =
	| { response: Response; data?: undefined }
	| { response?: undefined; data: T };

const page = <T>(data: T): PageResult<T> => ({ data });
const respond = <T>(response: Response): PageResult<T> => ({ response });

/**
 * Where a visitor goes once signed in. The browser is told to drop what it
 * kept for this site, so a page it fetched or prefetched as a signed-out
 * visitor (the catalogue may be kept for a few seconds, lib/caching.ts) is
 * never shown in place of the signed-in one.
 */
function signedInRedirect<T>(context: Pick<APIContext, "redirect">, to: string): PageResult<T> {
	const response = context.redirect(to, 303);
	try {
		response.headers.set("Clear-Site-Data", '"cache"');
	} catch {
		// Headers that cannot change: the redirect still works without it.
	}
	return respond(response);
}
/** In the signed-out page's address when the person's access has ended (deactivated). */
export const ACCESS_ENDED = "ended";

/**
 * Sign a person in through this site's own sign-in and go on to `next`; for
 * someone deactivated in the admin area, the page that says their access
 * has ended, and nobody is signed in.
 */
async function signInAndGo<T>(
	context: PageContext,
	identity: Identity,
	adapter: AuthAdapter,
	next: string,
): Promise<PageResult<T>> {
	try {
		await signIn(identity, adapter, context.locals.config, context.cookies, context.url);
	} catch (error) {
		if (error instanceof AccessEnded) {
			return respond(context.redirect(`${SIGNED_OUT_PATH}?${ACCESS_ENDED}`, 303));
		}
		throw error;
	}
	return signedInRedirect(context, next);
}

const notFound = async <T>(context: PageContext): Promise<PageResult<T>> =>
	respond(await context.rewrite("/404"));

const longDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });
const percent = (fraction: number) => `${Math.round(fraction * 100)}%`;

// --- Shared view models -----------------------------------------------------

export type LessonStatus = "todo" | "started" | "done";

export interface CourseCard {
	slug: string;
	title: string;
	description: string | null;
	href: string;
	imageUrl: string | null;
	tags: { name: string; href: string }[];
	/** "45 min", or null when the course does not say. */
	duration: string | null;
	/** "Beginner", "Intermediate" or "Advanced", or null. */
	level: string | null;
	/** The language it is written in, by name ("Brazilian Portuguese"), or null. */
	language: string | null;
	/** Who it is for, or null. */
	audience: string | null;
	/** What a person will be able to do after it. */
	objectives: string[];
	/** The signed-in user's standing in the course, if enrolled. */
	enrolled: "active" | "completed" | null;
	/** Activities done and to do, for an enrolled user, when known. */
	progress: LessonState | null;
	/** "$49.00", "$9.00 a month" or "From $29.00": a paid course the user does not have. */
	price: string | null;
	/** The user bought this course. Shown in place of the price. */
	purchased: boolean;
	/** Its average rating and how many rated it, while the academy shows ratings. */
	rating?: CourseRating | null;
	/**
	 * Where a search found it, when that was in a lesson: the lesson's name and
	 * the words around the match (null for a paid course's lesson, never quoted).
	 */
	match?: { lesson: string; excerpt: string | null } | null;
}

export interface OutlineLesson {
	id: string;
	title: string;
	description: string | null;
	href: string;
	status: LessonStatus;
	/** "Done", "Not started", "1 of 2 done", or "" when the visitor is not enrolled. */
	statusLabel: string;
	current: boolean;
	/** The lesson is not open yet for the user: it shows a lock, and `opens` says when. */
	locked: boolean;
	/**
	 * When it opens: "Opens on 12 January", "Opens when you finish Setting
	 * up"; in a preview, the rule ("Opens 7 days after enrolling"). Null when
	 * there is nothing to say.
	 */
	opens: string | null;
}

export interface Outline {
	/** Null for lessons that sit directly under the course. */
	moduleTitle: string | null;
	moduleDescription: string | null;
	lessons: OutlineLesson[];
}

/** The catalogue searched or narrowed to a topic, or both. */
function catalogHref(query: string, tag: string | null): string {
	const params = new URLSearchParams();
	if (query) params.set("q", query);
	if (tag) params.set("tag", tag);
	const search = params.toString();
	return search ? `/?${search}` : "/";
}

export function courseCard(
	course: Course,
	enrollment?: Pick<Enrollment, "status"> & { progress?: EnrollmentProgress },
	offers: Offer[] = [],
): CourseCard {
	const enrolled = enrollment?.status;
	const progress = enrollment?.progress;
	const has = enrolled === "active" || enrolled === "completed";
	return {
		slug: course.slug,
		title: course.title,
		description: course.description ?? null,
		href: `/courses/${course.slug}`,
		imageUrl: course.imageUrl,
		tags: course.tags.map((name) => ({ name, href: catalogHref("", name) })),
		duration: course.estimatedMinutes ? formatMinutes(course.estimatedMinutes) : null,
		level: levelLabel(course),
		language: courseLanguage(course),
		audience: courseAudience(course),
		objectives: objectivesOf(course),
		enrolled: has ? enrolled : null,
		progress: progress && has ? { done: progress.completed, total: progress.total } : null,
		price: isPaid(course) && !has ? tilePrice(offers) : null,
		// `source` is newer than some versions of the SDK's types.
		purchased: has && (enrollment as { source?: string }).source === "purchase",
	};
}

export function lessonDuration(lesson: Lesson): string | null {
	const minutes = lessonMinutes(lesson);
	return minutes ? formatMinutes(minutes) : null;
}

function lessonStatus(state: LessonState | undefined): LessonStatus {
	if (!state || state.done === 0) return "todo";
	return state.done >= state.total ? "done" : "started";
}

function lessonStatusLabel(state: LessonState | undefined): string {
	if (!state) return "";
	if (state.total === 0) return "Nothing to do yet";
	if (state.done >= state.total) return "Done";
	if (state.done === 0) return "Not started";
	return `${state.done} of ${state.total} done`;
}

/** A day in words, "12 January", with the year when it is not this one. In UTC, as every date here. */
function dayOf(iso: string, now = new Date()): string {
	const at = new Date(iso);
	return at.toLocaleDateString("en-GB", {
		day: "numeric",
		month: "long",
		...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: "numeric" }),
		timeZone: "UTC",
	});
}

/**
 * When a lesson that is not open yet opens, in words: "Opens on 12 January"
 * or "Opens when you finish Setting up". Null for an open one.
 */
function opensText(
	opening: LessonOpening | undefined,
	lessons: { id: string; title: string }[],
): string | null {
	if (!opening || opening.state === "open") return null;
	if (opening.state === "waiting") {
		const before = lessons.find((lesson) => lesson.id === opening.waitingFor);
		return `Opens when you finish ${before?.title ?? "the lesson before it"}`;
	}
	return `Opens on ${dayOf(opening.opensAt)}`;
}

/** A lesson's or module's rule in words: "7 days after enrolling", "on 12 January". */
function ruleText(rule: ReleaseRule, on = "on "): string {
	if (rule.afterDays !== null) {
		return `${rule.afterDays} ${rule.afterDays === 1 ? "day" : "days"} after enrolling`;
	}
	return `${on}${dayOf(rule.date ?? "")}`;
}

/**
 * Each lesson's rule for when it opens, in words, for the admin area's
 * preview, where nothing is locked: "Opens 7 days after enrolling", "Opens
 * once the lessons before it are finished". Lessons that open with the
 * course are left out.
 */
export function releaseNotes(course: Course, sections: OutlineSection[]): Map<string, string> {
	const notes = new Map<string, string>();
	const inOrder = isSequential(course);
	let first = true;
	for (const section of sections) {
		const moduleRule = section.module ? releaseRuleOf(section.module) : null;
		for (const lesson of section.lessons) {
			const rules = [releaseRuleOf(lesson), moduleRule].filter((rule) => rule !== null);
			const times =
				rules.length === 2
					? `at the later of ${ruleText(rules[0], "")} and ${ruleText(rules[1], "")}`
					: rules.length === 1
						? ruleText(rules[0])
						: null;
			const after = inOrder && !first ? "once the lessons before it are finished" : null;
			first = false;
			if (times && after) notes.set(lesson.id, `Opens ${times}, ${after}`);
			else if (times || after) notes.set(lesson.id, `Opens ${times ?? after}`);
		}
	}
	return notes;
}

/** How a course's outline is drawn, beyond the user's progress. */
interface OutlineOptions {
	/** Where a lesson opens: its page on the site, or its preview in the admin area. */
	hrefOf?: (lessonId: string) => string;
	/** For someone enrolled: the lessons not open yet (lessonOpenings). */
	openings?: Map<string, LessonOpening>;
	/** In a preview: each lesson's rule for when it opens, in words. Nothing is locked. */
	notes?: Map<string, string>;
}

/**
 * A course's lessons as its pages show them. A lesson not open yet for the
 * user is locked, with when it opens, and stays a link: its page says so.
 */
export function outline(
	course: Course,
	sections: OutlineSection[],
	states: Map<string, LessonState>,
	currentLessonId?: string,
	options: OutlineOptions = {},
): Outline[] {
	const hrefOf = options.hrefOf ?? ((lessonId: string) => `/courses/${course.slug}/${lessonId}`);
	const all = sections.flatMap((section) => section.lessons);
	return sections.map((section) => ({
		moduleTitle: section.module?.title ?? null,
		moduleDescription: section.module?.description ?? null,
		lessons: section.lessons.map((lesson) => {
			const opens = opensText(options.openings?.get(lesson.id), all);
			return {
				id: lesson.id,
				title: lesson.title,
				description: lesson.description ?? null,
				href: hrefOf(lesson.id),
				status: lessonStatus(states.get(lesson.id)),
				statusLabel: opens ? "" : lessonStatusLabel(states.get(lesson.id)),
				current: lesson.id === currentLessonId,
				locked: opens !== null,
				opens: opens ?? options.notes?.get(lesson.id) ?? null,
			};
		}),
	}));
}

/**
 * Where a user stands in a course they are enrolled in: activities done and
 * to do, the lesson "Continue" opens, and, when everything open is done and
 * a lesson is still to open, when it does.
 */
async function standing(
	course: Course,
	enrollmentId: string,
): Promise<{ progress: LessonState; nextHref: string | null; opensNext: string | null }> {
	const [sections, done] = await Promise.all([
		getOutline(course.id),
		progressByActivity(enrollmentId),
	]);
	const [states, openings] = await Promise.all([
		lessonStates(course.id, sections, done),
		lessonOpenings(course, sections, enrollmentId),
	]);
	const lessons = sections.flatMap((section) => section.lessons);
	const next = nextLesson(lessons, states, openings);
	return {
		progress: totals(states),
		nextHref: next ? `/courses/${course.slug}/${next.id}` : null,
		opensNext: next ? null : waitingText(lessons, openings),
	};
}

/**
 * `/courses/<slug>/continue`: on to the user's next lesson in the course.
 * My learning links here, so it works out the next lesson of only the
 * course followed, not of every course it lists.
 */
export async function continuePage(context: PageContext): Promise<PageResult<never>> {
	const { user } = context.locals;
	const slug = context.params.slug ?? "";
	if (!user) return respond(context.redirect(signInUrl(`/courses/${slug}/continue`)));
	const course = await getPublishedCourse(slug);
	if (!course) return notFound(context);
	const enrollment = await findEnrollment(user.userId, course.id);
	const next = enrollment ? (await standing(course, enrollment.id)).nextHref : null;
	return respond(context.redirect(next ?? `/courses/${course.slug}`));
}

/**
 * The first open lesson with something left to do, else the first lesson.
 * None when everything open is done and a lesson is still to open: it
 * cannot be continued yet (`waitingText` says when).
 */
function nextLesson(
	lessons: Lesson[],
	states: Map<string, LessonState>,
	openings: Map<string, LessonOpening> = new Map(),
): Lesson | undefined {
	const left = (lesson: Lesson) => {
		const state = states.get(lesson.id);
		return !state || state.done < state.total;
	};
	const open = lessons.find((lesson) => !openings.has(lesson.id) && left(lesson));
	if (open) return open;
	if (lessons.some((lesson) => openings.has(lesson.id))) return undefined;
	return lessons[0];
}

/** "Your next lesson, Week two, opens on 12 January": the first lesson not open yet. */
function waitingText(lessons: Lesson[], openings: Map<string, LessonOpening>): string | null {
	const lesson = lessons.find((item) => openings.has(item.id));
	if (!lesson) return null;
	const opens = opensText(openings.get(lesson.id), lessons);
	if (!opens) return null;
	return `Your next lesson, ${lesson.title}, ${opens.replace(/^Opens/, "opens")}.`;
}

// --- Home -------------------------------------------------------------------

export interface HomePage {
	/** The topic the catalogue is narrowed to, if any. */
	tag: string | null;
	/** Every topic, for the filter. Empty when no course has one. */
	filters: { name: string; href: string; current: boolean }[];
	courses: CourseCard[];
	/** A course set above the others: the first with the topic "Featured". Null when narrowed to a topic. */
	featured: CourseCard | null;
	/**
	 * The course the signed-in user worked on last, of those they are
	 * part-way through: shown in the header, with Continue.
	 */
	current: {
		title: string;
		href: string;
		nextHref: string;
		progress: LessonState;
		/** Everything open is done and the next lesson opens later: when. */
		opensNext: string | null;
	} | null;
	/** The other courses the signed-in user is part-way through. */
	continuing: { title: string; href: string }[];
	/** Every course as a step on a path, with where the signed-in user stands on each. */
	path: { title: string; href: string; state: "todo" | "started" | "done" }[];
	/** "3 courses", or for a signed-in user "1 of 3 courses completed". */
	pathCaption: string;
	/** Published learning paths, when the catalogue is not narrowed to a topic. */
	learningPaths: PathRow[];
	/** The catalogue is on (lib/settings.ts); off, the page lists only the user's own courses. */
	catalog: boolean;
	/**
	 * The search over the catalogue: what was asked, and, once asked, what
	 * was found. Null when the catalogue is off.
	 */
	search: {
		query: string;
		/** Kept in a hidden field, so a search keeps the topic chosen. */
		tag: string | null;
		/** "2 courses and 1 path found"; null when nothing was searched for. */
		found: string | null;
		/** The catalogue as it was before the search, the topic kept. */
		clearHref: string;
	} | null;
	/** The AI tutor, for a signed-in user while the academy has it on. */
	tutor: TutorView | null;
}

/** "2 courses and 1 path found", "Nothing found". */
function foundLine(courses: number, paths: number): string {
	const parts = [
		courses > 0 ? `${courses} ${courses === 1 ? "course" : "courses"}` : null,
		paths > 0 ? `${paths} ${paths === 1 ? "path" : "paths"}` : null,
	].filter(Boolean);
	return parts.length === 0 ? "Nothing found" : `${parts.join(" and ")} found`;
}

/** A learning path in a list: its name, and how many courses or how far along. */
export interface PathRow {
	title: string;
	href: string;
	meta: string;
}

/** The topic that sets a course above the others on the home page. */
const FEATURED_TOPIC = "featured";

export async function homePage(context: PageContext): Promise<PageResult<HomePage>> {
	const { user } = context.locals;
	const { features } = context.locals.settings;
	// A question to the tutor, from a signed-in user, where the catalogue is on:
	// the tutor answers from every published course, which an academy with its
	// catalogue off does not show.
	const tutorHere = user !== null && features.catalog;
	const form =
		tutorHere && context.request.method === "POST" ? await context.request.formData() : null;
	let tutorProblem: TutorProblem | null = null;
	if (user && form && isTutorForm(form)) {
		const done = await tutorAction(user.userId, form, context.url);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		tutorProblem = done;
	}
	const wanted = context.url.searchParams.get("tag") || null;
	// A search of the catalogue (with the topic, when one is chosen).
	const query = features.catalog
		? (context.url.searchParams.get("q") ?? "")
				.replace(/\s+/g, " ")
				.trim()
				.slice(0, SEARCH_MAX_LENGTH)
		: "";
	// Paths are found only where the page shows them: with no topic, and paths on.
	const searchFor = (tagged: string | null) =>
		query
			? searchCatalog(query, {
					tag: tagged ?? undefined,
					...(tagged === null && features.paths ? {} : { kind: "course" as const }),
				})
			: Promise.resolve(null);
	// Everything the page shows is read at once. A topic asked for is
	// assumed to exist; in the rare case it does not, the search is made
	// again without it.
	const pathsFor = (on: boolean) =>
		Promise.all([
			on ? listPublishedPaths() : Promise.resolve([]),
			user && on ? listPathEnrollments(user.userId) : Promise.resolve([]),
		]);
	const [tags, published, enrollments, pathsIfNoTopic, hitsWanted, ratings, tutor] =
		await Promise.all([
			features.catalog ? publishedTags() : Promise.resolve([]),
			listPublishedCourses(),
			user ? listEnrollments(user.userId) : Promise.resolve([]),
			pathsFor(wanted === null && features.paths),
			searchFor(wanted),
			courseRatings(),
			user && tutorHere
				? tutorView(user.userId, context.url, tutorProblem).catch(() => null)
				: null,
		]);
	const tag = wanted && tags.includes(wanted) ? wanted : null;
	const courses = tag ? published.filter((course) => course.tags.includes(tag)) : published;
	const hits = wanted && !tag ? await searchFor(null) : hitsWanted;
	const enrolled = new Map(enrollments.map((e) => [e.courseId, e]));
	// Every price at once, and only when some course has one and selling is on.
	const offers = features.selling && courses.some(isPaid) ? await listAllOffers() : [];
	const all = courses.map((course) => ({
		...courseCard(
			course,
			enrolled.get(course.id),
			offers.filter((offer) => offer.courseId === course.id),
		),
		rating: ratings.get(course.id) ?? null,
	}));
	// With the catalogue off, only the courses the user is enrolled in.
	const cards = features.catalog ? all : all.filter((card) => card.enrolled);
	// With a search, the courses it found, best first, each with where it matched.
	const found = hits ? searchedCards(hits, courses, cards) : null;
	const featured =
		tag === null && features.catalog && !found
			? (cards.find((card) => card.tags.some((t) => t.name.toLowerCase() === FEATURED_TOPIC)) ??
				null)
			: null;
	const completed = cards.filter((card) => card.enrolled === "completed").length;
	const count = `${cards.length} ${cards.length === 1 ? "course" : "courses"}`;
	const withPaths = tag === null && features.paths;
	const foundPaths = (list: Path[]) =>
		hits
			? hits
					.filter((hit) => hit.kind === "path")
					.flatMap((hit) => list.filter((path) => path.id === hit.id))
			: list;
	// The course in the header: the one in progress worked on last. One with no
	// progress yet counts from when its enrollment changed.
	const lastTouched = (e: (typeof enrollments)[number]) => String(e.lastActivityAt ?? e.updatedAt);
	const inProgress = enrollments
		.filter((e) => e.status === "active" && courses.some((c) => c.id === e.courseId))
		.sort((a, b) => lastTouched(b).localeCompare(lastTouched(a)))[0];
	const currentCourse = inProgress && courses.find((c) => c.id === inProgress.courseId);
	const [[paths, pathEnrollments], currentStanding] = await Promise.all([
		wanted === null ? pathsIfNoTopic : pathsFor(withPaths),
		inProgress && currentCourse ? standing(currentCourse, inProgress.id) : null,
	]);
	// A path sold as one shows its price, as a course's tile does (read once, kept).
	const pathOffers = features.selling && paths.some(isPaid) ? await listAllOffers() : [];
	const current =
		currentCourse && currentStanding
			? {
					title: currentCourse.title,
					href: `/courses/${currentCourse.slug}`,
					nextHref: currentStanding.nextHref ?? `/courses/${currentCourse.slug}`,
					progress: currentStanding.progress,
					opensNext: currentStanding.opensNext,
				}
			: null;
	return page({
		tag,
		catalog: features.catalog,
		path: cards.map((card) => ({
			title: card.title,
			href: card.href,
			state:
				card.enrolled === "completed" ? "done" : card.enrolled === "active" ? "started" : "todo",
		})),
		pathCaption: user ? `${completed} of ${count} completed` : count,
		featured,
		current,
		// A search shows its results only.
		continuing: found
			? []
			: cards
					.filter((card) => card.enrolled === "active" && card.href !== current?.href)
					.map((card) => ({ title: card.title, href: card.href })),
		filters:
			tags.length === 0
				? []
				: [
						{ name: "All", href: catalogHref(query, null), current: tag === null },
						...tags.map((name) => ({
							name,
							href: catalogHref(query, name),
							current: name === tag,
						})),
					],
		courses: found ?? (features.catalog ? cards.filter((card) => card !== featured) : []),
		search: features.catalog
			? {
					query,
					tag,
					found: found ? foundLine(found.length, foundPaths(paths).length) : null,
					clearHref: catalogHref("", tag),
				}
			: null,
		learningPaths: foundPaths(paths).map((path) => {
			const enrollment = pathEnrollments.find((e) => e.pathId === path.id);
			const count = coursesCount(path, courses);
			const price = isPaid(path)
				? tilePrice(pathOffers.filter((offer) => offer.pathId === path.id))
				: null;
			return {
				title: path.title,
				href: pathHref(path),
				meta: enrollment ? pathProgressLine(enrollment) : price ? `${price} for ${count}` : count,
			};
		}),
		tutor,
	});
}

/**
 * The courses a search found, in its order, as tiles: each with the first
 * lesson where it matched, if it matched in one.
 */
function searchedCards(hits: SearchHit[], courses: Course[], cards: CourseCard[]): CourseCard[] {
	return hits.flatMap((hit) => {
		if (hit.kind !== "course") return [];
		const course = courses.find((c) => c.id === hit.id);
		const card = course && cards.find((c) => c.slug === course.slug);
		if (!card) return [];
		const lesson = hit.lessons[0];
		// A lesson found by its own name needs no words after it.
		const excerpt =
			lesson?.excerpt?.replace(/…/g, "").trim() === lesson?.title ? null : lesson?.excerpt;
		return [{ ...card, match: lesson ? { lesson: lesson.title, excerpt: excerpt ?? null } : null }];
	});
}

// --- Learning paths ---------------------------------------------------------

const pathHref = (path: Pick<Path, "slug">) => `/paths/${path.slug}`;

/** "3 courses": the path's courses a user can see. */
function coursesCount(path: Path, published: Course[]): string {
	const shown = path.courses.filter((entry) => published.some((c) => c.id === entry.courseId));
	return `${shown.length} ${shown.length === 1 ? "course" : "courses"}`;
}

/** "1 of 3 courses completed", or "Completed on 1 December 2026". */
function pathProgressLine(enrollment: PathEnrollment): string {
	if (enrollment.status === "completed" && enrollment.completedAt) {
		return `Completed on ${longDate(enrollment.completedAt)}`;
	}
	const progress = enrollment.progress ?? { completed: 0, total: 0 };
	return `${progress.completed} of ${progress.total} courses completed`;
}

export type PathStepState = "done" | "started" | "todo" | "locked" | "buy";

export interface PathStep {
	title: string;
	href: string;
	description: string | null;
	state: PathStepState;
	required: boolean;
	/** "Completed", "In progress", "Optional"... Empty when there is nothing to say. */
	label: string;
	/**
	 * For a course to buy (`buy`): the prices it can be bought at now, each
	 * bought through the course page's own checkout. Empty when it is not on
	 * sale yet. Null for every other course.
	 */
	prices: PriceView[] | null;
}

export interface PathPage {
	path: { title: string; description: string | null; imageUrl: string | null; href: string };
	steps: PathStep[];
	sequential: boolean;
	signedIn: boolean;
	enrolled: boolean;
	completed: boolean;
	/** Required courses completed and in total, for an enrolled user. */
	progress: LessonState | null;
	/** The course to go on with, for an enrolled user; `buy` when it is to be bought first. */
	next: { href: string; started: boolean; buy: boolean } | null;
	certificateHref: string;
	/** "3 courses": what buying the path gives. */
	courseCount: string;
	/**
	 * Set for a path sold as one, when the visitor does not have it: the
	 * prices it can be bought at, its courses with it. With none, it is not on
	 * sale yet.
	 */
	sale: { prices: PriceView[] } | null;
	/** Back from paying, and the payment has gone through. */
	paid: boolean;
	/** Back from paying and the payment is still being confirmed. */
	confirming: { href: string } | null;
	/** A payment could not be started. */
	refused: boolean;
	/** Where someone with an access code for it goes: a paid path they do not hold, with access codes on. */
	redeemHref: string | null;
}

const STEP_STATE: Record<string, PathStepState> = {
	completed: "done",
	in_progress: "started",
	not_started: "todo",
	locked: "locked",
	to_buy: "buy",
};
const STEP_LABEL: Record<PathStepState, string> = {
	done: "Completed",
	started: "In progress",
	todo: "Not started",
	locked: "Opens when the courses before it are completed",
	buy: "To buy",
};

function pathSteps(
	path: Path,
	published: Course[],
	enrollment: PathEnrollment | null,
	offers: Map<string, Offer[]>,
): PathStep[] {
	return path.courses.flatMap((entry) => {
		const course = published.find((c) => c.id === entry.courseId);
		if (!course) return [];
		const standing = enrollment?.courses?.find((c) => c.courseId === entry.courseId);
		const state = standing ? (STEP_STATE[standing.state] ?? "todo") : "todo";
		// For a locked course, the courses it waits for, by title, in order (those
		// before it in the path, then its own): only the published ones, as a
		// course that is not holds nobody back.
		const waitingFor =
			state === "locked"
				? (standing?.waitingFor ?? []).flatMap((id) => {
						const title = published.find((c) => c.id === id)?.title;
						return title ? [title] : [];
					})
				: [];
		const said = enrollment
			? [
					waitingFor.length > 0
						? `Opens when you complete ${andList(waitingFor)}`
						: STEP_LABEL[state],
				]
			: [];
		if (!entry.required) said.push("Optional");
		return [
			{
				title: course.title,
				href: `/courses/${course.slug}`,
				description: course.description ?? null,
				state,
				required: entry.required,
				label: said.join(". "),
				prices:
					state === "buy"
						? (offers.get(course.id) ?? [])
								.filter((offer) => offer.purchasable && takenHere(offer))
								.map(priceView)
						: null,
			},
		];
	});
}

async function findPathEnrollment(userId: string, pathId: string): Promise<PathEnrollment | null> {
	return (await listPathEnrollments(userId)).find((e) => e.pathId === pathId) ?? null;
}

/**
 * GET shows the path. POST enrols the user (after sign-in) in it and its
 * courses; for a path sold as one, it sends them to pay instead, and they
 * come back here enrolled in it and its courses.
 */
export async function pathPage(context: PageContext): Promise<PageResult<PathPage>> {
	const { user } = context.locals;
	const { features } = context.locals.settings;
	if (!features.paths) return notFound(context);
	const path = await getPublishedPath(context.params.slug ?? "");
	if (!path) return notFound(context);
	const here = pathHref(path);
	const paidFor = isPaid(path);
	// A path enrollment a refund or a subscription's end dropped is not theirs any more.
	const holding = (enrollment: PathEnrollment | null) =>
		enrollment && enrollment.status !== "dropped" ? enrollment : null;
	const offersRead =
		paidFor && features.selling ? listOffers(path.id, "path") : Promise.resolve([]);

	if (context.request.method === "POST") {
		const offers = await offersRead;
		if (!user) return respond(context.redirect(signInUrl(here)));
		if (paidFor && !holding(await findPathEnrollment(user.userId, path.id))) {
			return buy(context, user.userId, here, offers, await context.request.formData());
		}
		await enrolInPath(user.userId, path.id);
		return respond(context.redirect(here, 303));
	}

	// Back from paying: reading the order makes sure of the payment first.
	const orderId = context.url.searchParams.get(ORDER_PARAM);
	const order = user && orderId ? await readOrder(orderId) : null;
	const theirs =
		order && user && order.userId === user.userId && (order as Paying).pathId === path.id;
	if (theirs && order.status === "paid") forgetContent();
	const [published, enrollment, pathOffers] = await Promise.all([
		listPublishedCourses(),
		user ? findPathEnrollment(user.userId, path.id) : Promise.resolve(null),
		offersRead,
	]);
	// The prices of the courses the user has still to buy.
	const toBuy = context.locals.settings.features.selling
		? (enrollment?.courses ?? []).filter((c) => c.state === "to_buy")
		: [];
	const offers = new Map(
		await Promise.all(toBuy.map(async (c) => [c.courseId, await listOffers(c.courseId)] as const)),
	);
	const steps = pathSteps(path, published, enrollment, offers);
	// The first course the user can work on: required ones before optional
	// ones, and one they can start before one they have to buy.
	const open = (step: PathStep) => step.state === "started" || step.state === "todo";
	const next =
		steps.find((step) => open(step) && step.required) ??
		steps.find((step) => step.state === "buy" && step.required) ??
		steps.find(open);
	return page({
		path: {
			title: path.title,
			description: path.description ?? null,
			imageUrl: path.imageUrl,
			href: here,
		},
		steps,
		sequential: path.sequential,
		signedIn: user !== null,
		enrolled: enrollment !== null,
		completed: enrollment?.status === "completed",
		progress: enrollment?.progress
			? { done: enrollment.progress.completed, total: enrollment.progress.total }
			: null,
		next:
			enrollment && next
				? { href: next.href, started: next.state === "started", buy: next.state === "buy" }
				: null,
		certificateHref: `${here}/complete`,
		courseCount: coursesCount(path, published),
		sale: saleFor(paidFor, holding(enrollment) !== null, pathOffers),
		paid: Boolean(theirs && order?.status === "paid" && holding(enrollment)),
		confirming:
			theirs && order?.status === "pending" && !holding(enrollment)
				? { href: `${here}?${ORDER_PARAM}=${order.id}` }
				: context.url.searchParams.get(REFUSED_PARAM) === "pending" && !holding(enrollment)
					? { href: here }
					: null,
		refused: context.url.searchParams.get(REFUSED_PARAM) === "refused" && !holding(enrollment),
		redeemHref: paidFor && !holding(enrollment) && features.accessCodes ? REDEEM_PAGE : null,
	});
}

/** An order as the API gives it, with the path it is for (newer than some versions of the SDK's types). */
type Paying = { pathId?: string | null };

/**
 * Sends a signed-in user to pay for a course or path at the offer the form
 * names (or its first price), and back to `here` afterwards: there, the
 * order is read and the page shows them enrolled.
 */
async function buy<T>(
	context: PageContext,
	userId: string,
	here: string,
	offers: Offer[],
	form: FormData,
): Promise<PageResult<T>> {
	const buyable = offers.filter((item) => item.purchasable && takenHere(item));
	const offer = buyable.find((item) => item.id === form.get("offer")) ?? buyable[0];
	const refused = respond<T>(context.redirect(`${here}?${REFUSED_PARAM}=refused`, 303));
	if (!offer) return refused;
	const checkout = await startCheckout(userId, offer.id, {
		successUrl: `${context.url.origin}${here}?${ORDER_PARAM}={ORDER_ID}`,
		cancelUrl: `${context.url.origin}${here}`,
	});
	if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
	if ("already" in checkout) return respond(context.redirect(here, 303));
	if ("pending" in checkout)
		return respond(context.redirect(`${here}?${REFUSED_PARAM}=pending`, 303));
	if ("waiting" in checkout)
		return respond(context.redirect(`${here}?${WAITING_PARAM}=waiting`, 303));
	// For whoever runs the site: the user is only told it did not work.
	console.error(`A payment for ${here} could not be started: ${checkout.refused}`);
	return refused;
}

export interface PathCompletePage {
	path: { title: string; href: string };
	userName: string;
	/** Required courses completed and in total, until the path is completed. */
	progress: LessonState | null;
	/** Null until the path is completed. */
	certificate: { code: string; issuedOn: string; verifyPath: string; verifyUrl: string } | null;
	/** The points the path earned, while the academy has points on; else null. */
	earned: number | null;
}

export async function pathCompletePage(
	context: PageContext,
): Promise<PageResult<PathCompletePage>> {
	const { user } = context.locals;
	if (!context.locals.settings.features.paths) return notFound(context);
	const path = await getPublishedPath(context.params.slug ?? "");
	if (!path) return notFound(context);
	const here = pathHref(path);
	if (!user) return respond(context.redirect(signInUrl(`${here}/complete`)));

	const enrollment = await findPathEnrollment(user.userId, path.id);
	if (!enrollment) return respond(context.redirect(here));
	// No certificate when they are off (lib/settings.ts).
	const credential =
		enrollment.status === "completed" && context.locals.settings.features.certificates
			? await issuePathCredential(enrollment.id)
			: null;
	const verifyPath = credential ? `/credentials/${credential.code}` : "";
	const { points } = context.locals;
	return page({
		path: { title: path.title, href: here },
		userName: user.name,
		earned: enrollment.status === "completed" && points?.enabled ? points.pointsPerPath : null,
		progress: enrollment.progress
			? { done: enrollment.progress.completed, total: enrollment.progress.total }
			: null,
		certificate: credential
			? {
					code: credential.code,
					issuedOn: longDate(credential.issuedAt),
					verifyPath,
					verifyUrl: new URL(verifyPath, context.url).href,
				}
			: null,
	});
}

// --- A course ---------------------------------------------------------------

/** In the address of a course page a user comes back to after paying: the order. */
const ORDER_PARAM = "order";
/** In the address when a payment could not be started (`refused`) or an earlier one is still on its way (`pending`). */
const REFUSED_PARAM = "buy";
/** In the address when Monopane would not enrol: the courses before this one are not all completed. */
const WAITING_PARAM = "enrol";

/** One course to complete before another, as its page lists it. */
export interface CourseBefore {
	title: string;
	href: string;
	/** Completed by the signed-in user; false for a visitor. */
	done: boolean;
}

/** "A", "A and B", "A, B and C". */
function andList(items: string[]): string {
	return items.length < 2
		? (items[0] ?? "")
		: `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * The courses to complete before this one, in order, each with whether the
 * user completed it. Only published ones: a course that is not holds nobody
 * back, and has no page to link to.
 */
async function coursesBefore(course: Course, userId: string | null): Promise<CourseBefore[]> {
	const ids = prerequisitesOf(course);
	if (ids.length === 0) return [];
	const [published, enrollments] = await Promise.all([
		listPublishedCourses(),
		userId ? listEnrollments(userId) : Promise.resolve([]),
	]);
	return ids.flatMap((id) => {
		const found = published.find((c) => c.id === id);
		if (!found) return [];
		return [
			{
				title: found.title,
				href: `/courses/${found.slug}`,
				done: enrollments.some((e) => e.courseId === id && e.status === "completed"),
			},
		];
	});
}

export interface CoursePage {
	/** Where an admin edits this, when one is signed in. Null for everyone else. */
	editHref: string | null;
	course: CourseCard;
	/**
	 * Set for a course that is paid for, when the visitor does not have it:
	 * the prices it can be bought at. With none, it is not on sale yet (the
	 * academy has not finished setting up payments).
	 */
	sale: { prices: PriceView[] } | null;
	/** Seats for a team, when a price on sale is also sold by the seat (and access codes are on). */
	team: TeamSale | null;
	/** Buying seats could not be started (the buyer may hold the course: said beside the seats). */
	teamRefused: boolean;
	/** Seats for an organization's own LMS, when the course is sold that way. */
	lms: LmsSale | null;
	/** Buying seats for an LMS could not be started. */
	lmsRefused: boolean;
	/** Back from paying, and the payment has gone through. */
	paid: boolean;
	/**
	 * Back from paying and the payment is still being confirmed, or an earlier
	 * payment of theirs is still on its way. `href` looks again.
	 */
	confirming: { href: string } | null;
	/** A payment could not be started. */
	refused: boolean;
	/** The courses to complete first, in order. Empty when there are none. */
	before: CourseBefore[];
	/**
	 * Every course before this one is completed (or there are none): only then
	 * are enrolling and the prices offered, to someone not enrolled yet.
	 */
	ready: boolean;
	/** Monopane would not enrol: a course before this one is not completed. */
	waiting: boolean;
	/** Where someone with an access code for it goes: a paid course they do not hold, with access codes on. */
	redeemHref: string | null;
	outline: Outline[];
	hasLessons: boolean;
	signedIn: boolean;
	enrolled: boolean;
	completed: boolean;
	/** Activities done and in total, for an enrolled user. */
	progress: LessonState | null;
	/** Where "Start" or "Continue" goes. */
	nextHref: string | null;
	/** Everything open is done and the next lesson opens later: when. */
	opensNext: string | null;
	certificateHref: string;
	/** The course's Discussion page, for someone enrolled while it has one. */
	discussionHref: string | null;
}

/**
 * GET shows the course. POST enrols the user (after sign-in) and shows it
 * again; in a course that is paid for, it sends them to pay instead, and
 * they come back here enrolled.
 */
export async function coursePage(context: PageContext): Promise<PageResult<CoursePage>> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course) return notFound(context);
	const here = `/courses/${course.slug}`;
	const paidFor = isPaid(course);
	// With selling off, a course with a price is not on sale here. A free
	// course may still be sold as seats for an organization's own LMS.
	// A free course's page does not fail on a price it may sell for an LMS.
	const offersRead = context.locals.settings.features.selling
		? listOffers(course.id).catch((error) => {
				if (paidFor) throw error;
				return [];
			})
		: Promise.resolve([]);

	if (context.request.method === "POST") {
		const offers = await offersRead;
		if (!user) return respond(context.redirect(signInUrl(here)));
		const form = await context.request.formData();
		// Seats for a team: the buyer is enrolled in nothing, so neither the
		// courses before this one nor having it themselves matter.
		if (form.get("do") === "seats") {
			const seatsRefused = respond<CoursePage>(
				context.redirect(`${here}?${REFUSED_PARAM}=seats#team`, 303),
			);
			const team = context.locals.settings.features.accessCodes ? teamSaleOf(offers) : null;
			const seats = Number(form.get("seats"));
			if (!team || !Number.isInteger(seats) || seats < 1 || seats > team.maxSeats) {
				return seatsRefused;
			}
			const seatsFor = String(form.get("seatsFor") ?? "")
				.trim()
				.slice(0, 120);
			const checkout = await startCheckout(
				user.userId,
				team.offerId,
				{
					successUrl: `${context.url.origin}${SEATS_PAGE}?${ORDER_PARAM}={ORDER_ID}`,
					cancelUrl: `${context.url.origin}${here}`,
				},
				{ seats, ...(seatsFor ? { seatsFor } : {}) },
			);
			if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
			console.error(`Seats of ${course.slug} could not be bought: ${JSON.stringify(checkout)}`);
			return seatsRefused;
		}
		// Seats for the buyer's own LMS: a dispatch, set up from their Seats page.
		if (form.get("do") === "lms") {
			const lmsRefused = respond<CoursePage>(
				context.redirect(`${here}?${REFUSED_PARAM}=lms#lms`, 303),
			);
			const lms = lmsSaleOf(offers);
			const seats = Number(form.get("seats"));
			if (!lms || !Number.isInteger(seats) || seats < 1 || seats > lms.maxSeats) return lmsRefused;
			const seatsFor = String(form.get("seatsFor") ?? "")
				.trim()
				.slice(0, 120);
			const checkout = await startCheckout(
				user.userId,
				lms.offerId,
				{
					successUrl: `${context.url.origin}${SEATS_PAGE}?${ORDER_PARAM}={ORDER_ID}`,
					cancelUrl: `${context.url.origin}${here}`,
				},
				{ seats, ...(seatsFor ? { seatsFor } : {}) },
			);
			if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
			console.error(
				`Seats of ${course.slug} for an LMS could not be bought: ${JSON.stringify(checkout)}`,
			);
			return lmsRefused;
		}
		const waiting = respond<CoursePage>(context.redirect(`${here}?${WAITING_PARAM}=waiting`, 303));
		const enrolled = await findEnrollment(user.userId, course.id);
		// Asked here first, so nobody is sent to pay for a course they cannot take yet.
		if (!enrolled && (await coursesBefore(course, user.userId)).some((item) => !item.done)) {
			return waiting;
		}
		if (paidFor && !enrolled) return buy(context, user.userId, here, offers, form);
		try {
			await enrol(user.userId, course.id);
		} catch (error) {
			// Changed meanwhile: Monopane is the one that decides.
			if (error instanceof PrerequisitesNotMet) return waiting;
			throw error;
		}
		return respond(context.redirect(here, 303));
	}

	// Back from paying. Reading the order is what makes sure of the payment,
	// so it comes before looking for the enrollment it makes.
	// Without an order to read, the enrollment is read with everything else.
	const orderId = context.url.searchParams.get(ORDER_PARAM);
	const findTheirs = () => (user ? findEnrollment(user.userId, course.id) : Promise.resolve(null));
	const [offers, sections, order, enrolledBefore, before, ratings] = await Promise.all([
		offersRead,
		getOutline(course.id),
		user && orderId ? readOrder(orderId) : Promise.resolve(null),
		orderId ? Promise.resolve(null) : findTheirs(),
		coursesBefore(course, user?.userId ?? null),
		courseRatings(),
	]);
	const theirs = order && user && order.userId === user.userId && order.courseId === course.id;
	// Someone who has just paid finds the course everywhere at once, My
	// learning included, whatever the site remembered a moment ago.
	if (theirs && order.status === "paid") forgetContent();

	const lessons = sections.flatMap((section) => section.lessons);
	const enrollment = orderId ? await findTheirs() : enrolledBefore;
	const [states, openings] = enrollment
		? await Promise.all([
				progressByActivity(enrollment.id).then((done) => lessonStates(course.id, sections, done)),
				lessonOpenings(course, sections, enrollment.id),
			])
		: [new Map<string, LessonState>(), new Map<string, LessonOpening>()];
	const next = nextLesson(lessons, states, openings);

	return page({
		course: {
			...courseCard(course, enrollment ? { status: enrollment.status } : undefined),
			rating: ratings.get(course.id) ?? null,
		},
		editHref: context.locals.admin ? `/admin/courses/${course.id}` : null,
		outline: outline(course, sections, states, undefined, { openings }),
		hasLessons: lessons.length > 0,
		signedIn: user !== null,
		enrolled: enrollment !== null,
		completed: enrollment?.status === "completed",
		progress: enrollment ? totals(states) : null,
		nextHref: next ? `${here}/${next.id}` : null,
		opensNext: next ? null : waitingText(lessons, openings),
		certificateHref: `${here}/complete`,
		discussionHref: enrollment && discussionOn(course) ? `${here}/discussion` : null,
		sale: saleFor(paidFor, enrollment !== null, offers),
		team: context.locals.settings.features.accessCodes ? teamSaleOf(offers) : null,
		teamRefused: context.url.searchParams.get(REFUSED_PARAM) === "seats",
		lms: lmsSaleOf(offers),
		lmsRefused: context.url.searchParams.get(REFUSED_PARAM) === "lms",
		paid: Boolean(theirs && order?.status === "paid" && enrollment),
		confirming:
			theirs && order?.status === "pending" && !enrollment
				? { href: `${here}?${ORDER_PARAM}=${order.id}` }
				: context.url.searchParams.get(REFUSED_PARAM) === "pending" && !enrollment
					? { href: here }
					: null,
		refused: context.url.searchParams.get(REFUSED_PARAM) === "refused" && !enrollment,
		before,
		ready: before.every((item) => item.done),
		waiting: context.url.searchParams.get(WAITING_PARAM) === "waiting" && !enrollment,
		redeemHref:
			paidFor && !enrollment && context.locals.settings.features.accessCodes ? REDEEM_PAGE : null,
	});
}

// --- Redeeming an access code ------------------------------------------------

/** Where someone types an access code their company was given. */
export const REDEEM_PAGE = "/redeem";

export interface RedeemPage {
	/** The code typed, or sent in a link (`?code=`). */
	code: string;
	/** Why it did not work, in plain words. */
	error: string | null;
}

/** Monopane's refusals of a code, as the person reads them. */
const REDEEM_REFUSALS: Record<string, string> = {
	CODE_NOT_FOUND: "There is no such access code. Check it and try again.",
	CODE_OFF: "This access code is not in use any more. Ask whoever gave it to you.",
	CODE_EXPIRED: "This access code has expired. Ask whoever gave it to you for a new one.",
	CODE_FULL: "Every place this access code gives has been taken. Ask whoever gave it to you.",
	CODE_USED: "This access code has already been used by someone else. Each one is for one person.",
	CODE_NOT_FOR_YOU:
		"This access code is for people with an email address at another organization. Sign in with your work email address.",
	TOO_MANY_ATTEMPTS: "Too many tries. Wait a minute, then try again.",
};

/**
 * The Redeem page: someone whose company was given an access code types it
 * (or follows a link with it) and is enrolled in its course or path, then
 * taken there. Signed out, they sign in first and come back with the code.
 */
export async function redeemPage(context: PageContext): Promise<PageResult<RedeemPage>> {
	if (!context.locals.settings.features.accessCodes) return notFound(context);
	const { user } = context.locals;
	const linked = (context.url.searchParams.get("code") ?? "").trim().slice(0, 100);
	const back = linked ? `${REDEEM_PAGE}?code=${encodeURIComponent(linked)}` : REDEEM_PAGE;
	if (!user) return respond(context.redirect(signInUrl(back)));
	if (context.request.method !== "POST") return page({ code: linked, error: null });

	const form = await context.request.formData();
	const code = String(form.get("code") ?? "")
		.trim()
		.slice(0, 100);
	if (!code) return page({ code, error: "Type the access code you were given." });
	const redeemed = await redeemAccessCode(user.userId, code);
	if ("refused" in redeemed) {
		return page({
			code,
			error:
				REDEEM_REFUSALS[redeemed.refused] ?? "That did not work just now. Try again in a while.",
		});
	}
	// Enrolled: My learning and the course's page show it at once.
	forgetContent();
	if (redeemed.courseId) {
		const course = (await listPublishedCourses()).find((item) => item.id === redeemed.courseId);
		if (course) return respond(context.redirect(`/courses/${course.slug}`, 303));
	}
	if (redeemed.pathId && context.locals.settings.features.paths) {
		const path = (await listPublishedPaths()).find((item) => item.id === redeemed.pathId);
		if (path) return respond(context.redirect(`/paths/${path.slug}`, 303));
	}
	return respond(context.redirect("/my-learning", 303));
}

// --- Seats bought for a team ---------------------------------------------------

/** Where someone who bought seats for others hands them out. */
export const SEATS_PAGE = "/my-learning/seats";

/** One purchase of seats: a course, who they are for, and each seat. */
export interface SeatsPurchase {
	id: string;
	title: string;
	/** Who the seats are for: "Acme Corp". */
	for: string;
	/** "3 seats: 1 used, 1 sent, 1 not used yet" */
	summary: string;
	seats: SeatView[];
	csvHref: string;
	/** More can be bought, up to this many at once; null when the course is not sold by the seat now. */
	moreUpTo: number | null;
	/** The codes work (not turned off or past their end): seats can be emailed, replaced and used. */
	usable: boolean;
	/** Some seat is neither used nor sent: one can be emailed. */
	canSend: boolean;
}

/** Seats bought for the buyer's own LMS: who the LMS sent, and the set-up link. */
export interface LmsPurchase {
	id: string;
	title: string;
	/** Who the seats are for: "Acme Corp". */
	for: string;
	/** "1 of 3 seats used, until 9 December 2027" */
	summary: string;
	people: LmsPersonView[];
	/** More can be bought (and the end moved on), up to this many at once; null when not sold now. */
	moreUpTo: number | null;
	/** A set-up link just made for it: shown this once. */
	setup: { url: string; until: string } | null;
}

export interface SeatsPage {
	purchases: SeatsPurchase[];
	lms: LmsPurchase[];
	/** Back from paying, and the payment is still being confirmed: where to look again. */
	confirming: string | null;
	done: string | null;
	error: string | null;
}

/** What the page says after a change, by its `done` key. */
const SEATS_DONE: Record<string, string> = {
	sent: "Seat emailed. It shows here as sent until it is used.",
	replaced: "Code replaced. The old one no longer works.",
};

/** Monopane's refusals, and the page's own, as the buyer reads them. */
const SEATS_REFUSALS: Record<string, string> = {
	CODE_USED: "Someone has used that seat already: it stays theirs.",
	CODE_NOT_FOUND: "That code is no longer one of your seats.",
	CODE_OFF: "The academy has turned these seats off. Ask the academy about them.",
	CODE_EXPIRED: "These seats can no longer be used: their end date has passed. Ask the academy.",
	CODE_FULL: "Every seat has been used.",
	NOT_THE_BUYER: "Only the person who bought these seats hands them out.",
	TOO_MANY_CODES: "No more seats can be added to these. Buy them on the course's page instead.",
	EMAIL_LIMIT:
		"Too many emails have been sent for now. Copy the seat's link and send it yourself, or try later.",
	// A site not hosted by Monopane hands out the link itself.
	LINK_NOT_HOSTED:
		"This academy cannot email seats from this address. Copy the seat's link and send it yourself.",
	EMAIL_NOT_CONFIGURED:
		"Emails cannot be sent from this academy right now. Copy the seat's link instead.",
	EMAIL_UNAVAILABLE: "The email could not be sent just now. Try again in a while.",
	NO_SEAT: "Every seat has been sent or used. Replace a sent one to send it again.",
	NO_EMAIL: "Give the email address to send the seat to.",
	VALIDATION_ERROR: "Check what you typed: the email address, or the number of seats.",
	CODE_NOT_FOR_YOU: "These seats are for people with an email address at another organization.",
	TOO_MANY_ATTEMPTS: "Too many tries. Wait a minute, then try again.",
	PAYMENT_PENDING:
		"An earlier payment of yours for these seats is still on its way. They are added when it arrives.",
	SETUP_FAILED: "The set-up link could not be made just now. Try again in a while.",
	DISPATCH_OFF: "The academy has turned these seats off. Ask the academy about them.",
};

/** Where a seat is used: this site's redeem page with its code. */
const seatLink = (origin: string, code: string) =>
	`${origin}${REDEEM_PAGE}?code=${encodeURIComponent(code)}`;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * A bought code's seats, as its buyer sees them.
 * shortcut: every seat and its user are read and drawn on each view; page them if purchases of hundreds of seats become usual.
 */
async function purchaseOf(
	code: BoughtCode,
	origin: string,
	courses: Course[],
	paths: Path[],
	selling: boolean,
): Promise<SeatsPurchase> {
	const [{ seats, users }, offers] = await Promise.all([
		seatsOf(code.id),
		selling && code.courseId ? listOffers(code.courseId) : Promise.resolve([]),
	]);
	const views = seatViews(seats, users, (text) => seatLink(origin, text), longDate);
	const count = (state: SeatView["state"]) => views.filter((view) => view.state === state).length;
	const course = courses.find((item) => item.id === code.courseId);
	const path = paths.find((item) => item.id === code.pathId);
	const usable = code.state === "active" || code.state === "full";
	return {
		id: code.id,
		title: course?.title ?? path?.title ?? "A course no longer offered",
		for: code.name,
		summary: `${plural(views.length, "seat", "seats")}: ${count("used")} used, ${count("sent")} sent, ${count("unused")} not used yet`,
		seats: views,
		csvHref: `${SEATS_PAGE}.csv?code=${encodeURIComponent(code.id)}`,
		moreUpTo: usable ? (teamSaleOf(offers)?.maxSeats ?? null) : null,
		usable,
		canSend: usable && count("unused") > 0,
	};
}

/**
 * Seats bought for an LMS, as their buyer sees them.
 * shortcut: every person the LMS sent is read and drawn on each view; page them if purchases of hundreds of seats become usual.
 */
async function lmsPurchaseOf(
	dispatch: BoughtDispatch,
	courses: Course[],
	selling: boolean,
	setup: { url: string; expiresAt: string } | null,
): Promise<LmsPurchase> {
	const [people, offers] = await Promise.all([
		lmsPeopleOf(dispatch.id),
		selling ? listOffers(dispatch.courseId) : Promise.resolve([]),
	]);
	const seats =
		dispatch.maxUsers === null ? "" : ` of ${plural(dispatch.maxUsers, "seat", "seats")}`;
	const when =
		dispatch.state === "off"
			? ": turned off by the academy"
			: dispatch.expiresAt
				? `, ${dispatch.state === "expired" ? "ended" : "until"} ${longDate(dispatch.expiresAt)}`
				: "";
	return {
		id: dispatch.id,
		title:
			courses.find((item) => item.id === dispatch.courseId)?.title ?? "A course no longer offered",
		for: dispatch.name,
		summary: `${dispatch.userCount}${seats} used${when}`,
		people: lmsPeopleViews(people),
		moreUpTo: dispatch.state === "off" ? null : (lmsSaleOf(offers)?.maxSeats ?? null),
		setup: setup ? { url: setup.url, until: longDate(setup.expiresAt) } : null,
	};
}

/**
 * The Seats page: each purchase of seats the signed-in user made, every seat
 * with where it went, and for a used one how far its user is. POST emails a
 * seat (`do=send`), replaces one's code (`do=replace`), uses one for the
 * buyer (`do=use`) or buys more (`do=more`, while the academy sells). Seats
 * bought for the buyer's own LMS show who it sent; POST makes a set-up link
 * for whoever runs it (`do=setup`, shown in that answer only) or buys more
 * (`do=more-lms`).
 */
export async function seatsPage(context: PageContext): Promise<PageResult<SeatsPage>> {
	const { features } = context.locals.settings;
	const { user } = context.locals;
	if (!user) {
		if (!features.accessCodes && !features.selling) return notFound(context);
		return respond(context.redirect(signInUrl(SEATS_PAGE)));
	}
	const [codes, dispatches] = await Promise.all([
		features.accessCodes ? listBoughtCodes(user.userId) : Promise.resolve([]),
		// A failed read of them does not take the team seats down with it.
		listBoughtDispatches(user.userId).catch(() => []),
	]);
	// Seats bought for an LMS run on, whatever the academy sells now.
	if (!features.accessCodes && !features.selling && dispatches.length === 0)
		return notFound(context);
	const say = (key: string, value: string) =>
		respond<SeatsPage>(context.redirect(`${SEATS_PAGE}?${key}=${encodeURIComponent(value)}`, 303));
	/** A set-up link just made: shown in this answer only. */
	let setup: { dispatchId: string; url: string; expiresAt: string } | null = null;

	if (context.request.method === "POST") {
		if (context.request.headers.get("Origin") !== context.url.origin) {
			return respond(new Response("This form was not sent from this site.", { status: 403 }));
		}
		const form = await context.request.formData();
		const dispatch = dispatches.find((item) => item.id === form.get("dispatch"));
		if (dispatch && form.get("do") === "setup") {
			const link = await lmsSetupLink(user.userId, dispatch.id);
			if (!link) return say("error", "SETUP_FAILED");
			setup = { dispatchId: dispatch.id, ...link };
		} else if (dispatch && form.get("do") === "more-lms" && features.selling) {
			const lms = lmsSaleOf(await listOffers(dispatch.courseId));
			const seats = Number(form.get("seats"));
			if (!lms || !Number.isInteger(seats) || seats < 1 || seats > lms.maxSeats) {
				return say("error", "UNKNOWN");
			}
			const checkout = await startCheckout(
				user.userId,
				lms.offerId,
				{
					successUrl: `${context.url.origin}${SEATS_PAGE}?${ORDER_PARAM}={ORDER_ID}`,
					cancelUrl: `${context.url.origin}${SEATS_PAGE}`,
				},
				{ seats, dispatchId: dispatch.id },
			);
			if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
			console.error(`More seats for an LMS could not be bought: ${JSON.stringify(checkout)}`);
			const reason =
				"pending" in checkout
					? "PAYMENT_PENDING"
					: "refused" in checkout
						? /^\S+ ([A-Z_]+):/.exec(checkout.refused)?.[1]
						: null;
			return say("error", reason ?? "UNKNOWN");
		}
		if (!setup) {
			const code = codes.find((item) => item.id === form.get("accessCode"));
			if (!code) return say("error", "UNKNOWN");
			const action = form.get("do");
			const seat = String(form.get("code") ?? "");
			if (action === "use") {
				const used = await redeemAccessCode(user.userId, seat);
				if ("refused" in used) return say("error", used.refused);
				forgetContent();
				const course = (await listPublishedCourses()).find((item) => item.id === used.courseId);
				return respond(context.redirect(course ? `/courses/${course.slug}` : "/my-learning", 303));
			}
			if (action === "replace") {
				const refused = await handOutSeat(user.userId, code.id, seat, { replace: true });
				return refused ? say("error", refused) : say("done", "replaced");
			}
			if (action === "send") {
				const email = String(form.get("email") ?? "").trim();
				if (!email) return say("error", "NO_EMAIL");
				const { seats } = await seatsOf(code.id);
				const next = seats.find((item) => !item.used && !item.sentTo);
				if (!next) return say("error", "NO_SEAT");
				const link = seatLink(context.url.origin, next.code);
				const refused = await handOutSeat(user.userId, code.id, next.code, {
					send: { email, link },
				});
				return refused ? say("error", refused) : say("done", "sent");
			}
			const inUse = code.state === "active" || code.state === "full";
			if (action === "more" && features.selling && inUse && code.courseId) {
				const team = teamSaleOf(await listOffers(code.courseId));
				const seats = Number(form.get("seats"));
				if (!team || !Number.isInteger(seats) || seats < 1 || seats > team.maxSeats) {
					return say("error", "UNKNOWN");
				}
				const checkout = await startCheckout(
					user.userId,
					team.offerId,
					{
						successUrl: `${context.url.origin}${SEATS_PAGE}?${ORDER_PARAM}={ORDER_ID}`,
						cancelUrl: `${context.url.origin}${SEATS_PAGE}`,
					},
					{ seats, accessCodeId: code.id },
				);
				if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
				console.error(`More seats could not be bought: ${JSON.stringify(checkout)}`);
				// Monopane's reason by its code ("409 TOO_MANY_CODES: ..."), for the page's words.
				const reason =
					"pending" in checkout
						? "PAYMENT_PENDING"
						: "refused" in checkout
							? /^\S+ ([A-Z_]+):/.exec(checkout.refused)?.[1]
							: null;
				return say("error", reason ?? "UNKNOWN");
			}
			return say("error", "UNKNOWN");
		}
	}

	// Back from paying: reading the order is what makes sure of the payment.
	const orderId = context.url.searchParams.get(ORDER_PARAM);
	const order = orderId ? await readOrder(orderId) : null;
	const justPaid = order && order.userId === user.userId && order.status === "paid";
	const [bought, boughtForLms] = justPaid
		? await Promise.all([
				features.accessCodes ? listBoughtCodes(user.userId) : Promise.resolve([]),
				listBoughtDispatches(user.userId),
			])
		: [codes, dispatches];
	const [courses, paths] = await Promise.all([
		listPublishedCourses(),
		features.paths ? listPublishedPaths() : Promise.resolve([]),
	]);
	const asked = context.url.searchParams;
	const errorKey = asked.get("error");
	return page({
		purchases: await Promise.all(
			bought.map((code) => purchaseOf(code, context.url.origin, courses, paths, features.selling)),
		),
		lms: await Promise.all(
			boughtForLms.map((dispatch) =>
				lmsPurchaseOf(
					dispatch,
					courses,
					features.selling,
					setup?.dispatchId === dispatch.id ? setup : null,
				),
			),
		),
		confirming:
			order && order.userId === user.userId && order.status === "pending"
				? `${SEATS_PAGE}?${ORDER_PARAM}=${order.id}`
				: null,
		done: SEATS_DONE[asked.get("done") ?? ""] ?? null,
		// A set-up link made on a page that said a try before failed: the new one stands alone.
		error:
			errorKey && !setup
				? (SEATS_REFUSALS[errorKey] ?? "That did not work just now. Try again in a while.")
				: null,
	});
}

/** A purchase's seats as a CSV file, for its buyer only. */
export async function seatsCsvFile(context: PageContext): Promise<Response> {
	const { user } = context.locals;
	if (!context.locals.settings.features.accessCodes || !user) {
		return new Response("Not found", { status: 404 });
	}
	const id = context.url.searchParams.get("code");
	const code = (await listBoughtCodes(user.userId)).find((item) => item.id === id);
	if (!code) return new Response("Not found", { status: 404 });
	const { seats, users } = await seatsOf(code.id);
	const views = seatViews(seats, users, (text) => seatLink(context.url.origin, text), longDate);
	return new Response(seatsCsv(views), {
		headers: {
			"Content-Type": "text/csv; charset=utf-8",
			"Content-Disposition": 'attachment; filename="seats.csv"',
			"Cache-Control": "no-store",
		},
	});
}

/**
 * A live session's calendar file, for the person who holds a place in it,
 * read from Monopane and handed on: the page never links to Monopane itself.
 */
export async function sessionCalendarFile(context: PageContext): Promise<Response> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	const enrollment = user && course ? await findEnrollment(user.userId, course.id) : null;
	const ics = enrollment
		? await sessionCalendar(enrollment.id, context.params.sessionId ?? "")
		: null;
	if (!ics) return new Response("Not found", { status: 404 });
	return new Response(ics, {
		headers: {
			"Content-Type": "text/calendar; charset=utf-8",
			"Content-Disposition": 'attachment; filename="session.ics"',
			"Cache-Control": "no-store",
		},
	});
}

// --- A lesson ---------------------------------------------------------------

interface ActivityBase {
	id: string;
	title: string;
	done: boolean;
}

export interface ReadingView extends ActivityBase {
	type: "reading";
	/** Safe HTML made from the reading's text. */
	html: string;
	minutes: number | null;
}

export interface LinkView extends ActivityBase {
	type: "external_link";
	/** Null when the stored address is not an http(s) link. */
	url: string | null;
	description: string | null;
	newTab: boolean;
	/** A link presented as a template: a card with a picture and a button. Null for the bare address. */
	card: LinkCard | null;
}

export interface EmbedView extends ActivityBase {
	type: "embed";
	description: string | null;
	/** The page's frame; null when its address cannot be shown. */
	frame: EmbedFrame | null;
}

export interface VideoView extends ActivityBase {
	type: "video";
	/** How to show it, or null when the address cannot be played. */
	player: VideoPlayer | null;
	duration: string | null;
	description: string | null;
	/** What is said in it, as HTML, or null when there is no transcript. */
	transcriptHtml: string | null;
	/** Caption files, played as <track>s with a direct file. */
	captions: Caption[];
	/** Named points in it, earliest first. */
	chapters: Chapter[];
}

export interface QuestionView extends Question {
	/** The name of this question's form field. */
	field: string;
	/** What the user answered in the attempt just submitted. */
	given: string[];
	/** Whether that answer was right; null when no attempt was just submitted. */
	correct: boolean | null;
	/** Why the answer is what it is, as safe HTML: shown once the user has submitted. */
	explanation: string | null;
}

export interface QuizView extends ActivityBase {
	type: "quiz";
	questions: QuestionView[];
	/** "Passed", "Not passed yet" or "Not attempted". */
	status: "passed" | "failed" | "unattempted";
	/** Set when this request submitted this quiz. */
	result: { passed: boolean; score: string; needed: string; hint: string | null } | null;
	bestScore: string | null;
	/** Whether to draw the form: always, except for a quiz passed earlier. */
	showForm: boolean;
	canSubmit: boolean;
	submitLabel: string;
	/** The attempt the form answers, when Monopane started one. */
	attemptId: string | null;
	/** "Attempt 2 of 3", for a quiz that limits attempts. */
	attempts: string | null;
	/** Why the quiz cannot be taken now: a wait after a failed attempt, or none left. */
	blocked: { reason: "cooldown" | "exhausted"; text: string } | null;
	/** For a quiz that draws its questions: the ones just answered are shown, and the next attempt draws new ones. */
	retry: boolean;
	/** The answers sent were for an attempt already answered. Plain text. */
	notice: string | null;
}

export interface ScormView extends ActivityBase {
	type: "scorm";
	description: string | null;
	/** The player's address on the project's content address; null when it cannot play. */
	player: string | null;
	/** Why it cannot play, in words for the user. */
	problem: string | null;
}

export interface LabStepView {
	id: string;
	title: string;
	/** Safe HTML made from the step's instructions. */
	html: string;
	status: StepStatus;
	/** The status in words: "Passed", "Not passed yet" ... */
	label: string;
	/** What the check said, or why it could not run. Plain text. */
	message: string | null;
	/** In a lab done in order: the step before has not passed yet. */
	locked: boolean;
	/** Why pressing "Check my work" on it just now checked nothing. */
	problem: string | null;
}

export interface LabView extends ActivityBase {
	type: "lab";
	description: string | null;
	/** A lab checked step by step; empty for an embedded one. */
	steps: LabStepView[];
	/** "2 of 3 steps passed", or null for an embedded lab. */
	summary: string | null;
	/** An embedded lab's frame. */
	embed: LabEmbed | null;
	/** Why the lab cannot be shown, in words for the user. */
	problem: string | null;
}

export interface PracticeView extends ActivityBase {
	type: "practice";
	description: string | null;
	/** Where the task is done, with where to report added; null when the address is not an https one. */
	startHref: string | null;
	/** The latest attempt's result, or null before the first. */
	result: ResultView | null;
	/** "Attempt 2", or null before the first. */
	summary: string | null;
	/** Why the task or its result cannot be shown, in words for the user. */
	problem: string | null;
}

export interface AcknowledgementView extends ActivityBase {
	type: "acknowledgement";
	/** What to read before confirming, as safe HTML; null when there is none. */
	html: string | null;
	/** The statement, as plain text: sent back exactly as shown. */
	statement: string;
	/** The button's words. */
	confirmLabel: string;
	/** "Confirmed on 4 December 2026", once confirmed. */
	confirmed: string | null;
	/** The statement changed between showing it and confirming it. Plain text. */
	notice: string | null;
}

/**
 * A course the academy licenses from a content provider (Go1): it plays in
 * the provider's player, in a new window, and its completion comes back from
 * the provider when the lesson is shown again.
 */
export interface ProviderView extends ActivityBase {
	type: "provider";
	/** The provider's name, for the words on the page. */
	provider: string;
	/** Whether it can be started: false in a preview, or when the provider withdrew it. */
	startable: boolean;
	/** Why it did not open, in words for the user. */
	problem: string | null;
}

export type ActivityView =
	| ProviderView
	| ReadingView
	| LinkView
	| EmbedView
	| VideoView
	| QuizView
	| ScormView
	| LabView
	| PracticeView
	| AcknowledgementView
	| LiveSessionView;

/** Why a provider's course did not open, as the lesson page says it. */
interface ProviderProblem {
	kind: "withdrawn" | "not-connected" | "refused" | "unavailable";
	text: string;
}

const PROVIDER_PROBLEMS: Record<ProviderProblem["kind"], string> = {
	withdrawn:
		"This course is no longer offered by its provider, so it cannot be started. What you did in it is kept.",
	"not-connected":
		"This course cannot be started at the moment. The academy's team has been told how to fix it.",
	refused: "The provider would not open this course.",
	unavailable: "The provider could not be reached. Try again in a moment.",
};

function providerProblem(kind: string | null): ProviderProblem | null {
	if (!kind || !(kind in PROVIDER_PROBLEMS)) return null;
	const known = kind as ProviderProblem["kind"];
	return { kind: known, text: PROVIDER_PROBLEMS[known] };
}

/** The kinds of activity a user marks done themselves, with "Mark as done". */
const SELF_REPORTED = new Set(["reading", "external_link", "video", "embed"]);

/** A practice task's start link and latest result (undefined: it could not be read). */
interface PracticeState {
	startHref: string | null;
	result: AssessmentResult | null | undefined;
}

/** Pressing "Check my work" checked nothing: on which step, and why. */
interface CheckRefused {
	activityId: string;
	stepId: string;
	text: string;
}

export interface LessonPage {
	/** Where an admin edits this, when one is signed in. Null for everyone else. */
	editHref: string | null;
	course: { title: string; href: string };
	lesson: {
		title: string;
		description: string | null;
		/** What the lesson teaches. */
		objectives: string[];
		/** "12 min", or null when the lesson does not say. */
		duration: string | null;
	};
	/** Where this page's forms post to. */
	action: string;
	outline: Outline[];
	/**
	 * The lesson is not open yet for the user: when it opens, and the next
	 * thing they can do. Its activities are not shown.
	 */
	locked: { opens: string; next: { title: string; href: string } | null } | null;
	activities: ActivityView[];
	/** True once every activity in the course is done. */
	courseCompleted: boolean;
	certificateHref: string;
	previous: { title: string; href: string } | null;
	following: { title: string; href: string } | null;
	/** The lesson's part of the course's discussion; null while the course has none. */
	discussion: DiscussionView | null;
	/** The course's Discussion page, every lesson's threads. */
	discussionHref: string | null;
	/** The AI tutor, knowing this lesson; null while the academy has it off. */
	tutor: TutorView | null;
}

/**
 * One activity as a lesson shows it, for this user's standing in it. In a
 * `preview` (the admin area's, #463) nobody is enrolled: a quiz shows every
 * question it may draw, and what plays or starts only for someone enrolled
 * (a SCORM package, a practice task) says so.
 */
export function activityView(
	activity: Activity,
	record: Progress | undefined,
	graded: { activityId: string; submission: GradedSubmission } | null,
	given: Map<string, string[]>,
	quizzes: Map<string, { attempt: QuizAttempt } | QuizRefusal>,
	stale: string | null,
	launches: Map<string, Launch>,
	labs: Map<string, { steps: LabStepStanding[]; completed: boolean } | null>,
	refused: CheckRefused | null,
	practices: Map<string, PracticeState>,
	acknowledgements: { confirmed: Map<string, string | null>; changed: string | null } = {
		confirmed: new Map(),
		changed: null,
	},
	preview = false,
	providerProblems: Map<string, ProviderProblem> = new Map(),
	/** Each live session activity's sessions and the person's registrations; where the lesson is; a refusal. */
	live: {
		states: Map<string, LiveSessionState | null>;
		here: string;
		refused: { activityId: string; text: string } | null;
	} = { states: new Map(), here: "", refused: null },
): ActivityView | null {
	const config = activity.config ?? {};
	const base = { id: activity.id, title: activity.title, done: isDone(record) };
	const text = (value: unknown) => (typeof value === "string" ? value : null);

	if (activity.type === "reading") {
		return {
			...base,
			type: "reading",
			html: renderText(text(config.content) ?? ""),
			minutes: typeof config.estimatedMinutes === "number" ? config.estimatedMinutes : null,
		};
	}
	if (activity.type === "external_link") {
		const url = text(config.url);
		return {
			...base,
			type: "external_link",
			url: url && /^https?:\/\//.test(url) ? url : null,
			description: text(config.description),
			newTab: config.openInNewTab !== false,
			card: linkCard(config),
		};
	}
	// `embed` is newer than some versions of the SDK's types.
	if ((activity.type as string) === "embed") {
		return {
			...base,
			type: "embed",
			description: text(config.description),
			frame: embedFrame(config),
		};
	}
	if (activity.type === "video") {
		const transcript = transcriptOf(config);
		return {
			...base,
			type: "video",
			player: videoPlayer(text(config.url) ?? ""),
			duration:
				typeof config.durationSeconds === "number" ? formatSeconds(config.durationSeconds) : null,
			description: text(config.description),
			transcriptHtml: transcript ? renderText(transcript) : null,
			captions: captionsOf(config),
			chapters: chaptersOf(config),
		};
	}
	if (activity.type === "quiz") {
		const submission = graded?.activityId === activity.id ? graded.submission : null;
		const results = new Map(submission?.results.map((r) => [r.questionId, r]) ?? []);
		const failedBefore = !base.done && (record?.attempts ?? 0) > 0;
		const pooled = drawsQuestions(config) && !preview;
		const state = quizzes.get(activity.id);
		const attempt = state && "attempt" in state ? state.attempt : null;
		// Monopane could not be asked for an attempt (or this one is older than
		// attempts): a quiz that does not draw its questions is answered without.
		const withoutAttempt =
			!pooled && (!state || ("problem" in state && state.problem === "unavailable"));
		// The questions shown: those just answered, else the attempt's, else the quiz's.
		const all = readQuestions(config);
		const shown = submission
			? all.filter((question) => results.has(question.id))
			: attempt
				? readQuestions({ questions: attempt.questions })
				: pooled
					? []
					: all;
		const open = !base.done && (attempt !== null || withoutAttempt);
		const canSubmit = open && !(pooled && submission);
		const blocked =
			base.done || !state || !("problem" in state)
				? null
				: state.problem === "cooldown"
					? { reason: "cooldown" as const, text: waitText(state.retryAt) }
					: state.problem === "exhausted"
						? { reason: "exhausted" as const, text: exhaustedText(state.maxAttempts) }
						: null;
		return {
			...base,
			type: "quiz",
			questions: shown.map((question) => {
				const result = results.get(question.id);
				return {
					...question,
					field: fieldName(question.id),
					given: submission ? (given.get(question.id) ?? []) : [],
					correct: submission ? (result?.correct ?? false) : null,
					explanation: result?.explanation ? renderText(result.explanation) : null,
				};
			}),
			status: base.done ? "passed" : failedBefore ? "failed" : "unattempted",
			result: submission
				? {
						passed: submission.passed,
						score: percent(submission.score),
						needed: percent(passingThreshold(config)),
						hint: !open
							? null
							: pooled
								? "Try again with new questions."
								: "Change your answers and try again.",
					}
				: null,
			bestScore: record?.bestScore != null ? percent(record.bestScore) : null,
			// Shown with a result, or to be answered; not while the user must wait.
			showForm: shown.length > 0 && (submission !== null || (!base.done && blocked === null)),
			canSubmit,
			submitLabel: failedBefore || submission ? "Submit answers again" : "Submit answers",
			attemptId: canSubmit && attempt ? attempt.id : null,
			attempts: canSubmit && attempt ? attemptsText(attempt) : null,
			blocked,
			retry: open && pooled && submission !== null,
			notice:
				stale === activity.id
					? "Those answers were for an attempt already sent. Here is the quiz as it is now."
					: preview && drawsQuestions(config)
						? "Each attempt draws its questions from these. The preview shows them all."
						: null,
		};
	}
	// `provider` is newer than some versions of the SDK's types.
	if ((activity.type as string) === "provider") {
		const name = config.provider === "go1" ? "Go1" : "the provider";
		const refusal = providerProblems.get(activity.id) ?? null;
		return {
			...base,
			type: "provider",
			provider: name,
			startable: !preview && refusal?.kind !== "withdrawn",
			problem: preview
				? `This course plays in ${name}'s player, only for someone enrolled in the course.`
				: (refusal?.text ?? null),
		};
	}
	// `scorm` is newer than some versions of the SDK's types.
	if ((activity.type as string) === "scorm") {
		const launch = launches.get(activity.id);
		return {
			...base,
			type: "scorm",
			description: text(config.description),
			player: launch && "url" in launch ? launch.url : null,
			problem:
				launch && "url" in launch
					? null
					: preview
						? "A SCORM package plays only for someone enrolled in the course."
						: launch?.problem === "no-package"
							? "This activity has no content yet."
							: "This activity cannot be played right now. Try again in a moment.",
		};
	}
	// `lab` is newer than some versions of the SDK's types.
	if ((activity.type as string) === "lab") {
		const description = text(config.description);
		if (isEmbeddedLab(config)) {
			const embed = labEmbed(config);
			return {
				...base,
				type: "lab",
				description,
				steps: [],
				summary: null,
				embed,
				problem: embed ? null : "This lab cannot be shown right now.",
			};
		}
		const standing = labs.get(activity.id);
		const byStep = new Map(standing?.steps.map((step) => [step.stepId, step]) ?? []);
		const steps = labSteps(config).map((step): LabStepView => {
			const found = byStep.get(step.id);
			const status = found?.status ?? "not_checked";
			return {
				id: step.id,
				title: step.title,
				html: renderText(step.instructions),
				status,
				label: STEP_LABELS[status],
				message: stepMessage(found),
				locked: found?.locked ?? false,
				problem:
					refused?.activityId === activity.id && refused.stepId === step.id ? refused.text : null,
			};
		});
		const passed = steps.filter((step) => step.status === "passed").length;
		return {
			...base,
			// Done when Monopane says so: its progress, or every step passed just now.
			done: base.done || standing?.completed === true,
			type: "lab",
			description,
			steps,
			summary: `${passed} of ${steps.length} ${steps.length === 1 ? "step" : "steps"} passed`,
			embed: null,
			problem: standing || preview ? null : "Your progress in this lab cannot be read right now.",
		};
	}
	// `practice` is newer than some versions of the SDK's types.
	if ((activity.type as string) === "practice") {
		const state = practices.get(activity.id);
		const result = state?.result ? resultView(state.result) : null;
		return {
			...base,
			// Done when Monopane says so: its progress, or a passed result.
			done: base.done || result?.passed === true,
			type: "practice",
			description: text(config.description),
			startHref: state?.startHref ?? null,
			result,
			summary: result ? `Attempt ${result.attempt}` : null,
			problem: preview
				? "A practice task starts only for someone enrolled in the course."
				: !state?.startHref
					? "This task cannot be started right now."
					: state.result === undefined
						? "Your results for this task cannot be read right now."
						: null,
		};
	}
	// `acknowledgement` is newer than the SDK's types (required training).
	if ((activity.type as string) === "acknowledgement") {
		const description = text(config.description);
		const confirmedAt = acknowledgements.confirmed.get(activity.id) ?? null;
		return {
			...base,
			type: "acknowledgement",
			html: description ? renderText(description) : null,
			statement: text(config.statement) ?? "",
			confirmLabel: text(config.confirmLabel) ?? "I confirm",
			confirmed: base.done
				? confirmedAt
					? `Confirmed on ${longDate(confirmedAt)}`
					: "Confirmed"
				: null,
			notice:
				acknowledgements.changed === activity.id
					? "The statement changed while you were reading it. Read it again, then confirm."
					: null,
		};
	}
	// `live_session` is newer than the SDK's types. Done once the academy marks the person attended.
	if ((activity.type as string) === "live_session") {
		return liveSessionView(
			base,
			config,
			live.states.get(activity.id),
			live.here,
			live.refused?.activityId === activity.id ? live.refused.text : null,
		);
	}
	// A kind of activity this site does not know yet is left out.
	return null;
}

/**
 * GET shows a lesson to an enrolled user. POST marks a reading, link or
 * video as done, submits a quiz, or checks a step of a lab; a quiz's result
 * is shown in the reply, and so is a check that could not be run.
 */
export async function lessonPage(context: PageContext): Promise<PageResult<LessonPage>> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course) return notFound(context);
	const coursePath = `/courses/${course.slug}`;

	// The outline and the user's enrollment are read at once.
	const [sections, enrolled] = await Promise.all([
		getOutline(course.id),
		user ? findEnrollment(user.userId, course.id) : Promise.resolve(null),
	]);
	const lessons = sections.flatMap((section) => section.lessons);
	const index = lessons.findIndex((item) => item.id === context.params.lessonId);
	const lesson = lessons[index];
	if (!lesson) return notFound(context);
	const here = `${coursePath}/${lesson.id}`;

	// Lessons are for enrolled users.
	if (!user) return respond(context.redirect(signInUrl(here)));
	let enrollment = enrolled;
	if (!enrollment) return respond(context.redirect(coursePath));

	// A lesson not open yet for the user shows when it opens, and no
	// activities. A form sent to it does nothing; Monopane refuses the work too.
	const openings = await lessonOpenings(course, sections, enrollment.id);
	const opens = opensText(openings.get(lesson.id), lessons);
	if (opens) {
		if (context.request.method === "POST") return respond(context.redirect(here, 303));
		const progress = await progressByActivity(enrollment.id);
		const states = await lessonStates(course.id, sections, progress);
		// The way on: the first open lesson with something left to do.
		const next = nextLesson(lessons, states, openings);
		const link = (item: Lesson | undefined) =>
			item ? { title: item.title, href: `${coursePath}/${item.id}` } : null;
		return page({
			course: { title: course.title, href: coursePath },
			lesson: {
				title: lesson.title,
				description: lesson.description ?? null,
				objectives: objectivesOf(lesson),
				duration: lessonDuration(lesson),
			},
			editHref: context.locals.admin ? `/admin/courses/${course.id}/lessons/${lesson.id}` : null,
			action: here,
			outline: outline(course, sections, states, lesson.id, { openings }),
			locked: { opens, next: next && next.id !== lesson.id ? link(next) : null },
			activities: [],
			// Its thread shows beside it once it opens; the course's Discussion page has them all.
			discussion: null,
			discussionHref: null,
			tutor: null,
			courseCompleted: enrollment.status === "completed",
			certificateHref: `${coursePath}/complete`,
			previous: link(lessons[index - 1]),
			following: link(lessons[index + 1]),
		});
	}

	const activities = await listLessonActivities(course.id, lesson.id);
	let graded: { activityId: string; submission: GradedSubmission } | null = null;
	let stale: string | null = null;
	let refused: CheckRefused | null = null;
	let changedStatement: string | null = null;
	const given = new Map<string, string[]>();
	let discussionProblem: { error: string; typed: DiscussionView["typed"] } | null = null;
	let tutorProblem: TutorProblem | null = null;
	let liveRefused: { activityId: string; text: string } | null = null;

	const form = context.request.method === "POST" ? await context.request.formData() : null;
	if (form && isDiscussionForm(form)) {
		if (!discussionOn(course)) return notFound(context);
		const done = await discussionAction(enrollment.id, form, context.url, lesson.id);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		discussionProblem = done;
	} else if (form && isLiveSessionForm(form)) {
		// Registering, the waiting list, changing session or cancelling a place.
		const activityId = String(form.get("activityId") ?? "");
		const activity = activities.find((item) => item.id === activityId);
		if ((activity?.type as string) !== "live_session") return notFound(context);
		const refused = await liveSessionAction(enrollment.id, form);
		if (!refused) return respond(context.redirect(`${here}#${activityId}`, 303));
		liveRefused = { activityId, text: refused };
	} else if (form && isTutorForm(form)) {
		const place = { courseId: course.id, lessonId: lesson.id };
		const done = await tutorAction(user.userId, form, context.url, place);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		tutorProblem = done;
	} else if (form) {
		const activity = activities.find((item) => item.id === form.get("activityId"));
		if (!activity) return notFound(context);

		if (activity.type === "quiz") {
			const answers = answersFromForm(readQuestions(activity.config ?? {}), form);
			for (const answer of answers) {
				given.set(answer.questionId, "answers" in answer ? answer.answers : [answer.answer]);
			}
			const attemptId = form.get("attemptId");
			const sent = await submitQuiz(
				enrollment.id,
				activity.id,
				answers,
				typeof attemptId === "string" && attemptId ? attemptId : null,
			);
			if ("submission" in sent) {
				graded = { activityId: activity.id, submission: sent.submission };
				enrollment = await readEnrollment(enrollment.id);
			} else if (sent.problem === "stale") {
				stale = activity.id;
			}
			// A wait or no attempt left shows on the quiz as it is drawn below.
		} else if ((activity.type as string) === "lab") {
			// "Check my work": Monopane asks the project's backend, and the page
			// shows what it said. Nothing here can mark a lab done.
			const stepId = form.get("stepId");
			if (typeof stepId !== "string") return notFound(context);
			const run = await runLabCheck(enrollment.id, activity.id, stepId);
			if (run.ran) return respond(context.redirect(`${here}#${activity.id}`, 303));
			refused = { activityId: activity.id, stepId, text: checkProblemText(run) };
		} else if ((activity.type as string) === "provider") {
			// "Start the course": a link to the provider's player that works
			// once, asked for now. The form opens in a new window, which goes on
			// to the player, or back to the lesson saying why it did not open.
			const launched = await launchProviderCourse(enrollment.id, activity.id);
			if ("url" in launched) return respond(context.redirect(launched.url, 303));
			// What the provider said is logged: words in the address could be anyone's.
			if (launched.message) console.warn("The provider refused a launch:", launched.message);
			const query = new URLSearchParams({ problem: launched.problem, activity: activity.id });
			return respond(context.redirect(`${here}?${query}#${activity.id}`, 303));
		} else if ((activity.type as string) === "acknowledgement") {
			// The statement as the page showed it: Monopane records it if it is
			// still the activity's, and says so if it changed meanwhile.
			const statement = form.get("statement");
			if (typeof statement !== "string") return notFound(context);
			if ((await acknowledge(enrollment.id, activity.id, statement)) === "done") {
				return respond(context.redirect(`${here}#${activity.id}`, 303));
			}
			changedStatement = activity.id;
		} else {
			// Only what the user says they have done is marked done here. A SCORM
			// package says itself when it is done, and a practice task is done
			// when the project's backend reports a passed result: this site's
			// key could mark either done, so nothing here may.
			if (SELF_REPORTED.has(activity.type as string)) {
				await completeActivity(enrollment.id, activity.id);
			}
			return respond(context.redirect(`${here}#${activity.id}`, 303));
		}
	}

	// What the page needs for each activity of its own kind is read at once:
	// each SCORM activity's player, where each lab checked step by step stands,
	// each practice task's latest result, and what the user did in a
	// provider's course (they come back to this page from its player), which
	// comes before progress is read.
	const enrollmentId = enrollment.id;
	const ofType = (type: string) =>
		activities.filter((activity) => (activity.type as string) === type);
	const [launchList, labList, resultList, , liveStates] = await Promise.all([
		Promise.all(
			ofType("scorm").map(
				async (activity) => [activity.id, await launchActivity(enrollmentId, activity.id)] as const,
			),
		),
		Promise.all(
			ofType("lab")
				.filter((activity) => !isEmbeddedLab(activity.config))
				.map(
					async (activity) =>
						[activity.id, await labStanding(enrollmentId, activity.id).catch(() => null)] as const,
				),
		),
		Promise.all(
			ofType("practice").map(
				async (activity) =>
					[
						activity,
						await latestPracticeResult(enrollmentId, activity.id).catch(() => undefined),
					] as const,
			),
		),
		Promise.all(
			ofType("provider").map((activity) =>
				syncProviderProgress(enrollmentId, activity.id).catch(() => undefined),
			),
		),
		liveSessionStates(
			course.id,
			lesson.id,
			ofType("live_session").map((activity) => activity.id),
			enrollmentId,
		),
	]);
	// The page may frame the address each SCORM player is on, and nothing
	// else of it (src/lib/frames.ts).
	const launches = new Map<string, Launch>(launchList);
	const labs = new Map(labList);
	// Each practice task's start link, and its latest result for this enrollment.
	const practices = new Map<string, PracticeState>(
		resultList.map(([activity, result]) => [
			activity.id,
			{
				startHref: practiceStartHref(activity.config, {
					enrollmentId,
					activityId: activity.id,
					returnUrl: `${context.url.origin}${here}#${activity.id}`,
				}),
				result,
			},
		]),
	);
	// An embedded lab's or page's address may be framed by this page and no
	// other. The site swaps pages in place and the browser keeps the policy of
	// the page it loaded first, so this page is always loaded whole
	// (src/layouts/Document.astro).
	const embeds = activities.flatMap((activity) => {
		const type = activity.type as string;
		if (type === "lab") return labEmbed(activity.config)?.origin ?? [];
		if (type === "embed") return embedFrame(activity.config)?.origin ?? [];
		return [];
	});
	if (embeds.length > 0) context.locals.fullPageLoad = true;
	context.locals.frameOrigins = [
		...[...launches.values()].flatMap((launch) =>
			"url" in launch ? [new URL(launch.url).origin] : [],
		),
		...embeds,
	];

	const asked = context.url.searchParams;
	const providerProblems = new Map<string, ProviderProblem>();
	const failed = providerProblem(asked.get("problem"));
	const failedActivity = asked.get("activity");
	if (failed && failedActivity) providerProblems.set(failedActivity, failed);

	const progress = await progressByActivity(enrollment.id);
	// Then, at once: how far the user is through each lesson; an attempt at
	// each quiz not passed yet (its questions, or why it cannot be taken now;
	// asking again hands back the open attempt); when each acknowledgement
	// confirmed already was confirmed; and the tutor, while the academy has it on.
	const [states, quizList, confirmedList, openingsNow, tutor] = await Promise.all([
		lessonStates(course.id, sections, progress),
		Promise.all(
			activities
				.filter((activity) => activity.type === "quiz" && !isDone(progress.get(activity.id)))
				.map(
					async (activity) =>
						[
							activity.id,
							await startQuizAttempt(enrollmentId, activity.id).catch(
								(): QuizRefusal => ({ problem: "unavailable" }),
							),
						] as const,
				),
		),
		Promise.all(
			ofType("acknowledgement")
				.filter((activity) => isDone(progress.get(activity.id)))
				.map(
					async (activity) =>
						[
							activity.id,
							await acknowledgedAt(enrollmentId, activity.id).catch(() => null),
						] as const,
				),
		),
		// A quiz graded here may have opened the next lesson of a course taken in order.
		form ? lessonOpenings(course, sections, enrollmentId) : openings,
		tutorView(user.userId, context.url, tutorProblem, { lessonId: lesson.id }).catch(() => null),
	]);
	const quizzes = new Map(quizList);
	const confirmed = new Map(confirmedList);
	// The lesson's part of the course's discussion, when the course has one.
	const read = discussionOn(course)
		? await readDiscussion(enrollmentId, { lessonId: lesson.id }).catch(() => null)
		: null;
	const link = (item: Lesson | undefined) =>
		item ? { title: item.title, href: `${coursePath}/${item.id}` } : null;

	return page({
		course: { title: course.title, href: coursePath },
		lesson: {
			title: lesson.title,
			description: lesson.description ?? null,
			objectives: objectivesOf(lesson),
			duration: lessonDuration(lesson),
		},
		editHref: context.locals.admin ? `/admin/courses/${course.id}/lessons/${lesson.id}` : null,
		action: here,
		outline: outline(course, sections, states, lesson.id, { openings: openingsNow }),
		locked: null,
		activities: activities
			.map((activity) =>
				activityView(
					activity,
					progress.get(activity.id),
					graded,
					given,
					quizzes,
					stale,
					launches,
					labs,
					refused,
					practices,
					{ confirmed, changed: changedStatement },
					false,
					providerProblems,
					{ states: liveStates, here, refused: liveRefused },
				),
			)
			.filter((view) => view !== null),
		courseCompleted: enrollment.status === "completed",
		certificateHref: `${coursePath}/complete`,
		discussion: read ? discussionView(read, context.url, discussionProblem ?? {}) : null,
		discussionHref: read ? `${coursePath}/discussion` : null,
		tutor,
		previous: link(lessons[index - 1]),
		following: link(lessons[index + 1]),
	});
}

// --- A course's discussion --------------------------------------------------

export interface DiscussionPage {
	course: { title: string; href: string };
	discussion: DiscussionView;
	/** The lessons it can be narrowed to, and the one it is. */
	lessons: { id: string; title: string }[];
	lessonId: string;
	/** One thread is shown (from a link to it): `allHref` shows them all. */
	oneThread: boolean;
	allHref: string;
}

/**
 * `/courses/<slug>/discussion`: every thread of the course's discussion,
 * each saying which lesson it is about, for the people enrolled in it.
 * `?lesson=` narrows it to one lesson's, `?thread=` shows one thread (where
 * My learning's new replies lead), `?after=` the older ones. Its forms are
 * the lesson page's; a thread started here is about the course as a whole,
 * or about the lesson it is narrowed to.
 */
export async function discussionPage(context: PageContext): Promise<PageResult<DiscussionPage>> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course || !discussionOn(course)) return notFound(context);
	const coursePath = `/courses/${course.slug}`;
	const here = `${coursePath}/discussion`;
	if (!user) return respond(context.redirect(signInUrl(`${here}${context.url.search}`)));
	const [sections, enrollment] = await Promise.all([
		getOutline(course.id),
		findEnrollment(user.userId, course.id),
	]);
	if (!enrollment) return respond(context.redirect(coursePath));
	const lessons = sections.flatMap((section) => section.lessons);
	const asked = context.url.searchParams;
	const lessonId = lessons.find((lesson) => lesson.id === asked.get("lesson"))?.id ?? "";
	const threadId = asked.get("thread") ?? "";

	let problem: { error: string; typed: DiscussionView["typed"] } | null = null;
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		if (!isDiscussionForm(form)) return notFound(context);
		const done = await discussionAction(enrollment.id, form, context.url, lessonId || null);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		problem = done;
	}

	const read = await readDiscussion(enrollment.id, {
		...(lessonId ? { lessonId } : {}),
		...(threadId ? { threadId } : {}),
		...(asked.get("after") ? { cursor: asked.get("after") as string } : {}),
	});
	if (!read) return notFound(context);
	const more = new URLSearchParams(lessonId ? { lesson: lessonId } : {});
	if (read.nextCursor) more.set("after", read.nextCursor);
	return page({
		course: { title: course.title, href: coursePath },
		discussion: discussionView(read, context.url, {
			...problem,
			lessons: new Map(
				lessons.map((lesson) => [
					lesson.id,
					{ title: lesson.title, href: `${coursePath}/${lesson.id}` },
				]),
			),
			moreHref: read.hasMore && read.nextCursor ? `${here}?${more}` : null,
		}),
		lessons: lessons.map((lesson) => ({ id: lesson.id, title: lesson.title })),
		lessonId,
		oneThread: threadId !== "",
		allHref: here,
	});
}

// --- My learning ------------------------------------------------------------

export interface LearningItem {
	course: CourseCard;
	/** The user paid for this course. */
	purchased: boolean;
	progress: LessonState;
	/** Where "Start" or "Continue" goes: on to the next lesson, worked out when followed. */
	nextHref: string;
	started: boolean;
	completedOn: string | null;
	certificateHref: string;
	/** A completed course whose survey is still to answer: where it is. */
	rateHref: string | null;
}

export interface LearningPathItem {
	title: string;
	href: string;
	progress: LessonState;
	completed: boolean;
	/** "2 of 3 courses completed", or "Completed on ...". */
	meta: string;
	certificateHref: string;
}

/** One course or path the academy requires of the user, still to do. */
export interface TrainingItem {
	title: string;
	href: string;
	/** "Due 31 December 2026", "Overdue since 1 March 2026", "Expired on ...". */
	due: string;
	state: "assigned" | "overdue" | "expired";
	/** The state in a word, for its badge. */
	stateLabel: string;
	/** "Renewal" for training that recurs, "Required again" after it changed. */
	kind: string | null;
	/** "Start" or "Continue", and where it goes. */
	action: { label: string; href: string };
}

/** One of the user's coming live sessions, as "My learning" lists it. */
export interface ComingSession {
	title: string;
	/** The lesson it is in. */
	href: string;
	/** When, and the course it belongs to. */
	meta: string;
	/** "Waiting list: number 2", "Cancelled"; null with a place. */
	state: string | null;
	/** The meeting link while they hold a place; `now` from 15 minutes before the start. */
	join: { href: string; now: boolean } | null;
	calendarHref: string | null;
}

export interface MyLearningPage {
	/** The academy's required training still to do, overdue first, then soonest due. */
	training: TrainingItem[];
	/** The live sessions the user registered for, soonest first. */
	comingUp: ComingSession[];
	/** The learning paths the user is enrolled in. */
	paths: LearningPathItem[];
	inProgress: LearningItem[];
	completed: LearningItem[];
	/** Someone reports to the user: their team's page is linked. */
	managesSomeone: boolean;
	/** They bought seats for others: the Seats page is theirs. */
	boughtSeats: boolean;
	/** Their points and streak, while the academy has points on; else null. */
	points: MyPoints | null;
	/** The academy shows a leaderboard: the switch to leave it is offered. */
	leaderboard: boolean;
	/** Replies by others in the user's discussion threads since they last looked, newest first. */
	replies: { title: string; meta: string; href: string }[];
	/** When the newest of them was posted: what "Mark as read" sends. */
	newestReply: string | null;
	/** Whether the daily email of new replies is on; null when none of their courses has a discussion. */
	replyEmails: boolean | null;
}

export async function myLearningPage(context: PageContext): Promise<PageResult<MyLearningPage>> {
	const { user } = context.locals;
	if (!user) return respond(context.redirect(signInUrl("/my-learning")));

	// The discussions' two forms: reply emails on or off, and new replies read.
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		if (form.get("do") === "reply-emails") {
			await changeDiscussionSettings(user.userId, {
				replyEmails: form.get("replyEmails") === "on",
			});
		} else if (form.get("do") === "replies-seen" && typeof form.get("seenAt") === "string") {
			await changeDiscussionSettings(user.userId, { seenAt: form.get("seenAt") as string });
		}
		return respond(context.redirect("/my-learning#replies", 303));
	}

	const withPaths = context.locals.settings.features.paths;
	const pointsSettings = context.locals.points;
	const [
		enrollments,
		courses,
		pathEnrollments,
		paths,
		assignments,
		manages,
		points,
		bought,
		forLms,
		sessions,
	] = await Promise.all([
		listEnrollments(user.userId),
		listPublishedCourses(),
		withPaths ? listPathEnrollments(user.userId) : Promise.resolve([]),
		withPaths ? listPublishedPaths() : Promise.resolve([]),
		listMyAssignments(user.userId).catch((): Assignment[] => []),
		managesSomeone(user.userId),
		pointsSettings?.enabled ? getMyPoints(user.userId).catch(() => null) : null,
		context.locals.settings.features.accessCodes
			? listBoughtCodes(user.userId).catch(() => [])
			: Promise.resolve([]),
		listBoughtDispatches(user.userId).catch(() => []),
		userSessions(user.userId).catch(() => []),
	]);
	// The completed courses whose survey is still to answer.
	// shortcut: one read per completed course; a list of the user's own surveys if people complete dozens.
	const toRate = new Set(
		(
			await Promise.all(
				enrollments
					.filter((enrollment) => enrollment.status === "completed")
					.map(async (enrollment) => {
						const survey = await enrollmentSurvey(enrollment.id).catch(() => null);
						return survey?.asked && !survey.answered ? enrollment.id : null;
					}),
			)
		).filter((id): id is string => id !== null),
	);
	// A course that has since been unpublished drops off the list; its progress is kept in Monopane.
	// The numbers come with the enrollments; the next lesson is worked out only when followed.
	const items = enrollments.flatMap((enrollment): LearningItem[] => {
		const course = courses.find((c) => c.id === enrollment.courseId);
		if (!course) return [];
		const progress = enrollment.progress ?? { completed: 0, total: 0 };
		return [
			{
				course: courseCard(course, { status: enrollment.status }),
				// `source` is newer than some versions of the SDK's types.
				purchased: (enrollment as { source?: string }).source === "purchase",
				progress: { done: progress.completed, total: progress.total },
				nextHref: `/courses/${course.slug}/continue`,
				started: progress.completed > 0,
				completedOn: enrollment.completedAt ? longDate(enrollment.completedAt) : null,
				certificateHref: `/courses/${course.slug}/complete`,
				rateHref: toRate.has(enrollment.id) ? `/courses/${course.slug}/complete#survey` : null,
			},
		];
	});

	// A path that has since been unpublished drops off the list, as a course does.
	const pathItems = pathEnrollments.flatMap((enrollment): LearningPathItem[] => {
		const path = paths.find((p) => p.id === enrollment.pathId);
		if (!path) return [];
		const progress = enrollment.progress ?? { completed: 0, total: 0 };
		return [
			{
				title: path.title,
				href: pathHref(path),
				progress: { done: progress.completed, total: progress.total },
				completed: enrollment.status === "completed",
				meta: pathProgressLine(enrollment),
				certificateHref: `${pathHref(path)}/complete`,
			},
		];
	});

	const training = trainingItems(assignments, courses, paths, items);
	// A required course is listed once, under required training.
	const required = new Set(training.map((item) => item.href));
	// The discussions of their courses: new replies, and the email of them.
	const discussing = courses.filter(
		(course) => discussionOn(course) && enrollments.some((e) => e.courseId === course.id),
	);
	const [replies, settings] =
		discussing.length > 0
			? await Promise.all([newReplies(user.userId), discussionSettings(user.userId)])
			: [[], null];
	const courseOf = new Map(courses.map((course) => [course.id, course]));
	const comingUp = sessions.flatMap((registration): ComingSession[] => {
		const session = registration.session;
		const course = session && courseOf.get(session.courseId);
		// A place the person gave up themselves is not theirs, even once its session is cancelled.
		const theirs = registration.status !== "cancelled" || cancelledWithSession(registration);
		if (!session || !course || !theirs) return [];
		const lessonHref = `/courses/${course.slug}/${session.lessonId}`;
		const holds = registration.status === "registered" && session.status === "scheduled";
		return [
			{
				title: session.title,
				href: `${lessonHref}#${session.activityId}`,
				meta: `${whenText(session)} · ${course.title}`,
				state:
					session.status === "cancelled"
						? "Cancelled"
						: registration.status === "waitlisted"
							? `Waiting list: number ${registration.waitlistPosition ?? 1}`
							: null,
				join: holds && session.joinUrl ? { href: session.joinUrl, now: joinNow(session) } : null,
				calendarHref:
					holds && Date.parse(session.startsAt) > Date.now()
						? `${lessonHref}/sessions/${session.id}.ics`
						: null,
			},
		];
	});
	return page({
		training,
		comingUp,
		paths: pathItems,
		inProgress: items.filter(
			(item) => item.course.enrolled !== "completed" && !required.has(item.course.href),
		),
		completed: items.filter((item) => item.course.enrolled === "completed"),
		managesSomeone: manages,
		boughtSeats: bought.length > 0 || forLms.length > 0,
		replies: replies.flatMap((reply) => {
			const course = courseOf.get(reply.courseId);
			if (!course) return [];
			const excerpt = (reply.body ?? "").replace(/\s+/g, " ").trim();
			return [
				{
					title: `${reply.author?.name ?? "Someone"} replied in ${course.title}`,
					meta: `${excerpt.length > 120 ? `${excerpt.slice(0, 117)}...` : excerpt} · ${longDate(reply.createdAt)}`,
					href: `/courses/${course.slug}/discussion?thread=${reply.threadId}#post-${reply.id}`,
				},
			];
		}),
		newestReply: replies[0]?.createdAt ?? null,
		replyEmails: settings?.replyEmails ?? null,
		points,
		leaderboard: Boolean(points && pointsSettings?.leaderboard),
	});
}

// --- Points and the leaderboard -------------------------------------------------

export const LEADERBOARD_PAGE = "/leaderboard";

/** "240 points, 3 days in a row". */
export function pointsLine(points: MyPoints): string {
	const days = points.streak.current;
	const total = `${points.points.toLocaleString("en")} ${points.points === 1 ? "point" : "points"}`;
	return days > 0 ? `${total}, ${days} ${days === 1 ? "day" : "days"} in a row` : total;
}

export interface LeaderboardPage {
	/** The last 30 days, and all time. */
	periods: { title: string; board: Leaderboard }[];
	/** Whether the person left the leaderboard. */
	hidden: boolean;
}

/**
 * The academy's leaderboard, for signed-in people only, while the academy
 * shows one. A post is the person's own choice to leave it or come back,
 * from here or from My learning (`back`).
 */
export async function leaderboardPage(context: PageContext): Promise<PageResult<LeaderboardPage>> {
	const { user, points } = context.locals;
	if (!user) return respond(context.redirect(signInUrl(LEADERBOARD_PAGE)));
	if (!points?.enabled || !points.leaderboard) return notFound(context);
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		await setLeaderboardHidden(user.userId, form.get("hidden") === "yes");
		const back = form.get("back") === "/my-learning" ? "/my-learning" : LEADERBOARD_PAGE;
		return respond(context.redirect(back, 303));
	}
	const [recent, always] = await Promise.all([
		getLeaderboard("30d", user.userId),
		getLeaderboard("all", user.userId),
	]);
	if (!recent || !always) return notFound(context);
	return page({
		periods: [
			{ title: "Last 30 days", board: recent },
			{ title: "All time", board: always },
		],
		hidden: always.me?.hidden ?? false,
	});
}

// --- A manager's team ---------------------------------------------------------

/** One course or required training of a person on the team. */
export interface TeamRow {
	title: string;
	href: string;
	/** "Due 3 March 2026", "Overdue since ...", "2 of 5 activities done". */
	meta: string;
	/** "Overdue", "Done", "To do"; null for a course that is only taken. */
	state: string | null;
	tone: "neutral" | "destructive";
	progress: { done: number; total: number } | null;
}

export interface TeamPerson {
	id: string;
	name: string;
	/** Their job title and department, where the company says. */
	about: string | null;
	/** "1 overdue", "Up to date", "Deactivated", and whose report, for someone further down. */
	standing: string;
	behind: boolean;
	/** They have required training still to do: they can be reminded of it. */
	remind: boolean;
	rows: TeamRow[];
}

export interface MyTeamPage {
	people: TeamPerson[];
	/** How many of them are behind on required training. */
	behind: number;
	/** Their reports' reports are shown too. */
	indirect: boolean;
	/** What the last reminder did. */
	done: string | null;
	error: string | null;
}

const TEAM_STATES = {
	assigned: "To do",
	overdue: "Overdue",
	expired: "Expired",
	completed: "Done",
	excused: "Excused",
} as const;

/**
 * `/my-learning/team`: the people who report to the signed-in user, from
 * what the company's HR system or directory says of their manager, and how
 * each stands with their required training and their courses. Nothing else
 * of theirs. Someone who manages no one is sent back to My learning.
 * `?include=indirect` shows their reports' reports too.
 *
 * A form here (`do=remind`) has Monopane email a reminder: to one person
 * (`userId`) of everything they have still to do, or to everyone on the
 * team with something overdue. Monopane sends at most one a day for the
 * same training, and none to someone deactivated.
 */
export async function myTeamPage(context: PageContext): Promise<PageResult<MyTeamPage>> {
	const { user } = context.locals;
	const indirect = context.url.searchParams.get("include") === "indirect";
	const here = `/my-learning/team${indirect ? "?include=indirect" : ""}`;
	if (!user) return respond(context.redirect(signInUrl(here)));
	if (context.request.method === "POST") {
		if (context.request.headers.get("Origin") !== context.url.origin) {
			return respond(new Response("This form was not sent from this site.", { status: 403 }));
		}
		const form = await context.request.formData();
		const one = String(form.get("userId") ?? "");
		const outcome = await remindMyTeam(user.userId, one ? [one] : null, indirect).then(
			(r) => `sent=${r.sent}&skipped=${r.skipped}`,
			() => "failed=1",
		);
		return respond(context.redirect(`${here}${indirect ? "&" : "?"}${outcome}`, 303));
	}
	const withPaths = context.locals.settings.features.paths;
	const [team, courses, paths] = await Promise.all([
		listMyTeam(user.userId, 500, indirect).catch((): TeamMember[] => []),
		listPublishedCourses(),
		withPaths ? listPublishedPaths() : Promise.resolve([]),
	]);
	if (team.length === 0) return respond(context.redirect("/my-learning"));
	const people = team.map((member): TeamPerson => {
		const required = new Set<string>();
		const training = member.assignments.flatMap((assignment): TeamRow[] => {
			if (assignment.state === "withdrawn") return [];
			const course = courses.find((c) => c.id === assignment.courseId);
			const path = paths.find((p) => p.id === assignment.pathId);
			if (!course && !path) return [];
			if (course) required.add(course.id);
			const due = longDate(assignment.dueAt);
			// Someone deactivated has nothing to do: what was open is not overdue (as in the report).
			const open = ["assigned", "overdue", "expired"].includes(assignment.state);
			if (member.deactivated && open) {
				return [
					{
						title: course?.title ?? path?.title ?? assignment.title ?? "",
						href: course ? `/courses/${course.slug}` : pathHref(path as Path),
						meta: `Was due ${due}`,
						state: "Deactivated",
						tone: "neutral",
						progress: null,
					},
				];
			}
			const meta =
				assignment.state === "completed"
					? `Completed on ${longDate(assignment.completedAt ?? assignment.dueAt)}`
					: assignment.state === "overdue"
						? `Overdue since ${due}`
						: assignment.state === "expired"
							? `Expired on ${due}`
							: assignment.state === "excused"
								? "Excused"
								: `Due ${due}`;
			return [
				{
					title: course?.title ?? path?.title ?? assignment.title ?? "",
					href: course ? `/courses/${course.slug}` : pathHref(path as Path),
					meta,
					state: TEAM_STATES[assignment.state],
					tone:
						assignment.state === "overdue" || assignment.state === "expired"
							? "destructive"
							: "neutral",
					progress: null,
				},
			];
		});
		const taking = member.enrollments.flatMap((enrollment): TeamRow[] => {
			const course = courses.find((c) => c.id === enrollment.courseId);
			if (!course || required.has(course.id)) return [];
			const { completed, total } = enrollment.progress;
			return [
				{
					title: course.title,
					href: `/courses/${course.slug}`,
					meta:
						enrollment.status === "completed" && enrollment.completedAt
							? `Completed on ${longDate(enrollment.completedAt)}`
							: `${completed} of ${total} activities done`,
					state: null,
					tone: "neutral",
					progress: { done: completed, total },
				},
			];
		});
		const late = member.deactivated
			? []
			: member.assignments.filter((a) => a.state === "overdue" || a.state === "expired");
		const open = member.deactivated ? [] : member.assignments.filter((a) => a.state === "assigned");
		const boss =
			member.managerId === user.userId ? null : team.find((m) => m.id === member.managerId);
		const standing = member.deactivated
			? "Deactivated"
			: late.length > 0
				? `${late.length} overdue`
				: open.length > 0
					? `${open.length} to do`
					: training.length > 0
						? "Up to date"
						: "No required training";
		return {
			id: member.id,
			name: nameOf(member),
			about: [member.title, member.department].filter(Boolean).join(", ") || null,
			standing: boss ? `${standing}. Reports to ${nameOf(boss)}` : standing,
			behind: late.length > 0,
			remind: late.length + open.length > 0,
			rows: [...training, ...taking],
		};
	});
	// Whoever is behind comes first, then by name.
	people.sort((a, b) => Number(b.behind) - Number(a.behind) || a.name.localeCompare(b.name));
	const query = context.url.searchParams;
	const sent = Number(query.get("sent") ?? 0);
	const skipped = Number(query.get("skipped") ?? 0);
	return page({
		people,
		behind: people.filter((person) => person.behind).length,
		indirect,
		done: query.has("sent") ? remindedLine(sent, skipped) : null,
		error: query.has("failed") ? "The reminder could not be sent. Try again later." : null,
	});
}

const nameOf = (member: TeamMember) => member.displayName ?? member.email ?? "Someone";

/** "Reminder sent to 2 people. 1 was not: reminded today already, or email is off." */
function remindedLine(sent: number, skipped: number): string {
	const people = (n: number) => (n === 1 ? "1 person" : `${n} people`);
	const notSent =
		skipped > 0
			? `${people(skipped)} not reminded: reminded today already, or reminders are off.`
			: "";
	if (sent === 0) return notSent || "Nobody had anything to be reminded of.";
	return `Reminder sent to ${people(sent)}.${notSent ? ` ${notSent}` : ""}`;
}

const TRAINING_KINDS = { renewal: "Renewal", recompletion: "Required again" } as const;

/**
 * Required training still to do: what is overdue or expired first, then the
 * soonest due. A course or path that is not published (or not shown to this
 * user) is left out, as on the rest of the page.
 */
function trainingItems(
	assignments: Assignment[],
	courses: Course[],
	paths: Path[],
	items: LearningItem[],
): TrainingItem[] {
	const open = assignments.filter(
		(a): a is Assignment & { state: TrainingItem["state"] } =>
			a.state === "assigned" || a.state === "overdue" || a.state === "expired",
	);
	const late = (a: Assignment) => (a.state === "assigned" ? 1 : 0);
	open.sort((a, b) => late(a) - late(b) || a.dueAt.localeCompare(b.dueAt));
	return open.flatMap((assignment): TrainingItem[] => {
		const course = courses.find((c) => c.id === assignment.courseId);
		const path = paths.find((p) => p.id === assignment.pathId);
		if (!course && !path) return [];
		const href = course ? `/courses/${course.slug}` : pathHref(path as Path);
		const taking = course ? items.find((item) => item.course.slug === course.slug) : undefined;
		const due = longDate(assignment.dueAt);
		return [
			{
				title: course?.title ?? path?.title ?? assignment.title ?? "",
				href,
				due:
					assignment.state === "overdue"
						? `Overdue since ${due}`
						: assignment.state === "expired"
							? `Expired on ${due}`
							: `Due ${due}`,
				state: assignment.state,
				stateLabel: TEAM_STATES[assignment.state],
				kind: assignment.kind === "initial" ? null : (TRAINING_KINDS[assignment.kind] ?? null),
				action: { label: taking?.started ? "Continue" : "Start", href: taking?.nextHref ?? href },
			},
		];
	});
}

// --- Connecting the user's own AI agent ----------------------------------------

export interface AgentPage {
	/** The connector's address, the same for everyone. */
	connectorUrl: string;
	/** The user's active keys, newest first. */
	keys: { id: string; name: string; meta: string }[];
	/** True when the user has as many keys as they may, and must revoke one first. */
	full: boolean;
	/** The key just made, shown this once, with how to add it to each agent. */
	created: { name: string; key: string; setups: AgentSetup[] } | null;
	done: string | null;
	error: string | null;
}

const AGENT_DONE: Record<string, string> = { revoked: "The key is revoked." };

/**
 * `/my-learning/agent`: the signed-in user makes a key for their own AI agent
 * to use the project's connector for users, sees it once, and revokes it.
 *
 * Making a key answers with the page itself, the key in it, rather than a
 * redirect: the key never goes in an address, where it could reach a log or a
 * history. The page, like every page a signed-in user sees, is `private,
 * no-store` (lib/caching.ts), so the key is kept nowhere but where the user
 * pastes it. Revoking answers with a redirect back here.
 */
export async function agentPage(context: PageContext): Promise<PageResult<AgentPage>> {
	const { user, config } = context.locals;
	if (!context.locals.settings.features.userConnector) return notFound(context);
	if (!user) return respond(context.redirect(signInUrl(AGENT_PAGE)));

	let created: AgentPage["created"] = null;
	let error: string | null = null;
	if (context.request.method === "POST") {
		// A key is the user's to give away: only a form on this site may ask for one.
		if (context.request.headers.get("Origin") !== context.url.origin) {
			return respond(new Response("This form was not sent from this site.", { status: 403 }));
		}
		const form = await context.request.formData();
		const action = String(form.get("do") ?? "");
		if (action === "revoke") {
			await revokeAgentKey(user.userId, String(form.get("keyId") ?? ""));
			return respond(context.redirect(`${AGENT_PAGE}?done=revoked`, 303));
		}
		if (action === "create") {
			const name =
				String(form.get("name") ?? "")
					.trim()
					.slice(0, 100) || DEFAULT_KEY_NAME;
			const made = await makeAgentKey(user.userId, name);
			if (made) {
				created = {
					name: made.name,
					key: made.rawKey,
					setups: agentSetups({
						name: serverName(config.siteName),
						url: connectorUrl(config.apiUrl, config.projectId),
						key: made.rawKey,
					}),
				};
			} else {
				error = `You have ${MAX_AGENT_KEYS} keys already. Revoke one you no longer use, then make a new one.`;
			}
		}
	}

	const keys = await listAgentKeys(user.userId);
	const done = AGENT_DONE[context.url.searchParams.get("done") ?? ""] ?? null;
	return page({
		connectorUrl: connectorUrl(config.apiUrl, config.projectId),
		keys: keys.map((key) => ({
			id: key.id,
			name: key.name,
			meta: `Made on ${longDate(key.createdAt)}, starts ${key.prefix}`,
		})),
		full: keys.length >= MAX_AGENT_KEYS,
		created,
		done: created ? null : done,
		error,
	});
}

// --- Completion and certificates --------------------------------------------

/** One question of the survey after a course, as its form shows it. */
export interface SurveyField {
	/** The form field's name. */
	field: string;
	type: SurveyQuestion["type"];
	text: string;
	required: boolean;
	options: string[];
	multiple: boolean;
	lowLabel: string | null;
	highLabel: string | null;
	/** What the person gave before (their named answers, or the form they sent). */
	given: string[];
}

/** The survey on the completion page. */
export interface SurveyView {
	anonymous: boolean;
	/** The form; null once answered, unless the person is changing named answers. */
	fields: SurveyField[] | null;
	/** Named answers can be changed: where the form opens again. */
	changeHref: string | null;
	error: string | null;
}

const surveyFields = (questions: SurveyQuestion[], given: Map<string, string[]>): SurveyField[] =>
	questions.map((question) => ({
		field: `q-${question.id}`,
		type: question.type,
		text: question.text,
		required: question.required,
		options: question.options ?? [],
		multiple: question.multiple ?? false,
		lowLabel: question.lowLabel ?? null,
		highLabel: question.highLabel ?? null,
		given: given.get(question.id) ?? [],
	}));

/** The answers in a survey's form: a rating as a number, a choice as a list. Unanswered ones left out. */
function surveyAnswersFrom(form: FormData, questions: SurveyQuestion[]): SurveyAnswer[] {
	return questions.flatMap((question): SurveyAnswer[] => {
		const values = form
			.getAll(`q-${question.id}`)
			.filter((value): value is string => typeof value === "string")
			.map((value) => value.trim())
			.filter(Boolean);
		if (values.length === 0) return [];
		if (question.type === "rating") return [{ questionId: question.id, value: Number(values[0]) }];
		if (question.type === "choice") return [{ questionId: question.id, value: values }];
		return [{ questionId: question.id, value: values[0].slice(0, 2000) }];
	});
}

const givenOf = (answers: SurveyAnswer[]) =>
	new Map(answers.map((answer) => [answer.questionId, [answer.value].flat().map(String)]));

export interface CompletePage {
	course: { title: string; href: string };
	userName: string;
	completed: boolean;
	/** The survey asked after the course, once it is completed; null when none is. */
	survey: SurveyView | null;
	/** Activities done and to do, until the course is completed, when known. */
	progress: LessonState | null;
	/** Null until the course is completed. */
	certificate: { code: string; issuedOn: string; verifyPath: string; verifyUrl: string } | null;
	/** The points the course earned, while the academy has points on; else null. */
	earned: number | null;
}

export async function completePage(context: PageContext): Promise<PageResult<CompletePage>> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course) return notFound(context);
	const coursePath = `/courses/${course.slug}`;
	if (!user) return respond(context.redirect(signInUrl(`${coursePath}/complete`)));

	const enrollment = await findEnrollment(user.userId, course.id);
	if (!enrollment) return respond(context.redirect(coursePath));
	const completed = enrollment.status === "completed";

	// Monopane issues a credential only for a completed enrollment, and returns
	// the same one each time it is asked.
	const [credential, survey]: [Credential | null, Awaited<ReturnType<typeof enrollmentSurvey>>] =
		await Promise.all([
			completed && context.locals.settings.features.certificates
				? issueCredential(enrollment.id)
				: null,
			completed ? enrollmentSurvey(enrollment.id).catch(() => null) : null,
		]);
	const verifyPath = credential ? `/credentials/${credential.code}` : "";

	// The survey's answers. Kept only once: an anonymous answer cannot be changed.
	let surveyError: string | null = null;
	let typed: Map<string, string[]> | null = null;
	if (context.request.method === "POST" && survey?.asked) {
		const answers = surveyAnswersFrom(await context.request.formData(), survey.questions);
		const missing = survey.questions.some(
			(question) => question.required && !answers.some((a) => a.questionId === question.id),
		);
		if (!missing && (await answerSurvey(enrollment.id, answers)) === "done") {
			return respond(context.redirect(`${coursePath}/complete#survey`, 303));
		}
		surveyError = missing
			? "Answer every question that is not marked optional, then send them again."
			: "Your answers could not be saved: they may have been sent already.";
		typed = givenOf(answers);
	}
	const changing = context.url.searchParams.has("change") && survey?.anonymous === false;

	const { points } = context.locals;
	return page({
		course: { title: course.title, href: coursePath },
		userName: user.name,
		completed,
		earned: completed && points?.enabled ? points.pointsPerCourse : null,
		survey: survey?.asked
			? {
					anonymous: survey.anonymous,
					fields:
						!survey.answered || changing || surveyError
							? surveyFields(survey.questions, typed ?? givenOf(survey.answers ?? []))
							: null,
					changeHref:
						survey.answered && !survey.anonymous ? `${coursePath}/complete?change#survey` : null,
					error: surveyError,
				}
			: null,
		progress: enrollment.progress
			? { done: enrollment.progress.completed, total: enrollment.progress.total }
			: null,
		certificate: credential
			? {
					code: credential.code,
					issuedOn: longDate(credential.issuedAt),
					verifyPath,
					verifyUrl: new URL(verifyPath, context.url).href,
				}
			: null,
	});
}

export interface CredentialPage {
	/** Null when no valid credential has this code. */
	credential: {
		code: string;
		/** What it was earned for: a course, or a learning path. */
		kind: "course" | "path";
		courseTitle: string;
		userName: string;
		issuedBy: string;
		issuedOn: string;
		/** One line about it, for search results and link previews. */
		summary: string;
		/** The badge's picture, for a link preview. */
		image: string | null;
		/**
		 * Sharing it: adding it to a LinkedIn profile, downloading it as a signed
		 * Open Badge, and where to have that file checked. Null when it cannot be
		 * had as a signed badge.
		 */
		share: { linkedInHref: string; downloadHref: string; verifyHref: string } | null;
	} | null;
}

const CREDENTIAL_CODE = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/;

/** Public: anyone with a credential's code can check it. Not found is a 404. */
export async function credentialPage(context: PageContext): Promise<PageResult<CredentialPage>> {
	const code = (context.params.code ?? "").toUpperCase();
	const result = CREDENTIAL_CODE.test(code) ? await verify(code) : null;
	const credential = result?.valid ? result.credential : null;
	if (!credential || !result) return page({ credential: null });

	const courseTitle = result.courseTitle ?? "";
	const issuedBy = result.projectName ?? "";
	const issuedOn = longDate(credential.issuedAt);
	const pagePath = `/credentials/${credential.code}`;
	// Monopane says whether the credential can be had as a signed badge. One
	// that cannot (an older API, a credential outside production) has no link.
	const signed = (credential as { openBadgeUrl?: string | null }).openBadgeUrl
		? await openBadge(credential.code)
		: null;
	const badge = signed ? badgeSummary(signed) : null;
	return page({
		credential: {
			code: credential.code,
			// Older APIs give no kind: every credential was for a course.
			kind: (credential as { kind?: string }).kind === "path" ? "path" : "course",
			courseTitle,
			userName: result.userName ?? "Someone (no name on record)",
			issuedBy,
			issuedOn,
			summary: `${result.userName ?? "Someone"} completed ${courseTitle}. Issued by ${issuedBy} on ${issuedOn}.`,
			image: badge?.image ?? null,
			share: signed
				? {
						linkedInHref: linkedInUrl({
							name: courseTitle,
							organization: issuedBy,
							issuedAt: credential.issuedAt,
							expiresAt: credential.expiresAt,
							url: new URL(pagePath, context.url).href,
							code: credential.code,
						}),
						downloadHref: `${pagePath}/open-badge.jwt`,
						verifyHref: BADGE_VERIFIER_URL,
					}
				: null,
		},
	});
}

/**
 * Public: the credential as a signed Open Badge, to save as a file. The file
 * is Monopane's, unchanged; this site only gives it a name.
 */
export async function openBadgeFile(context: PageContext): Promise<Response> {
	const code = (context.params.code ?? "").toUpperCase();
	const result = CREDENTIAL_CODE.test(code) ? await verify(code) : null;
	const signed = result?.valid ? await openBadge(code) : null;
	if (!signed) {
		return new Response("No signed credential has this code.\n", {
			status: 404,
			headers: { "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	return new Response(signed, {
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Content-Disposition": `attachment; filename="${badgeFileName(result?.courseTitle ?? "", code)}"`,
			"Cache-Control": "no-store",
		},
	});
}

// --- The catalogue for agents ------------------------------------------------

/**
 * Public: the published courses and learning paths, for a person's AI agent to
 * recommend from: `/catalog.json`, or `/llms.txt` as text (lib/catalog.ts).
 * The same for every visitor, so the middleware lets it be kept a few
 * seconds, as it does the catalogue page.
 */
export async function catalogFile(
	context: PageContext,
	format: "json" | "text",
): Promise<Response> {
	const { features } = context.locals.settings;
	if (!features.catalog) return new Response("Not found", { status: 404 });
	const catalog = await siteCatalog(context);
	if (format === "text") {
		return new Response(catalogText(catalog), {
			headers: { "Content-Type": "text/plain; charset=utf-8" },
		});
	}
	return publicJson(catalog);
}

/** The catalogue as JSON: public, the same for everyone, so any page or tool may read it. */
function publicJson(body: unknown, status = 200): Response {
	return new Response(`${JSON.stringify(body, null, 2)}\n`, {
		status,
		headers: {
			"Content-Type": "application/json; charset=utf-8",
			"Access-Control-Allow-Origin": "*",
		},
	});
}

/**
 * `/search.json?q=`: the catalogue's courses and paths that match the words,
 * best first, in `/catalog.json`'s shapes, each course with the lessons where
 * it matched. The same for every visitor, like the catalogue.
 */
export async function searchFile(context: PageContext): Promise<Response> {
	const { features } = context.locals.settings;
	if (!features.catalog) return new Response("Not found", { status: 404 });
	const query = (context.url.searchParams.get("q") ?? "").replace(/\s+/g, " ").trim();
	if (!query || query.length > SEARCH_MAX_LENGTH) {
		return publicJson(
			{ error: `Send the words to search for as q, at most ${SEARCH_MAX_LENGTH} characters.` },
			400,
		);
	}
	const [catalog, hits] = await Promise.all([
		siteCatalog(context),
		searchCatalog(query, features.paths ? {} : { kind: "course" }),
	]);
	return publicJson(searchResults(catalog, query, hits));
}

/** The catalogue of published courses and paths, as `/catalog.json` gives it. */
async function siteCatalog(context: PageContext) {
	const { features } = context.locals.settings;
	const [courses, paths] = await Promise.all([
		listPublishedCourses(),
		features.paths ? listPublishedPaths() : Promise.resolve([]),
	]);
	return buildCatalog({
		name: context.locals.config.siteName,
		description: context.locals.config.tagline,
		origin: context.url.origin,
		courses,
		paths,
		isPaid,
		connector: {
			url: connectorUrl(context.locals.config.apiUrl, context.locals.config.projectId),
			keys: `${context.url.origin}${AGENT_PAGE}`,
		},
	});
}

// --- Signing in and out -----------------------------------------------------

export interface SignInPage {
	mode: Config["authMode"];
	/** True once a sign-in link has been sent (or would have been). */
	linkSent: boolean;
	error: string;
	/** What the visitor typed, to put back in the form after an error. */
	name: string;
	email: string;
}

export async function signInPage(context: PageContext): Promise<PageResult<SignInPage>> {
	const { config, user } = context.locals;
	const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
	const next = safeNext(context.url.searchParams.get("next"));
	if (user) return respond(context.redirect(next));

	const data: SignInPage = { mode: adapter.mode, linkSent: false, error: "", name: "", email: "" };

	// Single sign-on: people sign in at your product or identity provider, not here.
	if (config.authMode === "jwt") {
		const location = loginRedirect(config.ssoLoginUrl, context.url.origin, next);
		// Without SSO_LOGIN_URL the page explains where to sign in.
		return location ? respond(context.redirect(location, 302)) : page(data);
	}
	if (config.authMode === "oidc") {
		// Starting writes the state cookie: never for a prefetch (isPrefetch).
		if (isPrefetch(context.request)) return respond(noSignInForPrefetch());
		try {
			const { location, pending } = await oidcClient(config).begin(context.url.origin, next);
			// Kept beside any other sign-in started in the last few minutes (OIDC_PENDING_KEPT).
			const earlier = readPendingList(
				await openValue(
					"oidc",
					readState("oidc", context.cookies, context.url),
					config.sessionSecret,
				),
			);
			const all = addPending(earlier, pending);
			const sealed = await sealValue("oidc", all, config.sessionSecret, OIDC_PENDING_MAX_AGE);
			keepState("oidc", context.cookies, context.url, sealed, OIDC_PENDING_MAX_AGE);
			return respond(context.redirect(location, 302));
		} catch (error) {
			console.error("OpenID Connect sign-in could not start:", error);
			data.error = "Signing in is not available right now. Try again in a few minutes.";
			return page(data);
		}
	}

	// Single sign-on through a client company's identity provider, run by
	// Monopane (auth/single-sign-on.ts): a link of the site's own names the
	// connection; otherwise the address typed below chooses it.
	const ways = context.locals.settings.signIn;
	const connectionId = connectionIdOf(context.url.searchParams.get("connection"));
	if (
		adapter.mode === "magic-link" &&
		ways.singleSignOn &&
		connectionId &&
		context.request.method === "GET"
	) {
		// Starting writes the state cookie: never for a prefetch (isPrefetch).
		if (isPrefetch(context.request)) return respond(noSignInForPrefetch());
		const going = await toCompanySignIn<SignInPage>(context, { connectionId }, next);
		if (going && going !== "none") return going;
		data.error = "Signing in is not available right now. Try again in a few minutes.";
		return page(data);
	}

	if (context.request.method === "POST") {
		const form = await context.request.formData();
		data.name = String(form.get("name") ?? "");
		data.email = String(form.get("email") ?? "");
		// Asked first: the people of a connected company sign in through it,
		// never by email, so that someone it removed cannot come back.
		const email = normaliseEmail(data.email);
		if (adapter.mode === "magic-link" && email && ways.singleSignOn) {
			const going = await toCompanySignIn<SignInPage>(context, { email }, next);
			if (going === null) {
				data.error = "Signing in is not available right now. Try again in a few minutes.";
				return page(data);
			}
			if (going !== "none") return going;
		}
		// Only through a company's own sign-in (lib/settings.ts): no email is sent.
		if (adapter.mode === "magic-link" && !ways.emailLink) {
			data.error =
				"This academy signs people in through their company. Use your work email address, or ask the people who run the academy.";
			return page(data);
		}
		const result = await adapter.start({
			name: data.name,
			email: data.email,
			origin: context.url.origin,
			next,
		});
		if (result.kind === "signed-in") {
			return signInAndGo(context, result.identity, adapter, next);
		}
		if (result.kind === "link-sent") data.linkSent = true;
		else data.error = result.message;
	}
	return page(data);
}

/**
 * Sends the person to their company's identity provider when a connection
 * in Monopane serves them: the redirect, `"none"` when no connection does,
 * or null when Monopane could not be asked (nobody is sent an email then).
 */
async function toCompanySignIn<T>(
	context: PageContext,
	who: SsoWho,
	next: string,
): Promise<PageResult<T> | "none" | null> {
	const { config } = context.locals;
	try {
		const begun = await beginSingleSignOn(who, context.url.origin, next, startSingleSignOn);
		if (!begun) return "none";
		const sealed = await sealValue("sso", begun.pending, config.sessionSecret, SSO_PENDING_MAX_AGE);
		keepState("sso", context.cookies, context.url, sealed, SSO_PENDING_MAX_AGE);
		return respond(context.redirect(begun.location, 303));
	} catch (error) {
		console.error("Single sign-on could not start:", error);
		return null;
	}
}

/**
 * Where Monopane sends a person back from their company's identity provider
 * (auth/single-sign-on.ts). The state kept in a cookie is used once; the
 * code is exchanged with its verifier for the user Monopane made or found.
 */
export async function ssoCallbackPage(context: PageContext): Promise<PageResult<SsoFailedPage>> {
	const { config } = context.locals;
	if (config.authMode !== "magic-link") return notFound(context);
	const pending = readSsoPending(
		await openValue("sso", takeState("sso", context.cookies, context.url), config.sessionSecret),
	);
	const params = context.url.searchParams;
	const failed = (unavailable: boolean) =>
		page({ retry: signInUrl(pending?.next ?? "/"), unavailable });
	if (!pending || params.get("state") !== pending.state) {
		console.warn("A single sign-on came back without this browser's state.");
		return failed(false);
	}
	const code = params.get("code");
	if (!code) {
		console.warn(`Single sign-on did not finish (${params.get("error") ?? "no code"}).`);
		return failed(params.get("error") === "server_error");
	}
	let user: Awaited<ReturnType<typeof finishSingleSignOn>>;
	try {
		user = await finishSingleSignOn({
			code,
			codeVerifier: pending.verifier,
			redirectUri: `${context.url.origin}${SSO_CALLBACK_PATH}`,
		});
	} catch (error) {
		// Deactivated in the admin area: their company still knows them, the academy does not.
		if ((error as { error?: { code?: unknown } })?.error?.code === "USER_DEACTIVATED") {
			return respond(context.redirect(`${SIGNED_OUT_PATH}?${ACCESS_ENDED}`, 303));
		}
		console.warn("A single sign-on code was refused:", error);
		return failed(false);
	}
	const email = user.email ?? "";
	await keepSession(
		{
			id: user.externalId,
			name: user.displayName || email.split("@")[0] || "User",
			email,
			emailVerified: true,
			userId: user.id,
			manager: await managesSomeone(user.id),
		},
		config,
		context.cookies,
		context.url,
	);
	return signedInRedirect(context, safeNext(pending.next));
}

function oidcClient(config: Config) {
	return createOidcClient({
		issuer: config.oidcIssuer ?? "",
		clientId: config.oidcClientId ?? "",
		clientSecret: config.oidcClientSecret ?? "",
		scopes: config.oidcScopes,
		metadataClaims: config.ssoMetadataClaims,
	});
}

export interface SsoFailedPage {
	/** Where to try again: your product's sign-in, or this site's; null when there is none. */
	retry: string | null;
	/** True when the provider could not be reached, rather than the sign-in being refused. */
	unavailable: boolean;
}

/**
 * Where your product sends a signed-in person with a hand-off token
 * (AUTH_MODE=jwt; see auth/jwt.ts). A good token signs them in and goes on
 * to `next`; any other shows a page that says it did not work, and nobody
 * is signed in. Why it failed goes to the logs, not to the page.
 */
export async function jwtHandoffPage(context: PageContext): Promise<PageResult<SsoFailedPage>> {
	const { config } = context.locals;
	if (config.authMode !== "jwt" || !config.ssoJwtSecret || !env.MAGIC_LINKS) {
		return notFound(context);
	}
	const params = context.url.searchParams;
	const next = safeReturn(params.get("next"), context.url.origin);
	const result = await verifyHandoff(params.get("token") ?? "", {
		secret: config.ssoJwtSecret,
		store: env.MAGIC_LINKS,
		metadataClaims: config.ssoMetadataClaims,
	});
	if (result.ok) {
		const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
		return signInAndGo(context, result.identity, adapter, next);
	}
	console.warn(`A sign-in token was refused (${result.reason}).`);
	return page({
		retry: loginRedirect(config.ssoLoginUrl, context.url.origin, next),
		unavailable: false,
	});
}

/**
 * Where the OpenID provider sends people back (AUTH_MODE=oidc; see
 * auth/oidc.ts). The state kept in a cookie is used once: it is removed
 * before anything else, so the same callback cannot sign anyone in twice.
 * The cookie may hold a few sign-ins in progress; the one whose state the
 * callback carries is used.
 */
export async function oidcCallbackPage(context: PageContext): Promise<PageResult<SsoFailedPage>> {
	const { config } = context.locals;
	if (config.authMode !== "oidc") return notFound(context);
	const sealed = takeState("oidc", context.cookies, context.url);
	const pending = pendingFor(
		readPendingList(await openValue("oidc", sealed, config.sessionSecret)),
		context.url.searchParams.get("state"),
	);

	const result = await oidcClient(config).finish(context.url, pending);
	if (result.ok) {
		const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
		return signInAndGo(context, result.identity, adapter, result.next);
	}
	console.warn(
		`OpenID Connect sign-in failed (${result.reason}${result.detail ? `: ${result.detail}` : ""}).`,
	);
	return page({
		retry: signInUrl(pending?.next ?? "/"),
		unavailable: result.reason === "unavailable",
	});
}

export interface VerifyLinkPage {
	/** The token to put in the confirmation form; empty when the link is no good. */
	token: string;
	failed: boolean;
}

/**
 * Where an emailed sign-in link lands. Opening the link only shows a button;
 * the link is used up when the button is pressed, so email scanners that open
 * links ahead of the reader cannot spend it.
 */
export async function verifyLinkPage(context: PageContext): Promise<PageResult<VerifyLinkPage>> {
	const { config } = context.locals;
	const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
	let token = context.url.searchParams.get("token") ?? "";

	if (context.request.method === "POST") {
		const form = await context.request.formData();
		token = String(form.get("token") ?? "");
		const result = await adapter.finish(token);
		if (result) {
			return signInAndGo(context, result.identity, adapter, result.next);
		}
		return page({ token: "", failed: true });
	}
	return page({ token, failed: token === "" });
}

/** Where signing out lands: a page that says so, on the same block as 404 and 500. */
export const SIGNED_OUT_PATH = "/signed-out";

export function signOutResponse(
	context: Pick<APIContext, "cookies" | "redirect" | "url">,
): Response {
	signOut(context.cookies, context.url);
	return context.redirect(SIGNED_OUT_PATH, 303);
}
