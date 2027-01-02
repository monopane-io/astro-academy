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
import { inLanguage } from "./academy-nav";
import {
	AGENT_PAGE,
	type AgentSetup,
	CONNECT_PAGE,
	agentSetups,
	connectorUrl,
	serverName,
} from "./agent";
import { type AgentStep, agentStep, givesPlaybook } from "./agent-step";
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
import { verifyUserToken } from "./auth/token";
import { type AuthAdapter, type Identity, normaliseEmail } from "./auth/types";
import { asPerson } from "./bookmark";
import { buildCatalog, catalogText, searchResults } from "./catalog";
import { certificationRows } from "./certifications";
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
import { andList, dateLocale, formatMinutes, formatSeconds, longDate } from "./format";
import {
	HAND_IN_ACCEPT,
	HAND_IN_TOTAL_MB,
	type HandInEntry,
	type HandInProblem,
	handInAllows,
	handInEntry,
	handInFormTooLarge,
	handInFromForm,
	maxScoreOf,
	passMarkOf,
} from "./hand-in";
import type { MessageKey, Translate, Words } from "./i18n";
import {
	type LabEmbed,
	type LabRunView,
	type StepStatus,
	checkProblemText,
	doneInRuns,
	isEmbeddedLab,
	isUnknownLab,
	labEmbed,
	labRunView,
	labSteps,
	opensAtProvider,
	stepLabel,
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
	courseLang,
	courseLanguage,
	courseLanguages,
	itemLang,
	languageName,
	lessonMinutes,
	levelLabel,
	objectivesOf,
	transcriptOf,
} from "./metadata";
import {
	AccessEnded,
	type Activity,
	type AssessmentResult,
	type Assignment,
	type BoughtDispatch,
	type Course,
	type CourseRating,
	type Credential,
	type DispatchLinkPreview,
	type Enrollment,
	type EnrollmentProgress,
	type EnrollmentWithProgress,
	type LabPlace,
	type LabStepStanding,
	type LabWork,
	type Leaderboard,
	type LearningPlan,
	type Lesson,
	type LessonOpening,
	MAX_AGENT_KEYS,
	type MyPoints,
	NotInvited,
	type OutlineSection,
	type Path,
	type PathEnrollment,
	PrerequisitesNotMet,
	type Progress,
	type Proof,
	type QuizAttempt,
	type QuizRefusal,
	type Refreshers,
	type ReleaseRule,
	type RolePlays,
	SEARCH_MAX_LENGTH,
	type SearchHit,
	SignInRefused,
	type Submission,
	type SurveyAnswer,
	type SurveyQuestion,
	type TaughtSession,
	type TeamMember,
	acknowledge,
	acknowledgedAt,
	answerConnectRequest,
	answerSurvey,
	changeDiscussionSettings,
	completeActivity,
	confirmDispatchLink,
	connectRequest,
	courseRatings,
	disconnectAgent,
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
	handInFileUrl,
	handOutSeat,
	holdsLessonsBack,
	isPaid,
	isSequential,
	issueCredential,
	issuePathCredential,
	labPlace,
	labStanding,
	latestPracticeResult,
	launchActivity,
	launchAtProvider,
	learningSuggestions,
	lessonOpenings,
	listAgentKeys,
	listAllOffers,
	listBoughtCodes,
	listBoughtDispatches,
	listConnectedAgents,
	listCourseActivities,
	listDispatchLinks,
	listEnrollments,
	listHandIns,
	listLessonActivities,
	listMyAssignments,
	listMyTeam,
	listObservations,
	listOffers,
	listPathEnrollments,
	listPlans,
	listPublishedCourses,
	listPublishedPaths,
	listRefreshers,
	listRolePlays,
	listTaughtSessions,
	listUserHandIns,
	lmsPeopleOf,
	lmsSetupLink,
	loadTemplateSettings,
	makeAgentKey,
	managesSomeone,
	newReplies,
	openBadge,
	playbookFile,
	prerequisitesOf,
	previewDispatchLink,
	progressByActivity,
	progressWith,
	publishedTags,
	readDiscussion,
	readEnrollment,
	readIn,
	readOrder,
	redeemAccessCode,
	releaseRuleOf,
	remindMyTeam,
	removeDispatchLink,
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
	userWithToken,
	verify,
	workLab,
} from "./monopane";
import type { BoughtCode, HandIn, Observations } from "./monopane";
import {
	type ObservationEntry,
	type ObservationProblem,
	observationFromForm,
	observationStanding,
} from "./observation";
import { type PlanBox, planBox, planHref } from "./plans";
import { type PlaybookView, playbookView } from "./playbook";
import { type ResultView, practiceStartHref, resultView } from "./practice";
import { type LessonState, isDone, lessonStates, packageLessons, totals } from "./progress";
import {
	type Question,
	answersFromForm,
	attemptsText,
	drawsQuestions,
	exhaustedText,
	fieldName,
	passingThreshold,
	quizGiven,
	readQuestions,
	waitText,
} from "./quiz";
import { refreshersLine } from "./refreshers";
import {
	type RolePlayProblem,
	type RolePlayTalk,
	isRolePlayForm,
	latestOf,
	rolePlayAction,
	rolePlayTalk,
} from "./role-play";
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
import { templateSettings } from "./settings";
import {
	isPrefetch,
	keepSession,
	keepState,
	keepUserLanguage,
	noSignInForPrefetch,
	readState,
	signIn,
	signInUrl,
	signOut,
	takeState,
} from "./sign-in";
import {
	type SessionProblem,
	type SessionTalk,
	isSessionForm,
	latestSession,
	sessionAction,
	sessionTalk,
} from "./taught-session";
import { renderText } from "./text";
import { timeText } from "./time-left";
import {
	type TutorProblem,
	type TutorView,
	isTutorForm,
	tutorAction,
	tutorOffers,
	tutorView,
} from "./tutor";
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
/** The signed-out page's query for someone the academy does not let in (`invited`). */
export const NOT_INVITED = "not-invited";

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
	proof?: Proof,
): Promise<PageResult<T>> {
	try {
		await signIn(
			identity,
			adapter,
			context.locals.config,
			context.cookies,
			context.url,
			context.locals.lang,
			{ proof, knownOnly: context.locals.settings.signIn.access === "invited" },
		);
	} catch (error) {
		if (error instanceof AccessEnded) {
			return respond(context.redirect(`${SIGNED_OUT_PATH}?${ACCESS_ENDED}`, 303));
		}
		if (error instanceof NotInvited) {
			return respond(context.redirect(`${SIGNED_OUT_PATH}?${NOT_INVITED}`, 303));
		}
		throw error;
	}
	return signedInRedirect(context, next);
}

/** Logs a sign-in Monopane refused, which the page then says; any other error is thrown. */
function signInRefused(error: unknown): void {
	if (!(error instanceof SignInRefused)) throw error;
	console.warn("A sign-in was refused:", error.message);
}

const notFound = async <T>(context: PageContext): Promise<PageResult<T>> =>
	respond(await context.rewrite("/404"));

const percent = (fraction: number, lang: string) =>
	new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 0 }).format(fraction);

// --- Shared view models -----------------------------------------------------

export type LessonStatus = "todo" | "started" | "done";

export interface CourseCard {
	/** The course's ID: its cover's colour follows it (src/lib/covers.ts). */
	id: string;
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
	/** The language it is written in, by name in the page's language ("Brazilian Portuguese"), or null. */
	language: string | null;
	/** That language's tag, the `lang` of its title and text, or null when it does not say. */
	lang: string | null;
	/** Who it is for, or null. */
	audience: string | null;
	/** What a person will be able to do after it. */
	objectives: string[];
	/** The signed-in user's standing in the course, if enrolled. */
	enrolled: "active" | "completed" | null;
	/** Activities done and to do, for an enrolled user, when known. */
	progress: LessonState | null;
	/**
	 * For a course that is one SCORM package, for an enrolled user: "Not
	 * started", "In progress" or "Completed", in place of "0 of 1 done".
	 */
	standing: string | null;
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
	/** The language of its title and description: its own `contentLanguage`, else the course's. */
	lang: string | null;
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
	/** The language it is not yet in, by name, when the course is read in one it is partly translated into. */
	notYetIn?: string | null;
	/**
	 * Set for a module that is one SCORM package, drawn as this one row: the
	 * module's title, its length ("25 min", or null), and the row opens the player.
	 */
	package?: { duration: string | null };
}

export interface Outline {
	/** Null for lessons that sit directly under the course. */
	moduleTitle: string | null;
	moduleDescription: string | null;
	/** The language of the module's title and description. */
	moduleLang: string | null;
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
	words: Words,
	enrollment?: Pick<Enrollment, "status" | "source"> & { progress?: EnrollmentProgress },
	offers: Offer[] = [],
): CourseCard {
	const { t, lang } = words;
	const enrolled = enrollment?.status;
	const has = enrolled === "active" || enrolled === "completed";
	return {
		id: course.id,
		slug: course.slug,
		title: course.title,
		description: course.description ?? null,
		href: `/courses/${course.slug}`,
		imageUrl: course.imageUrl,
		tags: course.tags.map((name) => ({ name, href: catalogHref("", name) })),
		duration: course.estimatedMinutes ? formatMinutes(course.estimatedMinutes, t) : null,
		level: levelLabel(course, t),
		language: courseLanguage(course, lang),
		lang: courseLang(course),
		audience: courseAudience(course),
		objectives: objectivesOf(course),
		enrolled: has ? enrolled : null,
		progress: enrollment?.progress && has ? progressOf(enrollment) : null,
		standing:
			has && enrollment?.progress?.onlyActivityType === "scorm"
				? packageStanding(enrolled === "completed", progressOf(enrollment), t)
				: null,
		price: isPaid(course) && !has ? tilePrice(offers, words) : null,
		purchased: has && enrollment?.source === "purchase",
	};
}

/** How far a listed enrollment is, as the counts of a course. */
function progressOf({ progress }: { progress?: EnrollmentProgress }): LessonState {
	const { completed, total, started } = progress ?? { completed: 0, total: 0 };
	return { done: completed, total, started: started ?? completed > 0 };
}

/** Where a user stands in a course that is one SCORM package, in a word. */
function packageStanding(completed: boolean, progress: LessonState, t: Translate): string {
	if (completed) return t("courseTile.completed");
	return progress.started ? t("outline.inProgress") : t("outline.notStarted");
}

export function lessonDuration(lesson: Lesson, t: Translate): string | null {
	const minutes = lessonMinutes(lesson);
	return minutes ? formatMinutes(minutes, t) : null;
}

function lessonStatus(state: LessonState | undefined): LessonStatus {
	if (!state?.started) return "todo";
	return state.done >= state.total ? "done" : "started";
}

function lessonStatusLabel(state: LessonState | undefined, t: Translate): string {
	if (!state) return "";
	if (state.total === 0) return t("outline.nothingYet");
	if (state.done >= state.total) return t("outline.done");
	if (state.done === 0) return state.started ? t("outline.inProgress") : t("outline.notStarted");
	return t("outline.doneOf", { done: state.done, total: state.total });
}

/** A day in words, "12 January", with the year when it is not this one. In UTC, as every date here. */
function dayOf(iso: string, lang: string, now = new Date()): string {
	const at = new Date(iso);
	return at.toLocaleDateString(dateLocale(lang), {
		day: "numeric",
		month: "long",
		...(at.getUTCFullYear() === now.getUTCFullYear() ? {} : { year: "numeric" }),
		timeZone: "UTC",
	});
}

/**
 * When a lesson that is not open yet opens, in words: "Opens on 12 January"
 * or "Opens when you finish Setting up" (with `next`, "Your next lesson,
 * Week two, opens on 12 January."). Null for an open one.
 */
function opensText(
	opening: LessonOpening | undefined,
	lessons: { id: string; title: string }[],
	words: Words,
	next?: string,
): string | null {
	if (!opening || opening.state === "open") return null;
	const { t, lang } = words;
	if (opening.state === "waiting") {
		const before = lessons.find((lesson) => lesson.id === opening.waitingFor);
		if (next !== undefined) {
			return before
				? t("outline.nextOpensAfter", { lesson: next, before: before.title })
				: t("outline.nextOpensAfterPrevious", { lesson: next });
		}
		return before
			? t("outline.opensAfter", { lesson: before.title })
			: t("outline.opensAfterPrevious");
	}
	const day = dayOf(opening.opensAt, lang);
	return next !== undefined
		? t("outline.nextOpensOn", { lesson: next, day })
		: t("outline.opensOn", { day });
}

/** A lesson's or module's rule in words: "7 days after enrolling", "on 12 January" ("12 January" without `on`). */
function ruleText(rule: ReleaseRule, words: Words, on = true): string {
	if (rule.afterDays !== null)
		return words.t("outline.daysAfterEnrolling", { count: rule.afterDays });
	const day = dayOf(rule.date ?? "", words.lang);
	return on ? words.t("outline.onDay", { day }) : day;
}

/**
 * Each lesson's rule for when it opens, in words, for the admin area's
 * preview, where nothing is locked: "Opens 7 days after enrolling", "Opens
 * once the lessons before it are finished". Lessons that open with the
 * course are left out.
 */
export function releaseNotes(
	course: Course,
	sections: OutlineSection[],
	words: Words,
): Map<string, string> {
	const { t } = words;
	const notes = new Map<string, string>();
	const inOrder = isSequential(course);
	let first = true;
	for (const section of sections) {
		const moduleRule = section.module ? releaseRuleOf(section.module) : null;
		for (const lesson of section.lessons) {
			const rules = [releaseRuleOf(lesson), moduleRule].filter((rule) => rule !== null);
			const times =
				rules.length === 2
					? t("outline.laterOf", {
							first: ruleText(rules[0], words, false),
							second: ruleText(rules[1], words, false),
						})
					: rules.length === 1
						? ruleText(rules[0], words)
						: null;
			const after = inOrder && !first ? t("outline.afterBefore") : null;
			first = false;
			if (times && after) notes.set(lesson.id, t("outline.opensWhenAnd", { when: times, after }));
			else if (times || after)
				notes.set(lesson.id, t("outline.opensWhen", { when: times ?? after ?? "" }));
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
	/**
	 * The lessons that are one SCORM package (packageLessons): an open one's row
	 * opens the player, and a module of only one is one row.
	 */
	packages?: Map<string, string>;
	/** The language the course is read in: a lesson still in another is marked (course page). */
	reading?: string;
}

/**
 * Where Start, Continue and the course page's outline open a lesson: its page,
 * or the player for a lesson that is one SCORM package.
 */
function lessonHref(course: Course, lessonId: string, packages?: Map<string, string>): string {
	const href = `/courses/${course.slug}/${lessonId}`;
	const activityId = packages?.get(lessonId);
	return activityId ? `${href}/play/${activityId}` : href;
}

/**
 * A course's lessons as its pages show them. A lesson not open yet for the
 * user is locked, with when it opens, and stays a link: its page says so.
 */
export function outline(
	course: Course,
	sections: OutlineSection[],
	states: Map<string, LessonState>,
	words: Words,
	currentLessonId?: string,
	options: OutlineOptions = {},
): Outline[] {
	const hrefOf =
		options.hrefOf ??
		// A locked lesson's page says when it opens.
		((lessonId: string) =>
			lessonHref(course, lessonId, options.openings?.has(lessonId) ? undefined : options.packages));
	const all = sections.flatMap((section) => section.lessons);
	const lang = courseLang(course);
	const row = (lesson: Lesson): OutlineLesson => {
		const opens = opensText(options.openings?.get(lesson.id), all, words);
		return {
			id: lesson.id,
			title: lesson.title,
			description: lesson.description ?? null,
			lang: itemLang(lesson, lang),
			href: hrefOf(lesson.id),
			status: lessonStatus(states.get(lesson.id)),
			statusLabel: opens ? "" : lessonStatusLabel(states.get(lesson.id), words.t),
			current: lesson.id === currentLessonId,
			locked: opens !== null,
			opens: opens ?? options.notes?.get(lesson.id) ?? null,
			notYetIn: options.reading
				? notYetIn(course, [lesson], { lang: words.lang, reading: options.reading })
				: null,
		};
	};
	return sections.map((section) => {
		const [only, ...others] = section.lessons;
		if (section.module && only && others.length === 0 && options.packages?.has(only.id)) {
			// One package: the module's own row, its state the package's.
			return {
				moduleTitle: null,
				moduleDescription: null,
				moduleLang: null,
				lessons: [
					{
						...row(only),
						title: section.module.title,
						description: section.module.description ?? null,
						lang: itemLang(section.module, lang),
						package: { duration: lessonDuration(only, words.t) },
					},
				],
			};
		}
		return {
			moduleTitle: section.module?.title ?? null,
			moduleDescription: section.module?.description ?? null,
			moduleLang: section.module ? itemLang(section.module, lang) : null,
			lessons: section.lessons.map(row),
		};
	});
}

/** The course's one lesson, when it is one SCORM package: Start goes straight to its player. */
function packageCourseLesson(
	sections: OutlineSection[],
	packages: Map<string, string>,
): Lesson | null {
	const lessons = sections.flatMap((section) => section.lessons);
	return lessons.length === 1 && packages.has(lessons[0].id) ? lessons[0] : null;
}

/**
 * Where a user stands in a course they are enrolled in: activities done and
 * to do, the lesson "Continue" opens, and, when everything open is done and
 * a lesson is still to open, when it does.
 */
async function standing(
	course: Course,
	enrollment: Enrollment,
	words: Words,
): Promise<{
	progress: LessonState;
	/** The course is one SCORM package. */
	onePackage: boolean;
	nextHref: string | null;
	opensNext: string | null;
}> {
	// The openings need only the outline, so they are asked for beside the
	// progress, and the course's activities for `lessonStates` to find kept.
	const [[sections, openings], done, activities] = await Promise.all([
		getOutline(course.id).then(
			async (sections) =>
				[sections, await lessonOpenings(course, sections, enrollment.id)] as const,
		),
		progressWith(enrollment),
		listCourseActivities(course.id),
	]);
	const states = await lessonStates(course.id, sections, done);
	const lessons = sections.flatMap((section) => section.lessons);
	const next = nextLesson(lessons, states, openings);
	const packages = packageLessons(activities);
	return {
		progress: totals(states),
		onePackage: packageCourseLesson(sections, packages) !== null,
		nextHref: next ? lessonHref(course, next.id, packages) : null,
		opensNext: next ? null : waitingText(lessons, openings, words),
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
	const next = enrollment ? (await standing(course, enrollment, context.locals)).nextHref : null;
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

/** "Your next lesson, Week two, opens on 12 January.": the first lesson not open yet. */
function waitingText(
	lessons: Lesson[],
	openings: Map<string, LessonOpening>,
	words: Words,
): string | null {
	const lesson = lessons.find((item) => openings.has(item.id));
	if (!lesson) return null;
	return opensText(openings.get(lesson.id), lessons, words, lesson.title);
}

// --- Home -------------------------------------------------------------------

export interface HomePage {
	/** The user's required training could not be read: said in one line. */
	requiredUnread: boolean;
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
		/** Nothing done yet: the button says Start. */
		started: boolean;
		/** "Required training. Due 3 March 2026", when the academy requires it. */
		required: string | null;
	} | null;
	/** The other courses the signed-in user is part-way through, required training first. */
	continuing: { title: string; href: string; started: boolean; required: string | null }[];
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
	/** "What would you like to learn?", for a signed-in user while the site has the tutor on. */
	plan: PlanBox | null;
}

/** "2 courses and 1 path found", "Nothing found". */
function foundLine(courses: number, paths: number, words: Words): string {
	const { t } = words;
	if (courses > 0 && paths > 0) {
		return t("home.foundBoth", {
			courses: t("home.courses", { count: courses }),
			paths: t("home.paths", { count: paths }),
		});
	}
	if (courses > 0) return t("home.foundCourses", { count: courses });
	if (paths > 0) return t("home.foundPaths", { count: paths });
	return t("home.foundNothing");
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
	const { user, t } = context.locals;
	const { features } = context.locals.settings;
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
	const [
		tags,
		published,
		enrollments,
		pathsIfNoTopic,
		hitsWanted,
		ratings,
		suggestions,
		assignments,
	] = await Promise.all([
		features.catalog ? publishedTags() : Promise.resolve([]),
		listPublishedCourses(),
		user ? listEnrollments(user.userId) : Promise.resolve([]),
		pathsFor(wanted === null && features.paths),
		searchFor(wanted),
		courseRatings(),
		// A plan is made from every published course, which a site with its
		// catalogue off does not show; a search or a topic shows its results only.
		user && features.catalog && !query && wanted === null
			? learningSuggestions(user.userId).catch(() => null)
			: null,
		assignmentsOf(user?.userId),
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
			context.locals,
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
			? (cards.find((card) => card.tags.some((tag) => tag.name.toLowerCase() === FEATURED_TOPIC)) ??
				null)
			: null;
	const completed = cards.filter((card) => card.enrolled === "completed").length;
	const withPaths = tag === null && features.paths;
	const foundPaths = (list: Path[]) =>
		hits
			? hits
					.filter((hit) => hit.kind === "path")
					.flatMap((hit) => list.filter((path) => path.id === hit.id))
			: list;
	// The course in the header: the one in progress worked on last. One with no
	// progress yet counts from when its enrollment changed.
	// Required training comes first, the overdue before the rest (as My learning lists it).
	const lastTouched = (e: (typeof enrollments)[number]) => String(e.lastActivityAt ?? e.updatedAt);
	const requiredOf = new Map<string, Assignment>();
	for (const assignment of openAssignments(assignments)) {
		if (assignment.courseId && !requiredOf.has(assignment.courseId)) {
			requiredOf.set(assignment.courseId, assignment);
		}
	}
	const order = [...requiredOf.keys()];
	const rank = (e: (typeof enrollments)[number]) => {
		const at = order.indexOf(e.courseId);
		return at === -1 ? order.length : at;
	};
	const requiredLine = (courseId: string) => {
		const assignment = requiredOf.get(courseId);
		return assignment ? requiredText(assignment, context.locals) : null;
	};
	const inProgress = enrollments
		.filter((e) => e.status === "active" && courses.some((c) => c.id === e.courseId))
		.sort((a, b) => rank(a) - rank(b) || lastTouched(b).localeCompare(lastTouched(a)))[0];
	const currentCourse = inProgress && courses.find((c) => c.id === inProgress.courseId);
	const [[paths, pathEnrollments], currentStanding] = await Promise.all([
		wanted === null ? pathsIfNoTopic : pathsFor(withPaths),
		inProgress && currentCourse ? standing(currentCourse, inProgress, context.locals) : null,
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
					standing: currentStanding.onePackage
						? packageStanding(false, currentStanding.progress, t)
						: null,
					opensNext: currentStanding.opensNext,
					started: currentStanding.progress.started === true,
					required: requiredLine(currentCourse.id),
				}
			: null;
	return page({
		tag,
		catalog: features.catalog,
		requiredUnread: assignments === null,
		path: cards.map((card) => ({
			title: card.title,
			href: card.href,
			state:
				card.enrolled === "completed" ? "done" : card.enrolled === "active" ? "started" : "todo",
		})),
		pathCaption: user
			? t("home.coursesCompleted", { done: completed, count: cards.length })
			: t("home.courses", { count: cards.length }),
		featured,
		current,
		// A search shows its results only.
		continuing: found
			? []
			: enrollments
					.filter((e) => e.status === "active")
					.sort((a, b) => rank(a) - rank(b))
					.flatMap((e) => {
						const course = courses.find((c) => c.id === e.courseId);
						const card = course && cards.find((c) => c.href === `/courses/${course.slug}`);
						if (!card || card.href === current?.href) return [];
						return [
							{
								title: card.title,
								href: card.href,
								started: progressOf(e).started === true,
								required: requiredLine(e.courseId),
							},
						];
					}),
		filters:
			tags.length === 0
				? []
				: [
						{ name: t("home.allTopics"), href: catalogHref(query, null), current: tag === null },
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
					found: found ? foundLine(found.length, foundPaths(paths).length, context.locals) : null,
					clearHref: catalogHref("", tag),
				}
			: null,
		learningPaths: foundPaths(paths).map((path) => {
			const enrollment = pathEnrollments.find((e) => e.pathId === path.id);
			const count = coursesCount(path, courses, t);
			const price = isPaid(path)
				? tilePrice(
						pathOffers.filter((offer) => offer.pathId === path.id),
						context.locals,
					)
				: null;
			return {
				title: path.title,
				href: pathHref(path),
				meta: enrollment
					? pathProgressLine(enrollment, context.locals)
					: price
						? t("home.pathPrice", { price, courses: count })
						: count,
			};
		}),
		plan: suggestions ? planBox(suggestions, published, t) : null,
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
function coursesCount(path: Path, published: Course[], t: Translate): string {
	const shown = path.courses.filter((entry) => published.some((c) => c.id === entry.courseId));
	return t("home.courses", { count: shown.length });
}

/** "1 of 3 courses completed", or "Completed on 1 December 2026". */
function pathProgressLine(enrollment: PathEnrollment, words: Words): string {
	if (enrollment.status === "completed" && enrollment.completedAt) {
		return words.t("path.completedOn", { date: longDate(enrollment.completedAt, words.lang) });
	}
	const progress = enrollment.progress ?? { completed: 0, total: 0 };
	return words.t("home.coursesCompleted", { done: progress.completed, count: progress.total });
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
	/** `lang`: the language of its title and text when Monopane says (a translation's), else null. */
	path: {
		title: string;
		description: string | null;
		imageUrl: string | null;
		href: string;
		lang: string | null;
	};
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
	/** Seats for a team, when a price on sale is also sold by the seat (and access codes are on). */
	team: TeamSale | null;
	/** Buying seats could not be started. */
	teamRefused: boolean;
}

const STEP_STATE: Record<string, PathStepState> = {
	completed: "done",
	in_progress: "started",
	not_started: "todo",
	locked: "locked",
	to_buy: "buy",
};
const STEP_LABEL: Record<PathStepState, MessageKey> = {
	done: "path.stepDone",
	started: "path.stepStarted",
	todo: "path.stepTodo",
	locked: "path.stepLocked",
	buy: "path.stepBuy",
};

function pathSteps(
	path: Path,
	published: Course[],
	enrollment: PathEnrollment | null,
	offers: Map<string, Offer[]>,
	words: Words,
): PathStep[] {
	const { t, lang } = words;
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
						? t("path.stepWaiting", { courses: andList(waitingFor, lang) })
						: t(STEP_LABEL[state]),
				]
			: [];
		if (!entry.required) said.push(t("path.stepOptional"));
		return [
			{
				title: course.title,
				href: `/courses/${course.slug}`,
				description: course.description ?? null,
				state,
				required: entry.required,
				label:
					said.length === 2
						? t("path.stepAnd", { state: said[0] ?? "", optional: said[1] ?? "" })
						: (said[0] ?? ""),
				prices:
					state === "buy"
						? (offers.get(course.id) ?? [])
								.filter((offer) => offer.purchasable && takenHere(offer))
								.map((offer) => priceView(offer, words))
						: null,
			},
		];
	});
}

async function findPathEnrollment(userId: string, pathId: string): Promise<PathEnrollment | null> {
	return (await listPathEnrollments(userId)).find((e) => e.pathId === pathId) ?? null;
}

/**
 * With learning paths off nobody browses them: a path's pages open only for a
 * signed-in user it is required of, or who is enrolled in it (an assignment
 * is no longer open once the path is completed).
 */
async function hiddenPath(context: PageContext, pathId: string): Promise<boolean> {
	const { user, settings } = context.locals;
	if (settings.features.paths) return false;
	if (!user) return true;
	if (await findPathEnrollment(user.userId, pathId)) return false;
	const assignments = await listMyAssignments(user.userId);
	return !openAssignments(assignments).some((a) => a.pathId === pathId);
}

/**
 * GET shows the path. POST enrols the user (after sign-in) in it and its
 * courses; for a path sold as one, it sends them to pay instead, and they
 * come back here enrolled in it and its courses.
 */
export async function pathPage(context: PageContext): Promise<PageResult<PathPage>> {
	const { user } = context.locals;
	const { features } = context.locals.settings;
	const path = await getPublishedPath(context.params.slug ?? "");
	if (!path || (await hiddenPath(context, path.id))) return notFound(context);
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
		const form = await context.request.formData();
		if (form.get("do") === "seats") return buySeats(context, user.userId, here, offers, form);
		if (paidFor && !holding(await findPathEnrollment(user.userId, path.id))) {
			return buy(context, user.userId, here, offers, form);
		}
		await enrolInPath(user.userId, path.id);
		return respond(context.redirect(here, 303));
	}

	// Back from paying: reading the order makes sure of the payment first.
	const orderId = context.url.searchParams.get(ORDER_PARAM);
	const order = user && orderId ? await readOrder(orderId) : null;
	const theirs = order && user && order.userId === user.userId && order.pathId === path.id;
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
	const steps = pathSteps(path, published, enrollment, offers, context.locals);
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
			lang: itemLang(path, null),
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
		courseCount: coursesCount(path, published, context.locals.t),
		sale: saleFor(paidFor, holding(enrollment) !== null, pathOffers, context.locals),
		paid: Boolean(theirs && order?.status === "paid" && holding(enrollment)),
		confirming:
			theirs && order?.status === "pending" && !holding(enrollment)
				? { href: `${here}?${ORDER_PARAM}=${order.id}` }
				: context.url.searchParams.get(REFUSED_PARAM) === "pending" && !holding(enrollment)
					? { href: here }
					: null,
		refused: context.url.searchParams.get(REFUSED_PARAM) === "refused" && !holding(enrollment),
		redeemHref: paidFor && !holding(enrollment) && features.accessCodes ? REDEEM_PAGE : null,
		team: features.accessCodes ? teamSaleOf(pathOffers, context.locals) : null,
		teamRefused: context.url.searchParams.get(REFUSED_PARAM) === "seats",
	});
}

/**
 * Seats of a course or path for a team (`do=seats`): the buyer is enrolled
 * in nothing, so neither what comes before it nor having it themselves
 * matter. Paid, they land on their Seats page.
 */
async function buySeats<T>(
	context: PageContext,
	userId: string,
	here: string,
	offers: Offer[],
	form: FormData,
): Promise<PageResult<T>> {
	const refused = respond<T>(context.redirect(`${here}?${REFUSED_PARAM}=seats#team`, 303));
	const team = context.locals.settings.features.accessCodes
		? teamSaleOf(offers, context.locals)
		: null;
	const seats = Number(form.get("seats"));
	if (!team || !Number.isInteger(seats) || seats < 1 || seats > team.maxSeats) return refused;
	const seatsFor = String(form.get("seatsFor") ?? "")
		.trim()
		.slice(0, 120);
	const checkout = await startCheckout(
		userId,
		team.offerId,
		{
			successUrl: `${context.url.origin}${SEATS_PAGE}?${ORDER_PARAM}={ORDER_ID}`,
			cancelUrl: `${context.url.origin}${here}`,
		},
		{ seats, ...(seatsFor ? { seatsFor } : {}) },
	);
	if ("url" in checkout) return respond(context.redirect(checkout.url, 303));
	console.error(`Seats of ${here} could not be bought: ${JSON.stringify(checkout)}`);
	return refused;
}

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

/** What a certificate page shows of a credential: the same issuer name and share links as its public page. */
interface CertificatePage {
	code: string;
	issuedOn: string;
	issuedBy: string;
	/** The credential's public page: always there, signed badge or not. */
	publicPath: string;
	share: {
		linkedInHref: string;
		downloadHref: string;
		verifyHref: string;
		copyHref: string;
	} | null;
}

/** The public page's address of a credential, from where it is shown. */
function credentialAddress(context: PageContext, code: string): string {
	return new URL(`/credentials/${code}`, context.url).href;
}

function shareLinks(
	context: PageContext,
	credential: { code: string; issuedAt: string; expiresAt?: string | null },
	name: string,
	issuedBy: string,
) {
	return {
		linkedInHref: linkedInUrl({
			name,
			organization: issuedBy,
			issuedAt: credential.issuedAt,
			expiresAt: credential.expiresAt,
			url: credentialAddress(context, credential.code),
			code: credential.code,
		}),
		downloadHref: `/credentials/${credential.code}/open-badge.jwt`,
		verifyHref: BADGE_VERIFIER_URL,
	};
}

async function certificateOf(
	context: PageContext,
	credential: Credential,
	name: string,
): Promise<CertificatePage> {
	// The issuer is the project's name, as on the credential's public page.
	const result = await verify(credential.code).catch(() => null);
	const issuedBy = result?.projectName || context.locals.config.siteName;
	const signed = credential.openBadgeUrl;
	return {
		code: credential.code,
		issuedOn: longDate(credential.issuedAt, context.locals.lang),
		issuedBy,
		publicPath: `/credentials/${credential.code}`,
		share: signed
			? {
					...shareLinks(context, credential, name, issuedBy),
					copyHref: credentialAddress(context, credential.code),
				}
			: null,
	};
}

export interface PathCompletePage {
	path: { title: string; href: string };
	userName: string;
	/** Required courses completed and in total, until the path is completed. */
	progress: LessonState | null;
	/** Null until the path is completed. */
	certificate: CertificatePage | null;
	/** The points the path earned, while the academy has points on; else null. */
	earned: number | null;
}

export async function pathCompletePage(
	context: PageContext,
): Promise<PageResult<PathCompletePage>> {
	const { user } = context.locals;
	const path = await getPublishedPath(context.params.slug ?? "");
	if (!path || (await hiddenPath(context, path.id))) return notFound(context);
	const here = pathHref(path);
	if (!user) return respond(context.redirect(signInUrl(`${here}/complete`)));

	const enrollment = await findPathEnrollment(user.userId, path.id);
	if (!enrollment) return respond(context.redirect(here));
	// No certificate when they are off (lib/settings.ts).
	const credential =
		enrollment.status === "completed" && context.locals.settings.features.certificates
			? await issuePathCredential(enrollment.id)
			: null;
	const { points } = context.locals;
	return page({
		path: { title: path.title, href: here },
		userName: user.name,
		earned: enrollment.status === "completed" && points?.enabled ? points.pointsPerPath : null,
		progress: enrollment.progress
			? { done: enrollment.progress.completed, total: enrollment.progress.total }
			: null,
		certificate: credential ? await certificateOf(context, credential, path.title) : null,
	});
}

// --- A course ---------------------------------------------------------------

/** In the address of a course page a user comes back to after paying: the order. */
const ORDER_PARAM = "order";
/** In the address when a payment could not be started (`refused`) or an earlier one is still on its way (`pending`). */
const REFUSED_PARAM = "buy";
/** In the address when Monopane would not enrol: the courses before this one are not all completed. */
const WAITING_PARAM = "enrol";
const ENROLLED_PARAM = "enrolled";

/** One course to complete before another, as its page lists it. */
export interface CourseBefore {
	title: string;
	href: string;
	/** Completed by the signed-in user; false for a visitor. */
	done: boolean;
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
	/** Its exercises done with one's own agent, for someone enrolled. */
	agent: AgentStep | null;
	/** "Required training. Due 3 March 2026", when the academy requires it of the user. */
	required: string | null;
	/** Where an admin edits this, when one is signed in. Null for everyone else. */
	editHref: string | null;
	course: CourseCard;
	/**
	 * The languages the course can be read in, by name in the page's
	 * language, each a link that makes it the visitor's (`?lang=`); `current`
	 * is the one shown. None when it is in one.
	 */
	languages: { tag: string; name: string; href: string; current: boolean }[];
	/**
	 * Set for a course that is paid for, when the visitor does not have it:
	 * the prices it can be bought at. With none, it is not on sale yet (the
	 * academy has not finished setting up payments).
	 */
	sale: { prices: PriceView[] } | null;
	/**
	 * The published paid learning paths this course comes with, when it is
	 * for sale and has no price of its own: it is bought with one of them.
	 * (Monopane also counts a path still in draft that has a price.)
	 */
	withPaths: { title: string; href: string }[];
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
	/** Its lessons, module by module. None for a course that is one SCORM package. */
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

/** A course's languages as links that choose one (CoursePage's `languages`). */
function languageLinks(
	course: Course,
	{ url, locals }: Pick<PageContext, "url" | "locals">,
): CoursePage["languages"] {
	const tags = courseLanguages(course);
	if (tags.length < 2) return [];
	// The visitor's language when the course is in it, else its own.
	const shown = tags.includes(locals.reading) ? locals.reading : tags[0];
	return tags.map((tag) => ({
		tag,
		name: languageName(tag, locals.lang),
		href: inLanguage(url, tag),
		current: tag === shown,
	}));
}

/**
 * The language a lesson is not yet translated into, by name in the page's
 * language, when the course is published in the visitor's language but the
 * lesson, or one of its activities, is still in the course's own words.
 * Null when there is nothing to say.
 */
function notYetIn(
	course: Course,
	items: object[],
	{ lang, reading }: Pick<App.Locals, "lang" | "reading">,
): string | null {
	if (!courseLanguages(course).slice(1).includes(reading)) return null;
	const behind = items.some((item) => {
		const shown = itemLang(item, null);
		return shown !== null && shown !== reading;
	});
	return behind ? languageName(reading, lang) : null;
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
	const assignmentsRead = assignmentsOf(user?.userId);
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
		if (form.get("do") === "seats") return buySeats(context, user.userId, here, offers, form);
		// Seats for the buyer's own LMS: a dispatch, set up from their Seats page.
		if (form.get("do") === "lms") {
			const lmsRefused = respond<CoursePage>(
				context.redirect(`${here}?${REFUSED_PARAM}=lms#lms`, 303),
			);
			const lms = lmsSaleOf(offers, context.locals);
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
		let started: Awaited<ReturnType<typeof enrol>>;
		try {
			started = await enrol(user.userId, course.id, enrolled);
		} catch (error) {
			// Changed meanwhile: Monopane is the one that decides.
			if (error instanceof PrerequisitesNotMet) return waiting;
			throw error;
		}
		// A course that is one package starts playing at once.
		const [sections, activities] = await Promise.all([
			getOutline(course.id),
			listCourseActivities(course.id),
		]);
		const packages = packageLessons(activities);
		const only = packageCourseLesson(sections, packages);
		if (only) return respond(context.redirect(lessonHref(course, only.id, packages), 303));
		// Already enrolled: the course page. A free course just enrolled in opens at its first open lesson, the enrolment said there (a package just plays).
		if (enrolled) return respond(context.redirect(here, 303));
		const next = (await standing(course, started, context.locals)).nextHref;
		return respond(context.redirect(next ? `${next}?${ENROLLED_PARAM}=1` : here, 303));
	}

	// Back from paying. Reading the order is what makes sure of the payment,
	// so it comes before looking for the enrollment it makes.
	// Without an order to read, the enrollment is read with everything else.
	const orderId = context.url.searchParams.get(ORDER_PARAM);
	const findTheirs = () => (user ? findEnrollment(user.userId, course.id) : Promise.resolve(null));
	const [offers, sections, order, enrolledBefore, before, ratings, activities, paths] =
		await Promise.all([
			offersRead,
			getOutline(course.id),
			user && orderId ? readOrder(orderId) : Promise.resolve(null),
			orderId ? Promise.resolve(null) : findTheirs(),
			coursesBefore(course, user?.userId ?? null),
			courseRatings(),
			listCourseActivities(course.id),
			paidFor ? listPublishedPaths().catch(() => []) : Promise.resolve([]),
		]);
	const theirs = order && user && order.userId === user.userId && order.courseId === course.id;
	// Someone who has just paid finds the course everywhere at once, My
	// learning included, whatever the site remembered a moment ago.
	if (theirs && order.status === "paid") forgetContent();

	const lessons = sections.flatMap((section) => section.lessons);
	const enrollment = orderId ? await findTheirs() : enrolledBefore;
	const [states, openings, agent] = enrollment
		? await Promise.all([
				progressWith(enrollment).then((done) => lessonStates(course.id, sections, done)),
				lessonOpenings(course, sections, enrollment.id),
				agentStep(context.locals, enrollment, course),
			])
		: [new Map<string, LessonState>(), new Map<string, LessonOpening>(), null];
	const next = nextLesson(lessons, states, openings);
	const packages = packageLessons(activities);
	const progress = totals(states);
	const completed = enrollment?.status === "completed";
	const onePackage = packageCourseLesson(sections, packages) !== null;

	return page({
		required: requiredFor(await assignmentsRead, course.id, context.locals),
		course: {
			...courseCard(course, context.locals, enrollment ? { status: enrollment.status } : undefined),
			standing:
				enrollment && onePackage ? packageStanding(completed, progress, context.locals.t) : null,
			rating: ratings.get(course.id) ?? null,
		},
		editHref: context.locals.admin ? `/admin/courses/${course.id}` : null,
		languages: languageLinks(course, context),
		// One package: its only row would be the course's own name again.
		outline: onePackage
			? []
			: outline(course, sections, states, context.locals, undefined, {
					openings,
					packages,
					reading: context.locals.reading,
				}),
		hasLessons: lessons.length > 0,
		signedIn: user !== null,
		enrolled: enrollment !== null,
		completed,
		progress: enrollment ? progress : null,
		nextHref: next ? lessonHref(course, next.id, packages) : null,
		opensNext: next ? null : waitingText(lessons, openings, context.locals),
		agent,
		certificateHref: `${here}/complete`,
		discussionHref: enrollment && discussionOn(course) ? `${here}/discussion` : null,
		sale: saleFor(paidFor, enrollment !== null, offers, context.locals),
		withPaths: paths
			.filter(
				(path) =>
					isPaid(path) &&
					path.courses.some((entry) => entry.courseId === course.id && entry.required),
			)
			.map((path) => ({ title: path.title, href: `/paths/${path.slug}` })),
		team: context.locals.settings.features.accessCodes ? teamSaleOf(offers, context.locals) : null,
		teamRefused: context.url.searchParams.get(REFUSED_PARAM) === "seats",
		lms: lmsSaleOf(offers, context.locals),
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
const REDEEM_REFUSALS: Record<string, MessageKey> = {
	CODE_NOT_FOUND: "redeemPage.notFound",
	CODE_OFF: "redeemPage.off",
	CODE_EXPIRED: "redeemPage.expired",
	CODE_FULL: "redeemPage.full",
	CODE_USED: "redeemPage.used",
	CODE_NOT_FOR_YOU: "redeemPage.notForYou",
	TOO_MANY_ATTEMPTS: "redeemPage.tooMany",
};

/** A refusal by its code, in words, from `refusals`; "That did not work just now" for any other. */
function refusalText(refusals: Record<string, MessageKey>, code: string, t: Translate): string {
	return t(Object.hasOwn(refusals, code) ? (refusals[code] as MessageKey) : "page.failed");
}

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
	if (!code) return page({ code, error: context.locals.t("redeemPage.noCode") });
	const redeemed = await redeemAccessCode(user.userId, code);
	if ("refused" in redeemed) {
		return page({ code, error: refusalText(REDEEM_REFUSALS, redeemed.refused, context.locals.t) });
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
const SEATS_DONE: Record<string, MessageKey> = {
	sent: "seatsPage.sent",
	replaced: "seatsPage.replaced",
};

/** Monopane's refusals, and the page's own, as the buyer reads them. */
const SEATS_REFUSALS: Record<string, MessageKey> = {
	CODE_USED: "seatsPage.used",
	CODE_NOT_FOUND: "seatsPage.notYours",
	CODE_OFF: "seatsPage.off",
	CODE_EXPIRED: "seatsPage.expired",
	CODE_FULL: "seatsPage.full",
	NOT_THE_BUYER: "seatsPage.notTheBuyer",
	TOO_MANY_CODES: "seatsPage.tooManyCodes",
	EMAIL_LIMIT: "seatsPage.emailLimit",
	// A site not hosted by Monopane hands out the link itself.
	LINK_NOT_HOSTED: "seatsPage.linkNotHosted",
	EMAIL_NOT_CONFIGURED: "seatsPage.emailNotConfigured",
	EMAIL_UNAVAILABLE: "seatsPage.emailUnavailable",
	NO_SEAT: "seatsPage.noSeat",
	NO_EMAIL: "seatsPage.noEmail",
	VALIDATION_ERROR: "seatsPage.invalid",
	CODE_NOT_FOR_YOU: "seatsPage.notForYou",
	TOO_MANY_ATTEMPTS: "seatsPage.tooMany",
	PAYMENT_PENDING: "seatsPage.paymentPending",
	SETUP_FAILED: "seatsPage.setupFailed",
	DISPATCH_OFF: "seatsPage.off",
};

/** The prices of a bought code's course or path. */
const offersOfCode = (code: BoughtCode) =>
	code.pathId ? listOffers(code.pathId, "path") : code.courseId ? listOffers(code.courseId) : [];

/** Where a seat is used: this site's redeem page with its code. */
const seatLink = (origin: string, code: string) =>
	`${origin}${REDEEM_PAGE}?code=${encodeURIComponent(code)}`;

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
	words: Words,
): Promise<SeatsPurchase> {
	const { t } = words;
	const [{ seats, users }, offers] = await Promise.all([
		seatsOf(code.id),
		selling ? offersOfCode(code) : Promise.resolve([]),
	]);
	const views = seatViews(
		seats,
		users,
		(text) => seatLink(origin, text),
		(iso) => longDate(iso, words.lang),
		t,
	);
	const count = (state: SeatView["state"]) => views.filter((view) => view.state === state).length;
	const course = courses.find((item) => item.id === code.courseId);
	const path = paths.find((item) => item.id === code.pathId);
	const usable = code.state === "active" || code.state === "full";
	return {
		id: code.id,
		title: course?.title ?? path?.title ?? t("seatsPage.gone"),
		for: code.name,
		summary: t("seatsPage.summary", {
			seats: t("seatsPage.seats", { count: views.length }),
			used: count("used"),
			sent: count("sent"),
			unused: count("unused"),
		}),
		seats: views,
		csvHref: `${SEATS_PAGE}.csv?code=${encodeURIComponent(code.id)}`,
		moreUpTo: usable ? (teamSaleOf(offers, words)?.maxSeats ?? null) : null,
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
	words: Words,
): Promise<LmsPurchase> {
	const { t, lang } = words;
	const [people, offers] = await Promise.all([
		lmsPeopleOf(dispatch.id),
		selling ? listOffers(dispatch.courseId) : Promise.resolve([]),
	]);
	// "1 of 3 seats used", then whether the seats are off or until when.
	const used =
		dispatch.maxUsers === null
			? t("seatsPage.lmsUsed", { count: dispatch.userCount })
			: t("seatsPage.lmsUsedOf", { used: dispatch.userCount, count: dispatch.maxUsers });
	const summary =
		dispatch.state === "off"
			? t("seatsPage.lmsOff", { used })
			: dispatch.expiresAt
				? t(dispatch.state === "expired" ? "seatsPage.lmsEnded" : "seatsPage.lmsUntil", {
						used,
						date: longDate(dispatch.expiresAt, lang),
					})
				: used;
	return {
		id: dispatch.id,
		title: courses.find((item) => item.id === dispatch.courseId)?.title ?? t("seatsPage.gone"),
		for: dispatch.name,
		summary,
		people: lmsPeopleViews(people, t),
		moreUpTo: dispatch.state === "off" ? null : (lmsSaleOf(offers, words)?.maxSeats ?? null),
		setup: setup ? { url: setup.url, until: longDate(setup.expiresAt, lang) } : null,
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
			const lms = lmsSaleOf(await listOffers(dispatch.courseId), context.locals);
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
				const path = used.pathId
					? (await listPublishedPaths()).find((item) => item.id === used.pathId)
					: undefined;
				const href = course ? `/courses/${course.slug}` : path ? pathHref(path) : "/my-learning";
				return respond(context.redirect(href, 303));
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
			if (action === "more" && features.selling && inUse) {
				const team = teamSaleOf(await offersOfCode(code), context.locals);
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
			bought.map((code) =>
				purchaseOf(code, context.url.origin, courses, paths, features.selling, context.locals),
			),
		),
		lms: await Promise.all(
			boughtForLms.map((dispatch) =>
				lmsPurchaseOf(
					dispatch,
					courses,
					features.selling,
					setup?.dispatchId === dispatch.id ? setup : null,
					context.locals,
				),
			),
		),
		confirming:
			order && order.userId === user.userId && order.status === "pending"
				? `${SEATS_PAGE}?${ORDER_PARAM}=${order.id}`
				: null,
		done: Object.hasOwn(SEATS_DONE, asked.get("done") ?? "")
			? context.locals.t(SEATS_DONE[asked.get("done") ?? ""] as MessageKey)
			: null,
		// A set-up link made on a page that said a try before failed: the new one stands alone.
		error: errorKey && !setup ? refusalText(SEATS_REFUSALS, errorKey, context.locals.t) : null,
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
	const views = seatViews(
		seats,
		users,
		(text) => seatLink(context.url.origin, text),
		(iso) => longDate(iso, context.locals.lang),
		context.locals.t,
	);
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

/**
 * A file the signed-in person handed in: a redirect to the five-minute
 * address Monopane gives for it, asked for their own enrollment, so another
 * person's file is not found. Nothing is kept on this site.
 */
export async function handInFile(context: PageContext): Promise<Response> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	const enrollment = user && course ? await findEnrollment(user.userId, course.id) : null;
	const url = enrollment
		? await handInFileUrl(
				enrollment.id,
				context.params.handInId ?? "",
				context.params.fileId ?? "",
			).catch(() => null)
		: null;
	if (!url) return new Response("Not found", { status: 404 });
	return new Response(null, {
		status: 302,
		headers: { Location: url, "Cache-Control": "no-store" },
	});
}

// --- A lesson ---------------------------------------------------------------

interface ActivityBase {
	id: string;
	title: string;
	done: boolean;
	/** The language of its words: its `contentLanguage`, null when Monopane does not say (then the course's). */
	lang: string | null;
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
	/** Opened and left part-way: the button says Resume. */
	started: boolean;
	/** The page that plays it (playPage); null in a preview, where nobody is enrolled. */
	playHref: string | null;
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
	/** Whether the button that checks it is shown. */
	canCheck: boolean;
	/** The hints opened in this run, as safe HTML, of how many. */
	hints: string[];
	hintCount: number;
}

export interface LabView extends ActivityBase {
	type: "lab";
	description: string | null;
	/** A lab checked step by step; empty for any other. */
	steps: LabStepView[];
	/** "2 of 3 steps passed", or null for a lab with no steps. */
	summary: string | null;
	/** It opens at a lab provider, in a new window. */
	opens: boolean;
	/** An embedded lab's frame. */
	embed: LabEmbed | null;
	/** Why the lab cannot be shown, in words for the user. */
	problem: string | null;
	/** The run of a lab that makes a place, has hints or is an exam; null for any other. */
	run: LabRunView | null;
}

/** What is read of a lab checked step by step. */
interface LabState {
	checks: { steps: LabStepStanding[]; completed: boolean } | null;
	place: LabPlace | null;
	/** The course is over: no run is started in it. */
	closed: boolean;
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

export interface HandInView extends ActivityBase {
	type: "hand_in";
	/** The instructions, as safe HTML. */
	html: string;
	/** What may be handed in. */
	allows: { text: boolean; files: boolean };
	accept: string;
	/** The state in words for the header: "Not handed in", "Waiting to be graded" ... */
	state: string;
	/** The newest hand-in, and the ones before it, newest first. */
	latest: HandInEntry | null;
	earlier: HandInEntry[];
	/** The form is shown: nothing handed in yet, work waiting (handing in replaces it), or not passed. */
	open: boolean;
	/** Why handing in just now did not go through, or why the work cannot be read. Plain text. */
	problem: string | null;
	/** Why handing in just now was refused, shown beside the answer field. Plain text. */
	refusal: string | null;
	/** What fills the box: what was typed before a refusal, or the last answer after a grade that did not pass. */
	typed: string;
	/** What to know before handing in: that AI suggests scores to whoever grades it. Null when it does not. */
	aiNote: string | null;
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

export interface RolePlayView extends ActivityBase {
	type: "role_play";
	/** The situation, as safe HTML. */
	html: string;
	/** What the person reads and the conversation; null when it could not be read. */
	talk: RolePlayTalk | null;
	/** Why it cannot be done now, in words for the user. */
	problem: string | null;
}

export interface ObservationView extends ActivityBase {
	type: "observation";
	/** What to do, and what the assessor watches, as safe HTML. */
	html: string;
	/** What it is judged by, each criterion's name. */
	criteria: string[];
	/** The state in words for the header. */
	state: string;
	latest: ObservationEntry | null;
	earlier: ObservationEntry[];
	assessors: { id: string; name: string }[];
	/** The form to ask someone is shown. */
	open: boolean;
	/** Why asking did not go through, or why the requests cannot be read. Plain text. */
	problem: string | null;
}

export interface TaughtSessionView extends ActivityBase {
	type: "taught_session";
	subject: string;
	/** About how long it takes: "15 min". */
	duration: string;
	/** Its sections, and how far the person is. */
	steps: SessionSteps;
	/** Under way: the button says Resume. */
	started: boolean;
	/** The page it is taken on (sessionPage); null in a preview, where nobody is enrolled. */
	href: string | null;
}

type SessionSteps = { label: string; hint?: string; done: boolean; current?: boolean }[];

export type ActivityView =
	| ObservationView
	| RolePlayView
	| TaughtSessionView
	| ProviderView
	| ReadingView
	| LinkView
	| EmbedView
	| VideoView
	| QuizView
	| ScormView
	| LabView
	| PracticeView
	| HandInView
	| AcknowledgementView
	| LiveSessionView;

/** Why a provider's course did not open, as the lesson page says it. */
interface ProviderProblem {
	kind: "withdrawn" | "not-connected" | "refused" | "unavailable";
	text: string;
}

const PROVIDER_PROBLEMS: Record<ProviderProblem["kind"], MessageKey> = {
	withdrawn: "lessonPage.providerWithdrawn",
	"not-connected": "lessonPage.providerNotConnected",
	refused: "lessonPage.providerRefused",
	unavailable: "lessonPage.providerUnavailable",
};

function providerProblem(kind: string | null, t: Translate): ProviderProblem | null {
	if (!kind || !Object.hasOwn(PROVIDER_PROBLEMS, kind)) return null;
	const known = kind as ProviderProblem["kind"];
	return { kind: known, text: t(PROVIDER_PROBLEMS[known]) };
}

/** The kinds of activity a user marks done themselves, with "Mark as done". */
const SELF_REPORTED = new Set(["reading", "external_link", "video", "embed"]);

/** A practice task's start link and latest result (undefined: it could not be read). */
interface PracticeState {
	startHref: string | null;
	result: AssessmentResult | null | undefined;
}

/** What a form of a lab's run asks for, by its `do`. */
const LAB_FORMS: Record<string, LabWork | undefined> = {
	"lab-start": "start",
	"lab-reset": "reset",
	"lab-end": "end",
	"lab-hint": "hint",
};

/** What was pressed in a lab did nothing: on which step ("" for the lab itself), and why. */
interface CheckRefused {
	activityId: string;
	stepId: string;
	text: string;
}

export interface LessonPage {
	/** The lesson's exercises done with one's own agent. */
	agent: AgentStep | null;
	/** As on the course page. */
	required: string | null;
	/** Where an admin edits this, when one is signed in. Null for everyone else. */
	editHref: string | null;
	/** `lang`: the language of the course's title as read, for its `lang`, or null. */
	course: { title: string; href: string; lang: string | null };
	lesson: {
		title: string;
		description: string | null;
		/** What the lesson teaches. */
		objectives: string[];
		/** "12 min", or null when the lesson does not say. */
		duration: string | null;
		/** The language of its title, description and objectives, or null. */
		lang: string | null;
	};
	/**
	 * The visitor reads the course in a language it is published in, and
	 * this lesson (or one of its activities) is not translated into it yet:
	 * that language, by name in the page's language. Null otherwise.
	 */
	notYetIn: string | null;
	/** The user has just enrolled in the course: a toast says so. */
	justEnrolled: boolean;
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
	words: Words,
	record: Progress | undefined,
	graded: { activityId: string; submission: Submission } | null,
	given: Map<string, string[]>,
	quizzes: Map<string, { attempt: QuizAttempt } | QuizRefusal>,
	stale: string | null,
	labs: Map<string, LabState>,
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
	/** Each hand-in activity's hand-ins, newest first (undefined: unread); a refusal just now. */
	handIns: { lists: Map<string, HandIn[] | undefined>; problem: HandInProblem | null } = {
		lists: new Map(),
		problem: null,
	},
	/** Each role-play activity's conversations (undefined: unread); a refusal just now. */
	rolePlays: { lists: Map<string, RolePlays | undefined>; problem: RolePlayProblem | null } = {
		lists: new Map(),
		problem: null,
	},
	/** Each watched activity's requests (undefined: unread); a refusal just now. */
	observations: {
		lists: Map<string, Observations | undefined>;
		problem: ObservationProblem | null;
	} = { lists: new Map(), problem: null },
	/** Each taught session activity's session to show (null: none yet, or unread). */
	sessions: Map<string, TaughtSession | null> = new Map(),
): ActivityView | null {
	const config = activity.config ?? {};
	const base = {
		id: activity.id,
		title: activity.title,
		done: isDone(record),
		lang: itemLang(activity, null),
	};
	const text = (value: unknown) => (typeof value === "string" ? value : null);
	const { t, lang } = words;

	if (activity.type === "reading") {
		return {
			...base,
			type: "reading",
			html: renderText(text(config.content) ?? "", t),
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
	if (activity.type === "embed") {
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
				typeof config.durationSeconds === "number"
					? formatSeconds(config.durationSeconds, t)
					: null,
			description: text(config.description),
			transcriptHtml: transcript ? renderText(transcript, t) : null,
			captions: captionsOf(config, lang),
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
					? { reason: "cooldown" as const, text: waitText(state.retryAt, new Date(), t) }
					: state.problem === "exhausted"
						? { reason: "exhausted" as const, text: exhaustedText(state.maxAttempts, t) }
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
					explanation: result?.explanation ? renderText(result.explanation, t) : null,
				};
			}),
			status: base.done ? "passed" : failedBefore ? "failed" : "unattempted",
			result: submission
				? {
						passed: submission.passed,
						score: percent(submission.score, lang),
						needed: percent(passingThreshold(config), lang),
						hint: !open
							? null
							: pooled
								? t("lessonPage.quizNewQuestions")
								: t("lessonPage.quizChangeAnswers"),
					}
				: null,
			bestScore: record?.bestScore != null ? percent(record.bestScore, lang) : null,
			// Shown with a result, or to be answered; not while the user must wait.
			showForm: shown.length > 0 && (submission !== null || (!base.done && blocked === null)),
			canSubmit,
			submitLabel:
				failedBefore || submission ? t("lessonPage.quizSubmitAgain") : t("lessonPage.quizSubmit"),
			attemptId: canSubmit && attempt ? attempt.id : null,
			attempts: canSubmit && attempt ? attemptsText(attempt, t) : null,
			blocked,
			retry: open && pooled && submission !== null,
			notice:
				stale === activity.id
					? t("lessonPage.quizStale")
					: preview && drawsQuestions(config)
						? t("lessonPage.quizPool")
						: null,
		};
	}
	if (activity.type === "provider") {
		const name = config.provider === "go1" ? "Go1" : t("lessonPage.theProvider");
		const refusal = providerProblems.get(activity.id) ?? null;
		return {
			...base,
			type: "provider",
			provider: name,
			startable: !preview && refusal?.kind !== "withdrawn",
			problem: preview
				? t("lessonPage.providerPreview", { provider: name })
				: (refusal?.text ?? null),
		};
	}
	if (activity.type === "scorm") {
		return {
			...base,
			type: "scorm",
			description: text(config.description),
			started: record !== undefined && record.status !== "not_started",
			playHref: preview ? null : `${live.here}/play/${activity.id}`,
		};
	}
	if (activity.type === "lab") {
		const description = text(config.description);
		if (opensAtProvider(config)) {
			return {
				...base,
				type: "lab",
				description,
				steps: [],
				summary: null,
				opens: true,
				embed: null,
				problem: providerProblems.has(activity.id) ? t("lessonPage.labUnavailable") : null,
				run: null,
			};
		}
		if (isEmbeddedLab(config)) {
			const embed = labEmbed(config);
			return {
				...base,
				type: "lab",
				description,
				steps: [],
				summary: null,
				opens: false,
				embed,
				problem: embed ? null : t("lessonPage.labUnavailable"),
				run: null,
			};
		}
		if (isUnknownLab(config)) {
			return {
				...base,
				type: "lab",
				description,
				steps: [],
				summary: null,
				opens: false,
				embed: null,
				problem: t("lessonPage.labNotHere"),
				run: null,
			};
		}
		const state = labs.get(activity.id);
		const place = state?.place ?? null;
		const inRuns = doneInRuns(config, place);
		// Whether it makes a place is in `place` alone, so without it nothing is known.
		const unread = !preview && !(place && (inRuns || state?.checks));
		const said = refused?.activityId === activity.id ? refused : null;
		const run =
			inRuns && !unread
				? labRunView(config, place, words, {
						problem: said && !said.stepId ? said.text : null,
						closed: state?.closed,
					})
				: null;
		const exam = run?.exam ?? false;
		const standings = inRuns
			? exam || place?.run?.mode === "exam"
				? []
				: (place?.run?.steps ?? [])
			: (state?.checks?.steps ?? []);
		const byStep = new Map(standings.map((step) => [step.stepId, step]));
		// What an exam asks is shown while it is taken, and no step's state then or after.
		const shown = preview || (inRuns ? run && (!exam || run.phase === "ready") : true);
		const steps = (shown ? labSteps(config) : []).map((step): LabStepView => {
			const found = byStep.get(step.id);
			const hints = found && "hints" in found ? (found.hints as string[]) : [];
			return {
				id: step.id,
				title: step.title,
				html: renderText(step.instructions, t),
				status: found?.status ?? "not_checked",
				label: stepLabel(found, t),
				message: stepMessage(found, t, run?.canReset),
				locked: found?.locked ?? false,
				problem: said?.stepId === step.id ? said.text : null,
				canCheck: !run || (!exam && run.phase === "ready"),
				hints: hints.map((hint) => renderText(hint, t)),
				hintCount: exam ? 0 : step.hintCount,
			};
		});
		const passed = steps.filter((step) => step.status === "passed").length;
		return {
			...base,
			// Done when Monopane says so: its progress, or every step passed just now.
			done: base.done || state?.checks?.completed === true || place?.exam?.passed === true,
			type: "lab",
			description,
			steps,
			summary: exam || unread ? null : t("lessonPage.labPassed", { passed, count: steps.length }),
			opens: false,
			embed: null,
			problem: unread ? t("lessonPage.labUnread") : null,
			run,
		};
	}
	if (activity.type === "practice") {
		const state = practices.get(activity.id);
		const result = state?.result ? resultView(state.result, words) : null;
		return {
			...base,
			// Done when Monopane says so: its progress, or a passed result.
			done: base.done || result?.passed === true,
			type: "practice",
			description: text(config.description),
			startHref: state?.startHref ?? null,
			result,
			summary: result ? t("lessonPage.practiceAttempt", { attempt: result.attempt }) : null,
			problem: preview
				? t("lessonPage.practicePreview")
				: !state?.startHref
					? t("lessonPage.practiceUnavailable")
					: state.result === undefined
						? t("lessonPage.practiceUnread")
						: null,
		};
	}
	// Work a person at the academy grades.
	if (activity.type === "hand_in") {
		const list = handIns.lists.get(activity.id);
		const maxScore = maxScoreOf(config);
		// Two hand-ins made in one second list in either order: the one handed in
		// last is the one not replaced, so it leads.
		const current = (list ?? []).findIndex((item) => item.status !== "replaced");
		const ordered = list ? [...list] : [];
		if (current > 0) ordered.unshift(...ordered.splice(current, 1));
		const [latest, ...earlier] = ordered.map((item) =>
			handInEntry(item, maxScore, live.here, words, passMarkOf(config)),
		);
		const passed = latest?.status === "passed";
		const refused = handIns.problem?.activityId === activity.id ? handIns.problem : null;
		return {
			...base,
			done: base.done || passed,
			type: "hand_in",
			html: renderText(text(config.instructions) ?? "", t),
			allows: handInAllows(config),
			accept: HAND_IN_ACCEPT,
			state: latest ? latest.state : t("handIn.notHandedIn"),
			latest: latest ?? null,
			earlier,
			// In a preview the form is drawn and sends nothing, as a quiz's.
			open: !passed && (preview || list !== undefined),
			// A refusal shows beside the answer field; with no form to show it in, it is the box above.
			problem: preview
				? t("handIn.preview")
				: list === undefined
					? (refused?.text ?? t("handIn.unread"))
					: passed
						? (refused?.text ?? null)
						: null,
			refusal: refused?.text ?? null,
			// After a refusal, what was typed; after a grade that did not pass, the last answer to revise.
			typed: refused?.typed ?? (latest?.status === "not_passed" ? (latest.text ?? "") : ""),
			aiNote:
				config.aiSuggestions === true && config.purpose !== "practice"
					? t("handIn.aiBefore")
					: null,
		};
	}
	// Work someone watches and signs by a link.
	if ((activity.type as string) === "observation") {
		const read = observations.lists.get(activity.id);
		const standing = observationStanding(read, words, base.done);
		const refused = observations.problem?.activityId === activity.id ? observations.problem : null;
		const guide = (activity as { scoringGuide?: { criteria: { label: string }[] } }).scoringGuide;
		return {
			...base,
			...standing,
			type: "observation",
			html: renderText(text(config.instructions) ?? "", t),
			criteria: (guide?.criteria ?? []).map(({ label }) => label),
			state: standing.latest?.state ?? t("watched.notAsked"),
			problem: preview
				? t("watched.preview")
				: (refused?.text ?? (read ? null : t("watched.unread"))),
		};
	}
	if ((activity.type as string) === "role_play") {
		const read = rolePlays.lists.get(activity.id);
		const refused = rolePlays.problem?.activityId === activity.id ? rolePlays.problem : null;
		return {
			...base,
			type: "role_play",
			html: renderText(text(config.situation) ?? "", t),
			talk:
				read || preview
					? rolePlayTalk(config, read ? latestOf(read) : null, read?.available ?? true, refused, t)
					: null,
			problem: preview ? t("rolePlay.preview") : read ? null : t("rolePlay.unread"),
		};
	}
	if ((activity.type as string) === "taught_session") {
		const latest = sessions.get(activity.id) ?? null;
		const talk = sessionTalk(config, latest, true, null, t);
		return {
			...base,
			type: "taught_session",
			subject: text(config.subject) ?? "",
			duration: formatMinutes(Number(config.minutes ?? 15), t),
			steps: sessionSteps(talk),
			started: latest?.status === "open",
			href: preview ? null : `${live.here}/session/${activity.id}`,
		};
	}
	// Required training.
	if (activity.type === "acknowledgement") {
		const description = text(config.description);
		const confirmedAt = acknowledgements.confirmed.get(activity.id) ?? null;
		return {
			...base,
			type: "acknowledgement",
			html: description ? renderText(description, t) : null,
			statement: text(config.statement) ?? "",
			confirmLabel: text(config.confirmLabel) ?? t("lessonPage.ackConfirm"),
			confirmed: base.done
				? confirmedAt
					? t("lessonPage.ackConfirmedOn", { date: longDate(confirmedAt, lang) })
					: t("lessonPage.ackConfirmed")
				: null,
			notice: acknowledgements.changed === activity.id ? t("lessonPage.ackChanged") : null,
		};
	}
	// Done once the academy marks the person attended.
	if (activity.type === "live_session") {
		return liveSessionView(
			base,
			config,
			live.states.get(activity.id),
			live.here,
			live.refused?.activityId === activity.id ? live.refused.text : null,
			new Date(),
			words,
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
	const assignmentsRead = assignmentsOf(user?.userId);

	// The outline and the user's enrollment are read at once, and with them
	// the lesson's and the course's activities, for the page to find kept
	// below. For an address that is no lesson's that read fails and is caught;
	// the page answers not found from the outline. The tutor's read needs
	// only the user, so it goes with them, unless a form may change it.
	const lessonId = context.params.lessonId ?? "";
	const get = context.request.method !== "POST";
	const tutorPlace = { courseId: course.id, lessonId };
	const [sections, enrolled, tutorShown] = await Promise.all([
		getOutline(course.id),
		user ? findEnrollment(user.userId, course.id) : Promise.resolve(null),
		user && get
			? tutorView(user.userId, context.url, null, tutorPlace, context.locals.t).catch(() => null)
			: null,
		user && /^\w+$/.test(lessonId)
			? listLessonActivities(course.id, lessonId).catch(() => null)
			: null,
		user ? listCourseActivities(course.id).catch(() => null) : null,
	]);
	const lessons = sections.flatMap((section) => section.lessons);
	const index = lessons.findIndex((item) => item.id === lessonId);
	const lesson = lessons[index];
	if (!lesson) return notFound(context);
	const here = `${coursePath}/${lesson.id}`;

	// Lessons are for enrolled users.
	if (!user) return respond(context.redirect(signInUrl(here)));
	if (!enrolled) return respond(context.redirect(coursePath));
	let enrollment = enrolled;

	// What the page needs for each activity of its own kind, read at once:
	// where each lab checked step by step stands, each practice task's latest result, live sessions and work handed in.
	const enrollmentId = enrollment.id;
	const activities = await listLessonActivities(course.id, lesson.id);
	const ofType = (type: string) => activities.filter((activity) => activity.type === type);
	const ofKinds = () =>
		Promise.all([
			Promise.all(
				ofType("lab")
					.filter(
						({ config }) =>
							!isEmbeddedLab(config) && !opensAtProvider(config) && !isUnknownLab(config),
					)
					.map(async ({ id }) => {
						const [checks, place] = await Promise.all([
							labStanding(enrollmentId, id).catch(() => null),
							labPlace(enrollmentId, id).catch(() => null),
						]);
						return [id, { checks, place, closed: enrollment.status !== "active" }] as const;
					}),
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
			liveSessionStates(
				course.id,
				lesson.id,
				ofType("live_session").map((activity) => activity.id),
				enrollmentId,
			),
			Promise.all(
				ofType("hand_in").map(
					async (activity) =>
						[
							activity.id,
							await listHandIns(enrollmentId, activity.id).catch(() => undefined),
						] as const,
				),
			),
			Promise.all(
				ofType("role_play").map(
					async (activity) =>
						[
							activity.id,
							await listRolePlays(enrollmentId, activity.id).catch(() => undefined),
						] as const,
				),
			),
			Promise.all(
				ofType("observation").map(
					async (activity) =>
						[
							activity.id,
							await listObservations(enrollmentId, activity.id).catch(() => undefined),
						] as const,
				),
			),
			Promise.all(
				ofType("taught_session").map(async (activity) => {
					const read = await listTaughtSessions(enrollmentId, activity.id).catch(() => undefined);
					return [activity.id, read ? latestSession(read) : null] as const;
				}),
			),
		]);
	// Progress: what came with the enrollment, unless something may have changed
	// it since: a form, or a provider's course, where what the user did is read
	// back first (they come back to this page from its player).
	const syncedProgress = async () => {
		const provided = ofType("provider");
		if (get && provided.length === 0) return progressWith(enrolled);
		await Promise.all(
			provided.map((activity) =>
				syncProviderProgress(enrollmentId, activity.id).catch(() => undefined),
			),
		);
		return progressByActivity(enrollmentId);
	};
	// The lesson's part of the course's discussion, when the course has one.
	const discussion = async () =>
		discussionOn(course)
			? readDiscussion(enrollmentId, { lessonId: lesson.id }).catch(() => null)
			: null;

	// A lesson not open yet for the user shows when it opens, and no
	// activities. A form sent to it does nothing; Monopane refuses the work too.
	// On a GET the reads that wait for nothing else go with the openings:
	// progress, the discussion and, in a course that holds nothing back (so
	// the lesson is open), the reads per kind. A form's reads follow its write.
	// A provider's course in a lesson that may not be open is synced only once
	// it is known to be.
	const held = holdsLessonsBack(course, sections);
	const syncLater = held && ofType("provider").length > 0;
	const [openings, agent, together] = await Promise.all([
		lessonOpenings(course, sections, enrollmentId),
		get ? agentStep(context.locals, enrolled, course, lesson.id) : null,
		get
			? Promise.all([syncLater ? null : syncedProgress(), held ? null : ofKinds(), discussion()])
			: null,
	]);
	const opens = opensText(openings.get(lesson.id), lessons, context.locals);
	if (opens) {
		if (context.request.method === "POST") return respond(context.redirect(here, 303));
		const progress = together?.[0] ?? (await progressWith(enrolled));
		const states = await lessonStates(course.id, sections, progress);
		// The way on: the first open lesson with something left to do.
		const next = nextLesson(lessons, states, openings);
		const link = (item: Lesson | undefined) =>
			item ? { title: item.title, href: `${coursePath}/${item.id}` } : null;
		return page({
			required: requiredFor(await assignmentsRead, course.id, context.locals),
			course: { title: course.title, href: coursePath, lang: courseLang(course) },
			lesson: {
				title: lesson.title,
				description: lesson.description ?? null,
				objectives: objectivesOf(lesson),
				duration: lessonDuration(lesson, context.locals.t),
				lang: itemLang(lesson, courseLang(course)),
			},
			notYetIn: notYetIn(course, [lesson], context.locals),
			justEnrolled: false,
			editHref: context.locals.admin ? `/admin/courses/${course.id}/lessons/${lesson.id}` : null,
			action: here,
			outline: outline(course, sections, states, context.locals, lesson.id, { openings }),
			locked: { opens, next: next && next.id !== lesson.id ? link(next) : null },
			activities: [],
			agent: null,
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

	let graded: { activityId: string; submission: Submission } | null = null;
	let stale: string | null = null;
	let refused: CheckRefused | null = null;
	let changedStatement: string | null = null;
	const given = new Map<string, string[]>();
	let discussionProblem: { error: string; typed: DiscussionView["typed"] } | null = null;
	let tutorProblem: TutorProblem | null = null;
	let liveRefused: { activityId: string; text: string } | null = null;
	let rolePlayProblem: RolePlayProblem | null = null;
	let observationProblem: ObservationProblem | null = null;
	// Files over the hand-in's limit are refused before the form is read, so
	// this server never holds them: the form names its activity in its address.
	const oversize = context.request.method === "POST" && handInFormTooLarge(context.request);
	let handInProblem: HandInProblem | null = oversize
		? {
				activityId: context.url.searchParams.get("hand-in") ?? "",
				text: context.locals.t("handIn.tooLargeTogether", { total: HAND_IN_TOTAL_MB }),
				typed: "",
			}
		: null;

	const form =
		context.request.method === "POST" && !oversize ? await context.request.formData() : null;
	if (form && isDiscussionForm(form)) {
		if (!discussionOn(course)) return notFound(context);
		const done = await discussionAction(
			enrollment.id,
			form,
			context.url,
			lesson.id,
			context.locals.t,
		);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		discussionProblem = done;
	} else if (form && isLiveSessionForm(form)) {
		// Registering, the waiting list, changing session or cancelling a place.
		const activityId = String(form.get("activityId") ?? "");
		const activity = activities.find((item) => item.id === activityId);
		if ((activity?.type as string) !== "live_session") return notFound(context);
		const refused = await liveSessionAction(enrollment.id, form, context.locals.t);
		if (!refused) {
			const done = form.get("do") === "live-cancel" ? "live-cancelled" : "live-registered";
			return respond(context.redirect(`${here}?done=${done}:${activityId}#${activityId}`, 303));
		}
		liveRefused = { activityId, text: refused };
	} else if (form?.get("do") === "tutor-suggest") {
		// Asked for by the panel's script once the page is shown.
		return respond(Response.json(await tutorOffers(user.userId, tutorPlace, context.locals.t)));
	} else if (form && isTutorForm(form)) {
		const { url, locals, request } = context;
		const done = await tutorAction(user.userId, form, url, tutorPlace, locals.t, request);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		if ("response" in done) return respond(done.response);
		tutorProblem = done;
	} else if (form && isRolePlayForm(form)) {
		const activity = ofType("role_play").find((item) => item.id === form.get("activityId"));
		if (!activity) return notFound(context);
		const { locals, request } = context;
		const next = `${here}#${activity.id}`;
		const done = await rolePlayAction(enrollment.id, activity, form, next, locals.t, request);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		if ("response" in done) return respond(done.response);
		rolePlayProblem = done;
	} else if (form) {
		const activity = activities.find((item) => item.id === form.get("activityId"));
		if (!activity) return notFound(context);

		if (activity.type === "quiz") {
			const answers = answersFromForm(readQuestions(activity.config ?? {}), form);
			for (const answer of answers) {
				given.set(answer.questionId, quizGiven(answer));
			}
			const attemptId = form.get("attemptId");
			const sent = await submitQuiz(
				enrollment.id,
				activity.id,
				answers,
				typeof attemptId === "string" && attemptId ? attemptId : null,
				itemLang(activity, null),
			);
			if ("submission" in sent) {
				graded = { activityId: activity.id, submission: sent.submission };
				enrollment = await readEnrollment(enrollment.id);
			} else if (sent.problem === "stale") {
				stale = activity.id;
			}
			// A wait or no attempt left shows on the quiz as it is drawn below.
		} else if (activity.type === "lab" && !opensAtProvider(activity.config)) {
			// "Check my work": Monopane asks the project's backend, and the page
			// shows what it said. Nothing here can mark a lab done.
			const stepId = String(form.get("stepId") ?? "");
			const runId = String(form.get("runId") ?? "");
			const work = LAB_FORMS[String(form.get("do"))];
			if (!work && !stepId) return notFound(context);
			const { t, lang } = context.locals;
			let text: string | null = null;
			if (work) {
				// Starting a run, putting its place back, ending it, or a hint.
				const refusal = await workLab(work, enrollment.id, activity.id, { runId, stepId });
				if (refusal) {
					text = refusal.retryAfter
						? t("labRun.tooOften", { time: timeText(refusal.retryAfter, lang) })
						: t("labRun.cannotNow");
				}
			} else {
				const run = await runLabCheck(enrollment.id, activity.id, stepId, runId || undefined);
				if (!run.ran) text = checkProblemText(run, t);
			}
			if (text === null) return respond(context.redirect(`${here}#${activity.id}`, 303));
			refused = { activityId: activity.id, stepId, text };
		} else if (activity.type === "provider" || activity.type === "lab") {
			// "Start the course" or "Open the lab": a link to the provider that works
			// once, asked for now. The form opens in a new window, which goes on
			// there, or back to the lesson saying why it did not open.
			const launched = await launchAtProvider(enrollment.id, activity.id);
			if ("url" in launched) return respond(context.redirect(launched.url, 303));
			// What the provider said is logged: words in the address could be anyone's.
			if (launched.message) console.warn("The provider refused a launch:", launched.message);
			const query = new URLSearchParams({ problem: launched.problem, activity: activity.id });
			return respond(context.redirect(`${here}?${query}#${activity.id}`, 303));
		} else if (activity.type === "hand_in") {
			// Each file is sent to Monopane from here, then the work is handed in.
			handInProblem = await handInFromForm(enrollment.id, activity, form, context.locals);
			if (!handInProblem) return respond(context.redirect(`${here}#${activity.id}`, 303));
		} else if ((activity.type as string) === "observation") {
			// Asking an assessor, who is emailed the link, or taking that back.
			const { locals } = context;
			observationProblem = await observationFromForm(enrollment.id, activity.id, form, locals);
			if (!observationProblem) return respond(context.redirect(`${here}#${activity.id}`, 303));
		} else if (activity.type === "acknowledgement") {
			// The statement as the page showed it: Monopane records it if it is
			// still the activity's, and says so if it changed meanwhile.
			const statement = form.get("statement");
			if (typeof statement !== "string") return notFound(context);
			const shown = itemLang(activity, null);
			if ((await acknowledge(enrollment.id, activity.id, statement, shown)) === "done") {
				return respond(context.redirect(`${here}#${activity.id}`, 303));
			}
			changedStatement = activity.id;
		} else {
			// Only what the user says they have done is marked done here. A SCORM
			// package says itself when it is done, and a practice task is done
			// when the project's backend reports a passed result: this site's
			// key could mark either done, so nothing here may.
			if (SELF_REPORTED.has(activity.type)) {
				await completeActivity(enrollment.id, activity.id);
			}
			return respond(context.redirect(`${here}#${activity.id}`, 303));
		}
	}

	const [kinds, progress] = await Promise.all([
		together?.[1] ?? ofKinds(),
		together?.[0] ?? syncedProgress(),
	]);
	const [labList, resultList, liveStates, handInList, rolePlayList, observationList, sessionList] =
		kinds;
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
	context.locals.frameOrigins = embeds;

	const asked = context.url.searchParams;
	const providerProblems = new Map<string, ProviderProblem>();
	const failed = providerProblem(asked.get("problem"), context.locals.t);
	const failedActivity = asked.get("activity");
	if (failed && failedActivity) providerProblems.set(failedActivity, failed);

	// Then, at once: how far the user is through each lesson; an attempt at
	// each quiz not passed yet (its questions, or why it cannot be taken now;
	// asking again hands back the open attempt); when each acknowledgement
	// confirmed already was confirmed; and, after a form, the tutor (while the
	// academy has it on) and the discussion.
	const [states, quizList, confirmedList, openingsNow, tutor, read] = await Promise.all([
		lessonStates(course.id, sections, progress),
		Promise.all(
			activities
				.filter((activity) => activity.type === "quiz" && !isDone(progress.get(activity.id)))
				.map(
					async (activity) =>
						[
							activity.id,
							await startQuizAttempt(enrollmentId, activity.id, itemLang(activity, null)).catch(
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
		get
			? tutorShown
			: tutorView(user.userId, context.url, tutorProblem, tutorPlace, context.locals.t).catch(
					() => null,
				),
		together ? together[2] : discussion(),
	]);
	const quizzes = new Map(quizList);
	const confirmed = new Map(confirmedList);
	const link = (item: Lesson | undefined) =>
		item ? { title: item.title, href: `${coursePath}/${item.id}` } : null;

	return page({
		required: requiredFor(await assignmentsRead, course.id, context.locals),
		course: { title: course.title, href: coursePath, lang: courseLang(course) },
		lesson: {
			title: lesson.title,
			description: lesson.description ?? null,
			objectives: objectivesOf(lesson),
			duration: lessonDuration(lesson, context.locals.t),
			lang: itemLang(lesson, courseLang(course)),
		},
		notYetIn: notYetIn(course, [lesson, ...activities], context.locals),
		justEnrolled: context.url.searchParams.get(ENROLLED_PARAM) === "1",
		editHref: context.locals.admin ? `/admin/courses/${course.id}/lessons/${lesson.id}` : null,
		action: here,
		outline: outline(course, sections, states, context.locals, lesson.id, {
			openings: openingsNow,
		}),
		locked: null,
		activities: activities
			.map((activity) =>
				activityView(
					activity,
					context.locals,
					progress.get(activity.id),
					graded,
					given,
					quizzes,
					stale,
					labs,
					refused,
					practices,
					{ confirmed, changed: changedStatement },
					false,
					providerProblems,
					{ states: liveStates, here, refused: liveRefused },
					{ lists: new Map(handInList), problem: handInProblem },
					{ lists: new Map(rolePlayList), problem: rolePlayProblem },
					{ lists: new Map(observationList), problem: observationProblem },
					new Map(sessionList),
				),
			)
			.filter((view) => view !== null),
		agent: get ? agent : await agentStep(context.locals, enrolled, course, lesson.id),
		courseCompleted: enrollment.status === "completed",
		certificateHref: `${coursePath}/complete`,
		discussion: read
			? discussionView(read, context.url, discussionProblem ?? {}, context.locals)
			: null,
		discussionHref: read ? `${coursePath}/discussion` : null,
		tutor,
		previous: link(lessons[index - 1]),
		following: link(lessons[index + 1]),
	});
}

// --- Playing a SCORM package --------------------------------------------------

export interface PlayPage {
	title: string;
	/** The language of the title, or null. */
	lang: string | null;
	/** To the lesson when it holds more than the package, else to the course. */
	back: { href: string; to: "course" | "lesson" };
	/** The player's address at Monopane; null when it cannot play. */
	player: string | null;
	/** Why it cannot play, in words for the user. */
	problem: string | null;
}

/** The course, lesson and one activity of a page of its own, for someone who may open it now. */
async function ownPage(
	context: PageContext,
	type: string,
): Promise<
	PageResult<{
		course: Course;
		coursePath: string;
		here: string;
		enrollment: NonNullable<Awaited<ReturnType<typeof findEnrollment>>>;
		activities: Awaited<ReturnType<typeof listLessonActivities>>;
		activity: Awaited<ReturnType<typeof listLessonActivities>>[number];
	}>
> {
	const { user } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course) return notFound(context);
	const coursePath = `/courses/${course.slug}`;
	const [sections, enrollment] = await Promise.all([
		getOutline(course.id),
		user ? findEnrollment(user.userId, course.id) : null,
	]);
	const lesson = sections
		.flatMap((section) => section.lessons)
		.find((item) => item.id === context.params.lessonId);
	if (!lesson) return notFound(context);
	const here = `${coursePath}/${lesson.id}`;
	if (!user) return respond(context.redirect(signInUrl(context.url.pathname)));
	if (!enrollment) return respond(context.redirect(coursePath));
	const [openings, activities] = await Promise.all([
		lessonOpenings(course, sections, enrollment.id),
		listLessonActivities(course.id, lesson.id),
	]);
	if (openings.has(lesson.id)) return respond(context.redirect(here));
	const activity = activities.find(
		(item) => item.id === context.params.activityId && (item.type as string) === type,
	);
	if (!activity) return notFound(context);
	return page({ course, coursePath, here, enrollment, activities, activity });
}

/**
 * `/courses/<slug>/<lesson>/play/<activity>`: a SCORM package in the whole
 * window. Only here is a package launched, since opening its player ends one
 * open elsewhere. A lesson not open yet goes to its page, which says when.
 */
export async function playPage(context: PageContext): Promise<PageResult<PlayPage>> {
	const { response, data } = await ownPage(context, "scorm");
	if (response) return respond(response);
	const { course, coursePath, here, enrollment, activities, activity } = data;
	const { t } = context.locals;
	const launch = await launchActivity(enrollment.id, activity.id);
	const player = "url" in launch ? launch.url : null;
	// The page may frame the player's address, and nothing else of it (src/lib/frames.ts).
	if (player) context.locals.frameOrigins = [new URL(player).origin];
	return page({
		title: activity.title,
		lang: itemLang(activity, courseLang(course)),
		back:
			activities.length === 1
				? { href: coursePath, to: "course" }
				: { href: `${here}#${activity.id}`, to: "lesson" },
		player,
		problem:
			"url" in launch
				? null
				: t(
						launch.problem === "no-package"
							? "lessonPage.scormEmpty"
							: "lessonPage.scormUnavailable",
					),
	});
}

// --- A taught session ---------------------------------------------------------

/** The sections as `Checklist` draws them, with the goals of the one being taught or coming. */
export const sessionSteps = ({ sections, next }: SessionTalk): SessionSteps =>
	sections.map(({ id, title, goals, state }) => ({
		label: title,
		done: state === "done",
		current: state === "started",
		hint: id === next?.id ? goals.join("\n") : undefined,
	}));

export interface SessionPage {
	title: string;
	subject: string;
	duration: string;
	/** The language the session's words are in, or null. */
	lang: string | null;
	lessonHref: string;
	/** Where the forms are sent: this page. */
	action: string;
	/** Sent with a message: the language the activity is shown in. */
	language: string | null;
	/** Null when it could not be read. */
	talk: SessionTalk | null;
}

/**
 * `/courses/<slug>/<lesson>/session/<activity>`: a taught session over the
 * whole page, with its outline beside it. `?again=1` offers a finished one
 * from its start.
 */
export async function sessionPage(context: PageContext): Promise<PageResult<SessionPage>> {
	const { response, data } = await ownPage(context, "taught_session");
	if (response) return respond(response);
	const { course, here, enrollment, activity } = data;
	const { locals, request, url } = context;
	const action = `${here}/session/${activity.id}`;
	let problem: SessionProblem | null = null;
	if (request.method === "POST") {
		const form = await request.formData();
		if (!isSessionForm(form)) return notFound(context);
		const done = await sessionAction(enrollment.id, activity.id, form, action, locals.t, request);
		if ("redirect" in done) return respond(context.redirect(done.redirect, 303));
		if ("response" in done) return respond(done.response);
		problem = done;
	}
	const read = await listTaughtSessions(enrollment.id, activity.id).catch(() => undefined);
	const latest = read ? latestSession(read) : null;
	const again = url.searchParams.get("again") === "1" && latest?.status === "finished";
	const config = activity.config ?? {};
	const language = itemLang(activity, null);
	return page({
		title: activity.title,
		subject: typeof config.subject === "string" ? config.subject : "",
		duration: formatMinutes(Number(config.minutes ?? 15), locals.t),
		lang: language ?? courseLang(course),
		lessonHref: `${here}#${activity.id}`,
		action,
		language,
		talk: read
			? sessionTalk(config, again ? null : latest, read.available, problem, locals.t)
			: null,
	});
}

// --- A course's discussion --------------------------------------------------

export interface DiscussionPage {
	/** `lang`: the language the course is written in, for its title's `lang`, or null. */
	course: { title: string; href: string; lang: string | null };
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
		const done = await discussionAction(
			enrollment.id,
			form,
			context.url,
			lessonId || null,
			context.locals.t,
		);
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
		course: { title: course.title, href: coursePath, lang: courseLang(course) },
		discussion: discussionView(
			read,
			context.url,
			{
				...problem,
				lessons: new Map(
					lessons.map((lesson) => [
						lesson.id,
						{ title: lesson.title, href: `${coursePath}/${lesson.id}` },
					]),
				),
				moreHref: read.hasMore && read.nextCursor ? `${here}?${more}` : null,
			},
			context.locals,
		),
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
	/** What waits on the person: work to be graded, feedback to read, a place booked. */
	waiting: { label: string; tone: "neutral" | "destructive" } | null;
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
	/** The session is cancelled. */
	cancelled: boolean;
	/** The meeting link while they hold a place; `now` from 15 minutes before the start. */
	join: { href: string; now: boolean } | null;
	calendarHref: string | null;
}

export interface MyLearningPage {
	/** The academy's required training still to do, overdue first, then soonest due. */
	training: TrainingItem[];
	/** The required training could not be read: said in one line. */
	requiredUnread: boolean;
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
	/** What the line about refreshers says; null for someone sent none lately who did not turn them off. */
	refreshers: string | null;
	/** The certifications they hold or have begun. */
	certifications: Awaited<ReturnType<typeof certificationRows>>;
	/** The learning plans they saved, the newest first. */
	plans: { title: string; href: string; done: number; total: number }[];
	/** Replies by others in the user's discussion threads since they last looked, newest first. */
	replies: { title: string; meta: string; href: string }[];
	/** When the newest of them was posted: what "Mark as read" sends. */
	newestReply: string | null;
	/** Whether the daily email of new replies is on; null when none of their courses has a discussion. */
	replyEmails: boolean | null;
	/** Courses taken in another learning system whose progress counts here: each can be removed. */
	links: { dispatchUserId: string; title: string; href: string; meta: string | null }[];
}

export async function myLearningPage(context: PageContext): Promise<PageResult<MyLearningPage>> {
	const { user, t, lang } = context.locals;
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
		links,
		handIns,
		plans,
		refreshers,
		certifications,
	] = await Promise.all([
		listEnrollments(user.userId),
		listPublishedCourses(),
		withPaths ? listPathEnrollments(user.userId) : Promise.resolve([]),
		withPaths ? listPublishedPaths() : Promise.resolve([]),
		assignmentsOf(user.userId),
		managesSomeone(user.userId),
		pointsSettings?.enabled ? getMyPoints(user.userId).catch(() => null) : null,
		context.locals.settings.features.accessCodes
			? listBoughtCodes(user.userId).catch(() => [])
			: Promise.resolve([]),
		listBoughtDispatches(user.userId).catch(() => []),
		userSessions(user.userId).catch(() => []),
		listDispatchLinks(user.userId).catch(() => []),
		listUserHandIns(user.userId).catch((): HandIn[] => []),
		listPlans(user.userId).catch((): LearningPlan[] => []),
		listRefreshers(user.userId).catch((): Refreshers => ({ data: [], off: false })),
		certificationRows(user.userId, context.locals).catch(() => []),
	]);
	// The discussions of their courses: new replies, and the email of them.
	const discussing = courses.filter(
		(course) => discussionOn(course) && enrollments.some((e) => e.courseId === course.id),
	);
	const [replies, settings] = await Promise.all([
		discussing.length > 0 ? newReplies(user.userId) : [],
		discussing.length > 0 ? discussionSettings(user.userId) : null,
	]);
	// A course that has since been unpublished drops off the list; its progress is kept in Monopane.
	// The numbers come with the enrollments; the next lesson is worked out only when followed.
	const items = enrollments.flatMap((enrollment): LearningItem[] => {
		const course = courses.find((c) => c.id === enrollment.courseId);
		if (!course) return [];
		const progress = progressOf(enrollment);
		// Only an activity's latest hand-in counts: a later pass ends an earlier "not passed".
		const latest = new Map<string, HandIn>();
		for (const item of handIns) {
			if (item.enrollmentId !== enrollment.id) continue;
			const before = latest.get(item.activityId);
			if (!before || item.number > before.number) latest.set(item.activityId, item);
		}
		const mine = [...latest.values()];
		const booked = sessions.some(
			(item) =>
				item.status === "registered" &&
				item.session?.courseId === course.id &&
				item.session.status === "scheduled" &&
				Date.parse(item.session.endsAt) > Date.now(),
		);
		const waiting: LearningItem["waiting"] = mine.some((item) => item.status === "waiting")
			? { label: t("myLearningPage.gradeWaiting"), tone: "neutral" }
			: mine.some((item) => item.status === "not_passed")
				? { label: t("myLearningPage.feedbackToRead"), tone: "destructive" }
				: booked
					? { label: t("myLearningPage.placeBooked"), tone: "neutral" }
					: null;
		return [
			{
				course: courseCard(course, context.locals, {
					status: enrollment.status,
					progress: enrollment.progress,
				}),
				purchased: enrollment.source === "purchase",
				progress,
				nextHref: `/courses/${course.slug}/continue`,
				started: progress.started === true || waiting !== null,
				waiting,
				completedOn: enrollment.completedAt ? longDate(enrollment.completedAt, lang) : null,
				certificateHref: `/courses/${course.slug}/complete`,
				rateHref:
					enrollment.survey?.asked && !enrollment.survey.answered
						? `/courses/${course.slug}/complete#survey`
						: null,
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
				meta: pathProgressLine(enrollment, context.locals),
				certificateHref: `${pathHref(path)}/complete`,
			},
		];
	});

	// With paths off, a required one is still shown: they are read only for that.
	const requiredPaths =
		!withPaths && openAssignments(assignments).some((a) => a.pathId)
			? await listPublishedPaths()
			: paths;
	const training = trainingItems(assignments, courses, requiredPaths, items, context.locals);
	// A required course is listed once, under required training.
	const required = new Set(training.map((item) => item.href));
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
				meta: t("myLearningPage.sessionMeta", {
					when: whenText(session, new Date(), context.locals),
					course: course.title,
				}),
				state:
					session.status === "cancelled"
						? t("myLearningPage.sessionCancelled")
						: registration.status === "waitlisted"
							? t("myLearningPage.waitlisted", { position: registration.waitlistPosition ?? 1 })
							: null,
				cancelled: session.status === "cancelled",
				join:
					holds && session.joinUrl && joinNow(session)
						? { href: session.joinUrl, now: joinNow(session) }
						: null,
				calendarHref:
					holds && Date.parse(session.startsAt) > Date.now()
						? `${lessonHref}/sessions/${session.id}.ics`
						: null,
			},
		];
	});
	return page({
		training,
		requiredUnread: assignments === null,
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
					title: t("myLearningPage.replied", {
						name: reply.author?.name ?? t("myLearningPage.someone"),
						course: course.title,
					}),
					meta: t("myLearningPage.replyMeta", {
						excerpt: excerpt.length > 120 ? `${excerpt.slice(0, 117)}...` : excerpt,
						date: longDate(reply.createdAt, lang),
					}),
					href: `/courses/${course.slug}/discussion?thread=${reply.threadId}#post-${reply.id}`,
				},
			];
		}),
		newestReply: replies[0]?.createdAt ?? null,
		replyEmails: settings?.replyEmails ?? null,
		points,
		leaderboard: Boolean(points && pointsSettings?.leaderboard),
		refreshers: refreshersLine(refreshers, context.locals),
		certifications,
		plans: plans.map((plan) => ({
			title: plan.goal,
			href: planHref(plan),
			done: plan.steps.filter((step) => step.status === "done").length,
			total: plan.steps.length,
		})),
		links: links.map((link) => {
			const course = courseOf.get(link.courseId);
			return {
				dispatchUserId: link.userId,
				title: link.courseTitle,
				href: course ? `/courses/${course.slug}` : "/my-learning#links",
				meta: link.linkedAt
					? t("myLearningPage.linkedOn", { date: longDate(link.linkedAt, lang) })
					: null,
			};
		}),
	});
}

// --- A course taken in another learning system, counted here -------------------

/** Where the course's player in another learning system sends the person to link their account. */
export const LINK_PAGE = "/my-learning/link";

export interface LinkPage {
	code: string;
	preview: DispatchLinkPreview | null;
	error: string | null;
}

const LINK_REFUSALS: Record<string, MessageKey> = {
	INVALID_LINK_CODE: "linkPage.invalid",
	ALREADY_LINKED: "linkPage.another",
	INVALID_REFERENCE: "linkPage.notHere",
};

/**
 * Someone taking a course in their company's own learning system follows the
 * player's link here, signs in (and comes back), sees the course and confirms:
 * what they finish there counts for their account here too. The site confirms
 * with the person's own token. A form from My learning removes a link.
 */
export async function linkPage(context: PageContext): Promise<PageResult<LinkPage>> {
	const { user, t } = context.locals;
	const code = (context.url.searchParams.get("code") ?? "").trim().slice(0, 2048);
	if (!user)
		return respond(context.redirect(signInUrl(`${LINK_PAGE}?code=${encodeURIComponent(code)}`)));
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		if (form.get("do") === "remove") {
			await removeDispatchLink(user.userId, String(form.get("dispatchUserId") ?? ""));
			return respond(context.redirect("/my-learning#links", 303));
		}
		const posted = String(form.get("code") ?? "").slice(0, 2048);
		const done = await confirmDispatchLink(user.userId, posted);
		if (done !== true) {
			return page({
				code: posted,
				preview: null,
				error: refusalText(LINK_REFUSALS, done.refused, t),
			});
		}
		return respond(context.redirect("/my-learning#links", 303));
	}
	const preview = code
		? await previewDispatchLink(user.userId, code)
		: { refused: "INVALID_LINK_CODE" };
	if ("refused" in preview) {
		return page({ code, preview: null, error: refusalText(LINK_REFUSALS, preview.refused, t) });
	}
	return page({ code, preview, error: null });
}

// --- Points and the leaderboard -------------------------------------------------

export const LEADERBOARD_PAGE = "/leaderboard";

/** "240 points, 3 days in a row". */
export function pointsLine(points: MyPoints, t: Translate): string {
	const days = points.streak.current;
	const total = t("points.points", { count: points.points });
	return days > 0
		? t("points.streak", { points: total, days: t("points.days", { count: days }) })
		: total;
}

export interface LeaderboardPage {
	/** The last 30 days, and all time. */
	periods: { id: "last-30-days" | "all-time"; title: string; board: Leaderboard }[];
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
			{ id: "last-30-days", title: context.locals.t("leaderboardPage.recent"), board: recent },
			{ id: "all-time", title: context.locals.t("leaderboardPage.always"), board: always },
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
	assigned: "teamPage.stateTodo",
	overdue: "teamPage.stateOverdue",
	expired: "teamPage.stateExpired",
	completed: "teamPage.stateDone",
	excused: "teamPage.stateExcused",
} as const satisfies Record<string, MessageKey>;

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
	const { user, t, lang } = context.locals;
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
			const due = longDate(assignment.dueAt, lang);
			// Someone deactivated has nothing to do: what was open is not overdue (as in the report).
			const open = ["assigned", "overdue", "expired"].includes(assignment.state);
			if (member.deactivated && open) {
				return [
					{
						title: course?.title ?? path?.title ?? assignment.title ?? "",
						href: course ? `/courses/${course.slug}` : pathHref(path as Path),
						meta: t("teamPage.wasDue", { date: due }),
						state: t("teamPage.deactivated"),
						tone: "neutral",
						progress: null,
					},
				];
			}
			const meta =
				assignment.state === "completed"
					? t("path.completedOn", {
							date: longDate(assignment.completedAt ?? assignment.dueAt, lang),
						})
					: assignment.state === "excused"
						? t("teamPage.stateExcused")
						: dueText(assignment.state, due, t);
			return [
				{
					title: course?.title ?? path?.title ?? assignment.title ?? "",
					href: course ? `/courses/${course.slug}` : pathHref(path as Path),
					meta,
					state: t(TEAM_STATES[assignment.state]),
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
							? t("path.completedOn", { date: longDate(enrollment.completedAt, lang) })
							: t("teamPage.activitiesDone", { done: completed, count: total }),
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
			? t("teamPage.deactivated")
			: late.length > 0
				? t("teamPage.overdue", { count: late.length })
				: open.length > 0
					? t("teamPage.toDo", { count: open.length })
					: training.length > 0
						? t("teamPage.upToDate")
						: t("teamPage.noTraining");
		return {
			id: member.id,
			name: nameOf(member, t),
			about: [member.title, member.department].filter(Boolean).join(", ") || null,
			standing: boss ? t("teamPage.reportsTo", { standing, manager: nameOf(boss, t) }) : standing,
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
		done: query.has("sent") ? remindedLine(sent, skipped, t) : null,
		error: query.has("failed") ? t("teamPage.remindFailed") : null,
	});
}

const nameOf = (member: TeamMember, t: Translate) =>
	member.displayName ?? member.email ?? t("myLearningPage.someone");

/** "Due 3 March 2026", "Overdue since ...", "Expired on ...". */
function dueText(state: string, due: string, t: Translate): string {
	if (state === "overdue") return t("teamPage.overdueSince", { date: due });
	if (state === "expired") return t("teamPage.expiredOn", { date: due });
	return t("teamPage.due", { date: due });
}

/** "Reminder sent to 2 people. 1 person not reminded: reminded today already, or reminders are off." */
function remindedLine(sent: number, skipped: number, t: Translate): string {
	const notSent = skipped > 0 ? t("teamPage.notReminded", { count: skipped }) : "";
	if (sent === 0) return notSent || t("teamPage.nobodyToRemind");
	const reminded = t("teamPage.reminded", { count: sent });
	return notSent ? t("teamPage.remindedAndNot", { reminded, notSent }) : reminded;
}

/** The required training still to do: what is overdue or expired first, then the soonest due. */
function openAssignments(assignments: Assignment[] | null) {
	const open = (assignments ?? []).filter(
		(a): a is Assignment & { state: TrainingItem["state"] } =>
			a.state === "assigned" || a.state === "overdue" || a.state === "expired",
	);
	const late = (a: Assignment) => (a.state === "assigned" ? 1 : 0);
	return open.sort((a, b) => late(a) - late(b) || a.dueAt.localeCompare(b.dueAt));
}

/** "Required training. Due 3 March 2026", on a course that is required of the user. */
function requiredText(assignment: Assignment, words: Words): string {
	const { t, lang } = words;
	return t("required.line", {
		due: dueText(assignment.state, longDate(assignment.dueAt, lang), t),
	});
}

/** The user's assignments, read with the page's first reads; null when they could not be read. */
function assignmentsOf(userId: string | undefined): Promise<Assignment[] | null> {
	return userId ? listMyAssignments(userId).catch(() => null) : Promise.resolve([]);
}

/** The line for one course, or null when it is not required of the user. */
function requiredFor(assignments: Assignment[] | null, courseId: string, words: Words) {
	const assignment = openAssignments(assignments).find((a) => a.courseId === courseId);
	return assignment ? requiredText(assignment, words) : null;
}

const TRAINING_KINDS = {
	renewal: "trainingItem.renewal",
	recompletion: "trainingItem.again",
} as const satisfies Record<string, MessageKey>;

/**
 * Required training still to do: what is overdue or expired first, then the
 * soonest due. A course or path that is not published (or not shown to this
 * user) is left out, as on the rest of the page.
 */
function trainingItems(
	assignments: Assignment[] | null,
	courses: Course[],
	paths: Path[],
	items: LearningItem[],
	words: Words,
): TrainingItem[] {
	const { t, lang } = words;
	return openAssignments(assignments).flatMap((assignment): TrainingItem[] => {
		const course = courses.find((c) => c.id === assignment.courseId);
		const path = paths.find((p) => p.id === assignment.pathId);
		if (!course && !path) return [];
		const href = course ? `/courses/${course.slug}` : pathHref(path as Path);
		const taking = course ? items.find((item) => item.course.slug === course.slug) : undefined;
		const due = longDate(assignment.dueAt, lang);
		const kind = assignment.kind === "initial" ? undefined : TRAINING_KINDS[assignment.kind];
		return [
			{
				title: course?.title ?? path?.title ?? assignment.title ?? "",
				href,
				due: dueText(assignment.state, due, t),
				state: assignment.state,
				stateLabel: t(TEAM_STATES[assignment.state]),
				kind: kind ? t(kind) : null,
				action: {
					label: taking?.started ? t("trainingItem.continue") : t("trainingItem.start"),
					href: taking?.nextHref ?? href,
				},
			},
		];
	});
}

// --- Connecting the user's own AI agent ----------------------------------------

/**
 * The connector's address as this site gives it (lib/agent.ts): `/mcp` here
 * on a production address of the project's, never on the deployment's own.
 */
function siteConnectorUrl(context: PageContext): string {
	const { config } = context.locals;
	const own =
		config.productionDeploymentHost !== null &&
		context.url.hostname !== config.productionDeploymentHost;
	return connectorUrl(config.apiUrl, config.projectId, own ? context.url.origin : null);
}

export interface AgentPage {
	/** The connector's address, the same for everyone. */
	connectorUrl: string;
	/** The user's active keys, newest first. */
	keys: { id: string; name: string; meta: string }[];
	/** True when the user has as many keys as they may, and must revoke one first. */
	full: boolean;
	/** The key just made, shown this once, with how to add it to each agent. */
	created: { name: string; key: string; setups: AgentSetup[] } | null;
	/** The agents the user allowed on the connect page, newest first. */
	agents: { id: string; name: string; meta: string }[];
	done: string | null;
	error: string | null;
}

/**
 * `/my-learning/agent`: the signed-in user makes a key for their own AI agent
 * to use the project's connector for users, sees it once, and revokes it.
 *
 * Making a key answers with the page itself, the key in it, rather than a
 * redirect: the key never goes in an address, where it could reach a log or a
 * history. The page, like every page a signed-in user sees, is `private,
 * no-store` (lib/caching.ts), so the key is kept nowhere but where the user
 * pastes it. Revoking answers with a redirect back here. The agents allowed on
 * the connect page are listed beside the keys, and disconnected the same way.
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
		if (action === "disconnect") {
			await disconnectAgent(user.userId, String(form.get("agentId") ?? ""));
			return respond(context.redirect(`${AGENT_PAGE}?done=disconnected`, 303));
		}
		if (action === "create") {
			const name =
				String(form.get("name") ?? "")
					.trim()
					.slice(0, 100) || context.locals.t("connectAgent.defaultKeyName");
			const made = await makeAgentKey(user.userId, name);
			if (made) {
				created = {
					name: made.name,
					key: made.rawKey,
					setups: agentSetups(
						{
							name: serverName(config.siteName),
							url: siteConnectorUrl(context),
							key: made.rawKey,
						},
						context.locals.t,
					),
				};
			} else {
				error = context.locals.t("agentPage.full", { count: MAX_AGENT_KEYS });
			}
		}
	}

	const [keys, agents] = await Promise.all([
		listAgentKeys(user.userId),
		listConnectedAgents(user.userId),
	]);
	const doneParam = context.url.searchParams.get("done");
	const done =
		doneParam === "revoked"
			? context.locals.t("agentPage.revoked")
			: doneParam === "disconnected"
				? context.locals.t("agentPage.disconnected")
				: null;
	return page({
		connectorUrl: siteConnectorUrl(context),
		keys: keys.map((key) => ({
			id: key.id,
			name: key.name,
			meta: context.locals.t("agentPage.keyMeta", {
				date: longDate(key.createdAt, context.locals.lang),
				prefix: key.prefix,
			}),
		})),
		full: keys.length >= MAX_AGENT_KEYS,
		created,
		agents: agents.map((agent) => ({
			id: agent.id,
			name: agent.clientName,
			meta: context.locals.t("agentPage.agentMeta", {
				date: longDate(agent.connectedAt, context.locals.lang),
				host: agent.redirectHost,
			}),
		})),
		done: created ? null : done,
		error,
	});
}

export interface ConnectPage {
	/** The agent's request, or null when there is none, or it was answered or ended. */
	request: { clientName: string; redirectHost: string } | null;
}

/**
 * `/connect?request=<id>`: an agent that added the academy's connector by its
 * address asks to learn here as the person. Monopane sent them here; this
 * site signs them in its own way, shows which agent asks and where it takes
 * them back, and answers as this user, allowed or refused. Every limit
 * is Monopane's: one answer, ten minutes, the agent's own return address.
 * The page is never kept (lib/caching.ts) nor shown inside another page
 * (middleware.ts).
 */
export async function connectPage(context: PageContext): Promise<PageResult<ConnectPage>> {
	const { user } = context.locals;
	context.locals.unframed = true;
	if (!context.locals.settings.features.userConnector) return notFound(context);
	const requestId = context.url.searchParams.get("request") ?? "";
	if (!user) {
		return respond(
			context.redirect(signInUrl(`${CONNECT_PAGE}?request=${encodeURIComponent(requestId)}`)),
		);
	}
	if (context.request.method === "POST") {
		// Allowing an agent is the user's to give: only a form on this site may.
		if (context.request.headers.get("Origin") !== context.url.origin) {
			return respond(new Response("This form was not sent from this site.", { status: 403 }));
		}
		const form = await context.request.formData();
		const answer =
			String(form.get("do") ?? "") === "allow"
				? { userId: user.userId }
				: { refused: true as const };
		const to = requestId ? await answerConnectRequest(requestId, answer) : null;
		// On to the agent's own address, with the answer.
		if (to) return respond(context.redirect(to, 303));
		return page({ request: null });
	}
	return page({ request: requestId ? await connectRequest(requestId) : null });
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
		required: question.required ?? false,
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
	/** `lang`: the language the course is written in, for its title's `lang`, or null. */
	course: { title: string; href: string; lang: string | null };
	userName: string;
	completed: boolean;
	/** The survey asked after the course, once it is completed; null when none is. */
	survey: SurveyView | null;
	/** Activities done and to do, until the course is completed, when known. */
	progress: LessonState | null;
	/** Null until the course is completed. */
	certificate: CertificatePage | null;
	/** The points the course earned, while the academy has points on; else null. */
	earned: number | null;
	/** Where they write their playbook, when the course gives one. */
	playbookHref: string | null;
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
	const [credential, survey, playbook]: [
		Credential | null,
		Awaited<ReturnType<typeof enrollmentSurvey>>,
		boolean,
	] = await Promise.all([
		completed && context.locals.settings.features.certificates
			? issueCredential(enrollment.id)
			: null,
		completed ? enrollmentSurvey(enrollment.id).catch(() => null) : null,
		completed ? givesPlaybook(context.locals, enrollment) : false,
	]);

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
			? context.locals.t("completePage.surveyMissing")
			: context.locals.t("completePage.surveyNotSaved");
		typed = givenOf(answers);
	}
	const changing = context.url.searchParams.has("change") && survey?.anonymous === false;

	const { points } = context.locals;
	return page({
		course: { title: course.title, href: coursePath, lang: courseLang(course) },
		userName: user.name,
		completed,
		earned: completed && points?.enabled ? points.pointsPerCourse : null,
		playbookHref: playbook ? `${coursePath}/playbook` : null,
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
		certificate: credential ? await certificateOf(context, credential, course.title) : null,
	});
}

export interface PlaybookPage extends PlaybookView {
	course: { title: string; href: string; lang: string | null };
	fileHref: string;
}

/** The person's enrollment in the course of the address, or where they go instead. */
async function playbookPlace(
	context: PageContext,
): Promise<PageResult<{ course: Course; href: string; enrollment: EnrollmentWithProgress }>> {
	const { user, settings } = context.locals;
	const course = await getPublishedCourse(context.params.slug ?? "");
	if (!course || !settings.features.userConnector) return notFound(context);
	const href = `/courses/${course.slug}`;
	if (!user) return respond(context.redirect(signInUrl(`${href}/playbook`)));
	const enrollment = await findEnrollment(user.userId, course.id);
	return enrollment ? page({ course, href, enrollment }) : respond(context.redirect(href));
}

/** `/courses/<slug>/playbook`: what they take to work, written and approved by them (lib/playbook.ts). */
export async function playbookPage(context: PageContext): Promise<PageResult<PlaybookPage>> {
	const place = await playbookPlace(context);
	if (place.response) return place;
	const { course, href, enrollment } = place.data;
	const view = await playbookView(
		context.locals,
		enrollment.id,
		context.request.method === "POST" ? await context.request.formData() : null,
		context.url.searchParams.get("done"),
	);
	if (view === null) return respond(context.redirect(href));
	if (typeof view === "string") {
		// Checked: to the words and what was found, past an approved playbook above them.
		const at = view === "saved" ? "#words" : "";
		return respond(context.redirect(`${href}/playbook?done=${view}${at}`, 303));
	}
	return page({
		...view,
		course: { title: course.title, href, lang: courseLang(course) },
		fileHref: `${href}/playbook.zip`,
	});
}

/** `/courses/<slug>/playbook.zip`: the approved one, as a skill. */
export async function playbookDownload(context: PageContext): Promise<Response> {
	const { response, data } = await playbookPlace(context);
	if (response) return response;
	const file = await playbookFile(data.enrollment.id);
	if (!file) return context.redirect(`${data.href}/playbook`);
	return new Response(file, {
		headers: {
			"Content-Type": "application/zip",
			"Content-Disposition": `attachment; filename="${data.course.slug}-playbook.zip"`,
			"Cache-Control": "private, no-store",
		},
	});
}

export interface CredentialPage {
	/** Null when no valid credential has this code. */
	credential: {
		code: string;
		/** What it was earned for: a course, or a learning path. */
		kind: "course" | "path";
		courseTitle: string;
		/** The language the course is written in, for its title's `lang`; null for a path, or when it does not say. */
		lang: string | null;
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

	const { t, lang } = context.locals;
	const courseTitle = result.courseTitle ?? "";
	const issuedBy = result.projectName ?? "";
	const issuedOn = longDate(credential.issuedAt, lang);
	const kind = credential.kind === "path" ? "path" : "course";
	// The course's title in the visitor's language where it is translated, with
	// its language: a published course's, read from the kept list. The badge
	// and what is shared to LinkedIn keep the course's own words.
	const course =
		kind === "course"
			? (await listPublishedCourses()).find((c) => c.id === credential.courseId)
			: null;
	const shownTitle = course?.title ?? courseTitle;
	// Monopane says whether the credential can be had as a signed badge. One
	// that cannot (an older API, a credential outside production) has no link.
	const signed = credential.openBadgeUrl ? await openBadge(credential.code) : null;
	const badge = signed ? badgeSummary(signed) : null;
	return page({
		credential: {
			code: credential.code,
			// Older APIs give no kind: every credential was for a course.
			kind,
			courseTitle: shownTitle,
			lang: course ? courseLang(course) : null,
			userName: result.userName ?? t("credentialPage.noName"),
			issuedBy,
			issuedOn,
			summary: t("credentialPage.summary", {
				name: result.userName ?? t("myLearningPage.someone"),
				course: shownTitle,
				issuer: issuedBy,
				date: issuedOn,
			}),
			image: badge?.image ?? null,
			share: signed ? shareLinks(context, credential, courseTitle, issuedBy) : null,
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
	// The same for everyone, so in each course's own words.
	const catalog = await readIn(null, () => siteCatalog(context));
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
	// The same for everyone, so in each course's own words.
	const [catalog, hits] = await readIn(null, () =>
		Promise.all([
			siteCatalog(context),
			searchCatalog(query, features.paths ? {} : { kind: "course" }),
		]),
	);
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
			url: siteConnectorUrl(context),
			keys: `${context.url.origin}${AGENT_PAGE}`,
		},
	});
}

// --- Signing in and out -----------------------------------------------------

export interface SignInPage {
	mode: Config["authMode"];
	/** True once a sign-in link has been sent (or would have been). */
	linkSent: boolean;
	/**
	 * Only people it knows (`access` `invited`): the page says the same for
	 * every address, sent, refused or unknown, in words that claim neither (#1026).
	 */
	invited: boolean;
	error: string;
	/** What the visitor typed, to put back in the form after an error. */
	name: string;
	email: string;
}

export async function signInPage(context: PageContext): Promise<PageResult<SignInPage>> {
	const { config, user, t } = context.locals;
	const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
	const next = safeNext(context.url.searchParams.get("next"));
	if (user) return respond(context.redirect(next));

	const ways = context.locals.settings.signIn;
	const data: SignInPage = {
		mode: adapter.mode,
		linkSent: false,
		invited: adapter.mode === "magic-link" && ways.access === "invited",
		error: "",
		name: "",
		email: "",
	};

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
			data.error = t("signInPage.unavailable");
			return page(data);
		}
	}

	// Single sign-on through a client company's identity provider, run by
	// Monopane (auth/single-sign-on.ts): a link of the site's own names the
	// connection; otherwise the address typed below chooses it.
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
		data.error = t(going ? "signInPage.unknownConnection" : "signInPage.unavailable");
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
				data.error = t("signInPage.unavailable");
				return page(data);
			}
			if (going !== "none") return going;
		}
		// Only through a company's own sign-in (lib/settings.ts): no email is sent.
		if (adapter.mode === "magic-link" && !ways.emailLink) {
			data.error = t("signInPage.companyOnly");
			return page(data);
		}
		const result = await adapter.start({
			name: data.name,
			email: data.email,
			origin: context.url.origin,
			next,
			t,
			lang: context.locals.lang,
			// Only people it knows: Monopane sends an address it does not know nothing.
			knownOnly: data.invited,
		});
		if (result.kind === "signed-in") {
			try {
				return await signInAndGo(context, result.identity, adapter, next);
			} catch (error) {
				signInRefused(error);
				data.error = t("signInPage.unavailable");
				return page(data);
			}
		}
		// Under `invited`, an address the email was refused for, known or not,
		// answers as one it was sent to, so the page never tells them apart.
		if (result.kind === "link-sent" || (data.invited && email)) data.linkSent = true;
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
	let signedIn: Awaited<ReturnType<typeof finishSingleSignOn>>;
	try {
		signedIn = await finishSingleSignOn({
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
	const { user, token } = signedIn;
	const email = user.email ?? "";
	const [manager] = await asPerson({ token }, () =>
		Promise.all([
			managesSomeone(user.id),
			user.language ? null : keepUserLanguage(user.id, context.locals.lang),
		]),
	);
	await keepSession(
		{
			id: user.externalId,
			name: user.displayName || email.split("@")[0] || context.locals.t("myLearningPage.someone"),
			email,
			emailVerified: true,
			userId: user.id,
			manager,
		},
		token,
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
		try {
			return await signInAndGo(context, result.identity, adapter, next);
		} catch (error) {
			signInRefused(error);
		}
	} else {
		console.warn(`A sign-in token was refused (${result.reason}).`);
	}
	return page({
		retry: loginRedirect(config.ssoLoginUrl, context.url.origin, next),
		unavailable: false,
	});
}

/**
 * POST /auth/token (TOKEN_SIGN_IN=on; see auth/token.ts): signs in the user
 * a Monopane user token is for, whatever AUTH_MODE is, and goes on to `next`.
 * Off, it is not there. Every refusal is the same 400; why goes to the logs.
 */
export async function tokenSignIn(context: PageContext): Promise<Response> {
	const { config } = context.locals;
	if (!config.tokenSignIn || !env.MAGIC_LINKS) return context.rewrite("/404");
	const refuse = (reason: string) => {
		console.warn(`A user token sign-in was refused (${reason}).`);
		return Response.json(
			{ error: "TOKEN_SIGN_IN_FAILED" },
			{ status: 400, headers: { "Cache-Control": "no-store" } },
		);
	};
	// Login CSRF: a browser says where a form came from; curl and test runners send no Origin.
	const origin = context.request.headers.get("Origin");
	if (origin !== null && origin !== context.url.origin) {
		console.warn("A user token sign-in was refused (wrong-origin).");
		return new Response(null, { status: 403, headers: { "Cache-Control": "no-store" } });
	}
	let fields: Record<string, unknown>;
	try {
		fields = (context.request.headers.get("Content-Type") ?? "").includes("application/json")
			? await context.request.json()
			: Object.fromEntries(await context.request.formData());
	} catch {
		return refuse("malformed");
	}
	if (typeof fields?.token !== "string") return refuse("malformed");
	const result = await verifyUserToken(fields.token, {
		store: env.MAGIC_LINKS,
		readUser: userWithToken,
	});
	if (!result.ok) return refuse(result.reason);
	const next = safeNext(typeof fields.next === "string" ? fields.next : null);
	const adapter = getAuthAdapter(config, env.MAGIC_LINKS);
	try {
		const { response } = await signInAndGo<never>(context, result.identity, adapter, next, {
			userToken: fields.token,
		});
		return response as Response;
	} catch (error) {
		if (error instanceof SignInRefused) return refuse(error.message);
		throw error;
	}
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
		try {
			return await signInAndGo(context, result.identity, adapter, result.next);
		} catch (error) {
			signInRefused(error);
			return page({ retry: signInUrl(result.next), unavailable: false });
		}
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
	/** What Monopane added to the link it emailed: its proof of who opened it (monopane.ts, `Proof`). */
	ticket: string;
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
	const token = context.url.searchParams.get("token") ?? "";
	const ticket = context.url.searchParams.get("ticket") ?? "";

	if (context.request.method === "POST") {
		const form = await context.request.formData();
		const result = await adapter.finish(String(form.get("token") ?? ""));
		const proof = String(form.get("ticket") ?? "");
		try {
			if (result) {
				return await signInAndGo(
					context,
					result.identity,
					adapter,
					result.next,
					proof ? { ticket: proof } : undefined,
				);
			}
		} catch (error) {
			// A link sent before Monopane added its proof, or one changed on the way.
			signInRefused(error);
		}
		return page({ token: "", ticket: "", failed: true });
	}
	return page({ token, ticket, failed: token === "" });
}

/** Where signing out lands: a page that says so, on the same block as 404 and 500. */
export const SIGNED_OUT_PATH = "/signed-out";

export function signOutResponse(
	context: Pick<APIContext, "cookies" | "redirect" | "url">,
): Response {
	signOut(context.cookies, context.url);
	return context.redirect(SIGNED_OUT_PATH, 303);
}

/** Workers Cache, where the host keeps this site's pages in front of it. */
export interface PageCache {
	purge(options: { purgeEverything: true }): Promise<{ success: boolean; errors?: unknown }>;
}

/**
 * How long to wait before emptying the cache: the 5 s every copy of the site
 * keeps the settings it read, and the time a page started from them may
 * still take to finish.
 */
export const SETTINGS_KEPT_MS = 10_000;

/**
 * `POST /auth/forget-pages`, which Monopane asks after saving settings that
 * close the academy (`signIn.access`): the pages a cache in front of the site
 * still keeps from when it was open are dropped, so a signed-out visitor no
 * longer sees them. Only a template's academy is asked; one run as its own
 * code keeps its cache. The settings are read again, not the copy kept a few
 * seconds, and the cache is emptied only when they say closed: a closed
 * academy keeps no page worth keeping, so anyone may ask. A read that fails
 * empties nothing. It is emptied once every copy has read the change, so none
 * puts back a page made from the settings before.
 */
export async function forgetKeptPages(
	config: { template: string | null; preview: boolean },
	pageCache: PageCache | undefined,
	wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<Response> {
	const done = (status: number) =>
		new Response(null, { status, headers: { "Cache-Control": "no-store" } });
	if (!config.template) return done(204);
	const raw = await loadTemplateSettings(config.preview);
	if (raw === null) return done(503);
	if (templateSettings(config.template, raw).signIn.access === "open") return done(204);
	if (!pageCache) {
		console.error("The kept pages could not be dropped: no page cache here.");
		return done(501);
	}
	await wait(SETTINGS_KEPT_MS);
	const purged = await pageCache.purge({ purgeEverything: true });
	if (purged.success) return done(204);
	console.error("The kept pages could not be dropped:", purged.errors);
	return done(502);
}
