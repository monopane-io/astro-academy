import { AsyncLocalStorage } from "node:async_hooks";
/**
 * Everything the site asks of Monopane, in one file. Pages call these
 * functions and never the SDK directly, so this is the only place that holds
 * the API key, and the only file to read to see what the site depends on.
 *
 * All of it runs on the server. The browser never calls Monopane.
 */
import {
	type AccessCode,
	type AccessCodeRedemption,
	type AccessCodeValue,
	type Activity,
	type Assignment,
	type ContentSearchHit,
	type Course,
	type CreateDiscussionReport,
	type CreateHandInFile,
	type Credential,
	type CredentialVerification,
	type Dispatch,
	type DispatchLink,
	type DispatchLinkPreview,
	type DispatchUser,
	type Enrollment,
	type EnrollmentDiscussion,
	type EnrollmentSurvey,
	type HandInFile,
	type Leaderboard,
	type Lesson,
	type Module,
	type Order,
	type PathCourse,
	type PathEnrollment,
	type PointsSettings,
	type Progress,
	type QuizAttempt,
	type AssessmentResult as SdkAssessmentResult,
	type CourseRating as SdkCourseRating,
	type DiscussionPost as SdkDiscussionPost,
	type DiscussionSettings as SdkDiscussionSettings,
	type EnrollmentProgress as SdkEnrollmentProgress,
	type LabStepStanding as SdkLabStepStanding,
	type LiveSession as SdkLiveSession,
	type LiveSessionRegistration as SdkLiveSessionRegistration,
	type Path as SdkPath,
	type Submission,
	type SubmissionAnswer,
	type SurveyAnswer,
	type TeamEnrollment,
	type TeamMember,
	type TutorConversation,
	type TutorMessage,
	type TutorSource,
	type User,
	type UserPoints,
	answerConnectorRequest,
	cancelLiveSessionRegistration,
	client,
	createAcknowledgement,
	createCheckoutSession,
	createCredential,
	createDiscussionPost,
	createDispatchSetupLink,
	createEnrollment,
	createHandIn,
	createHandInFile,
	createPathEnrollment,
	createProgress,
	createSubmission,
	createUserApiKey,
	deleteConnectorGrant,
	deleteDiscussionPost,
	deleteUserApiKey,
	exchangeSsoCode,
	getBranding,
	getConnectorRequest,
	getCurrentApiKey,
	getDiscussionSettings,
	getEnrollment,
	getEnrollmentSurvey,
	getHandInFileUrl,
	getLiveSessionCalendar,
	getOpenBadge,
	getOrder,
	getTemplateSettings,
	getUser,
	getUserPoints,
	listAccessCodeRedemptions,
	listAccessCodeValues,
	listAccessCodes,
	listActivities,
	listActivityLiveSessions,
	listAssessmentResults,
	listConnectorGrants,
	listCourseRatings,
	listCourses,
	listDiscussionReplies,
	listDispatchUsers,
	listDispatches,
	listEnrollmentAcknowledgements,
	listEnrollmentDiscussion,
	listEnrollmentLessons,
	listEnrollmentLiveSessions,
	listLabChecks,
	listLessons,
	listModules,
	listPaths,
	listProgress,
	listProjectActivities,
	listProjectHandIns,
	listTutorConversations,
	listUserApiKeys,
	listUserAssignments,
	listUserEnrollments,
	listUserLiveSessions,
	listUserPathEnrollments,
	listUserReports,
	registerForLiveSession,
	remindUserReports,
	replaceAccessCodeValue,
	reportDiscussionPost,
	confirmDispatchLink as sdkConfirmDispatchLink,
	getLeaderboard as sdkGetLeaderboard,
	getPointsSettings as sdkGetPointsSettings,
	issuePathCredential as sdkIssuePathCredential,
	launchActivity as sdkLaunchActivity,
	listDispatchLinks as sdkListDispatchLinks,
	listHandIns as sdkListHandIns,
	listOffers as sdkListOffers,
	previewDispatchLink as sdkPreviewDispatchLink,
	redeemAccessCode as sdkRedeemAccessCode,
	removeDispatchLink as sdkRemoveDispatchLink,
	runLabCheck as sdkRunLabCheck,
	startQuizAttempt as sdkStartQuizAttempt,
	searchContent,
	sendAccessCodeValue,
	sendTutorMessage,
	setLeaderboardChoice,
	startSsoSignIn,
	submitSurveyResponse,
	syncActivityProgress,
	updateDiscussionPost,
	updateDiscussionSettings,
	updateEnrollment,
	updateProgress,
	updateUser,
	verifyCredential,
} from "@monopane/sdk";
import type { SsoStartInput } from "./auth/single-sign-on";
import type { Identity } from "./auth/types";
import {
	BOOKMARK_HEADER,
	asNobody,
	asSite,
	bookmarkFor,
	noteBookmark,
	personInHand,
} from "./bookmark";
import { type Brand, NO_BRAND, toBrand } from "./brand";
import { type Config, SetupError } from "./config";
import type { Offer } from "./selling";
import { SETTINGS_VERSION } from "./settings";

/** What the pages use of the SDK's types, so that they import from this file alone. */
export type {
	TeamEnrollment,
	TeamMember,
	CreateDiscussionReport,
	Activity,
	Assignment,
	Course,
	Credential,
	DispatchLink,
	DispatchLinkPreview,
	Enrollment,
	EnrollmentSurvey,
	HandInFile,
	Leaderboard,
	Lesson,
	Module,
	Order,
	PathCourse,
	PathEnrollment,
	PointsSettings,
	Progress,
	QuizAttempt,
	Submission,
	SurveyAnswer,
	TutorConversation,
	TutorSource,
};

/**
 * The scopes the site's API key needs. Listed in the README. A person's own
 * records are read and changed with that person's session token, never with
 * the key (bookmark.ts, `asPerson`).
 */
export const REQUIRED_SCOPES = ["content:read", "sign_ins:write"] as const;

/**
 * Course content is the same for every user, so it is kept this long. Monopane
 * keeps the answers to the site's key for a while too, close to the site, so
 * asking again is quick.
 */
const CONTENT_CACHE_SECONDS = 30;

/**
 * The brand is read far more often than it changes, but a change should show
 * at once: it is kept this long, and then waited for, never shown past its
 * time. A copy of the site that did not make the change (a template's
 * preview, another Worker) has nothing to tell it the change was made.
 */
const BRAND_CACHE_SECONDS = 5;

// A signed-in visitor's reads carry their bookmark, and every answer's is
// noted for them (lib/bookmark.ts). The bookmark is the request's own, never
// the client's: one copy of the site serves many people at once.
client.interceptors.request.use((request) => {
	const bookmark = bookmarkFor(request.method);
	if (bookmark) request.headers.set(BOOKMARK_HEADER, bookmark);
	// A person's session token works only beside the site's own key.
	if (configured && personInHand()) request.headers.set("X-Site-Key", configured.apiKey);
	return request;
});
client.interceptors.response.use((response, request) => {
	noteBookmark(response, request.headers.get(BOOKMARK_HEADER));
	noteApiTiming(response);
	const person = personInHand();
	if (person && response.status === 401) person.refused = true;
	if (response.status === 429) {
		const store = waited.getStore();
		if (store) store.busy = true;
	}
	return response;
});

// What is kept here is shared by every request this copy of the site serves,
// so it holds answers, never a read still under way. A request cut short (a
// visitor who clicks on before the page came) leaves its reads unfinished for
// good, and the Workers runtime fails any other request that waits for one
// ("This promise was created by a request that has since ended").

let configured: Config | null = null;
/** The key passed the check (a failed check is not kept). */
let keyChecked = false;
/**
 * A kept answer: used as it is until `fresh`, and after that, until `stale`,
 * still used at once while a new one is read behind it.
 */
interface Kept {
	fresh: number;
	stale: number;
	value: unknown;
	/** When the read of a new answer started; 0 when none is being read. */
	refreshing: number;
}
const cache = new Map<string, Kept>();
/** Counts forgetContent()s: a read started before one is not kept. */
let forgotten = 0;
/** When this copy last forgot, for answers other copies shared (see `fromShared`). */
let forgottenAt = 0;

// What the site's copies share. A site runs as several copies at once, and
// a page may be answered by one that has just started, with nothing kept:
// it would wait for every read again. So an answer that may be shown past
// its time (content, never the look) is also put in the Worker's own cache
// (the Cache API: this Worker's alone, in this data centre), with the time
// its read started, and a copy with none kept looks there before it asks
// Monopane. An answer taken from there keeps the times of its read, so
// nothing is shown for longer than one copy alone would show it. Where
// there is no such cache (the tests), every copy reads for itself.
// shortcut: an answer is shared by project, environment and name only. A
// new version of the site deployed over the old one under the same Worker
// name takes the old one's answers until their time is up: give a read a
// new name when the shape of its answer changes.
const SHARED = "kept-answers";
const sharedUrl = (scope: string) => `https://kept.invalid/${encodeURIComponent(scope)}`;
/**
 * How long the note of a forgetContent() stays in the shared cache.
 * shortcut: it must outlast every shared answer (the longest is a card's logo, 3300 s);
 * raise it with them.
 */
const FORGOTTEN_SECONDS = 3600;
const forgottenScope = () => `${project()}|${configured?.environment}|forgotten`;

/**
 * The most answers kept at once (an outline per course, activities per
 * lesson, ...). Past it the oldest goes, and is read again when asked for.
 */
const MAX_KEPT = 2000;

/**
 * How long past its time a kept answer may still be shown while a new one is
 * read: a visitor then never waits for content or the look to be read again,
 * and a change made in Monopane shows from the page after the one that saw it.
 */
const STALE_SECONDS = 300;

/**
 * A read behind the reply that has not finished in this long is taken as
 * lost (the request it ran under was cut short), and the next visitor
 * starts another.
 */
const REFRESH_GIVE_UP_MS = 10_000;

/** For what must show a change on the next page: kept a while, never past it. */
const NEVER_STALE = 0;

/** Keeps the Worker running until a read finished behind the reply is in. */
let waitUntil: (promise: Promise<unknown>) => void = () => {};

/**
 * How to keep a read going after the reply is sent. The middleware sets the
 * runtime's own, which holds the read in the request that started it.
 */
export function keepAlive(hold: (promise: Promise<unknown>) => void): void {
	waitUntil = hold;
}

/** Point the SDK at this deployment's project. Called once per request by the middleware. */
export function configure(config: Config): void {
	if (configured === config) return;
	if (
		configured &&
		(configured.apiKey !== config.apiKey ||
			configured.projectId !== config.projectId ||
			configured.apiUrl !== config.apiUrl ||
			configured.environment !== config.environment)
	) {
		keyChecked = false;
		forgetContent();
	}
	configured = config;
	client.setConfig({
		baseUrl: config.apiUrl,
		// As the signed-in person, for what is theirs; with the site's key otherwise.
		auth: () => personInHand()?.token ?? config.apiKey,
		headers: { "X-Environment": config.environment },
	});
}

/**
 * Forget what is remembered about courses. Called when an admin changes
 * something, so they see it on the learner pages at once. Other copies of
 * the site catch up within CONTENT_CACHE_SECONDS, and one that starts beside
 * this one takes nothing shared before now, once the note of it is in.
 */
export function forgetContent(): void {
	cache.clear();
	forgotten++;
	forgottenAt = Date.now();
	// For the copies beside this one: what they shared before now is not taken.
	if (configured) share(forgottenScope(), null, forgottenAt, FORGOTTEN_SECONDS);
}

function project(): string {
	if (!configured) throw new Error("configure() has not been called");
	return configured.projectId;
}

/**
 * Remember the answer to a content question for a short while, for every
 * visitor. Once that while is over the answer is still given, at once, for
 * up to STALE_SECONDS more, while a new one is read for the next visitor
 * (stale-while-revalidate): only the first read, or one after a long quiet
 * spell, is waited for. Visitors who ask together before an answer is kept
 * each read it, as a read under way is never shared (see the top of this file).
 * A copy with no answer kept takes the one a copy beside it shared, if any.
 */
export function cached<T>(
	key: string,
	load: () => Promise<T>,
	seconds = CONTENT_CACHE_SECONDS,
	staleSeconds = STALE_SECONDS,
): Promise<T> {
	const scope = `${project()}|${configured?.environment}|${key}`;
	const now = Date.now();
	const hit = cache.get(scope);
	if (hit && hit.fresh > now) return Promise.resolve(hit.value as T);
	if (hit && hit.stale > now) {
		if (now - hit.refreshing > REFRESH_GIVE_UP_MS) refresh(scope, hit, load, seconds, staleSeconds);
		return Promise.resolve(hit.value as T);
	}
	const since = forgotten;
	const read = () => {
		const started = Date.now();
		countRead();
		// Kept for every visitor, so read without anyone's bookmark: such a read
		// may be answered from Monopane's own cache of the site's content. A
		// failed read is not kept.
		return asNobody(load).then((value) => {
			if (forgotten === since) {
				keep(scope, value, seconds, staleSeconds);
				if (staleSeconds > 0) share(scope, value, started, seconds + staleSeconds);
			}
			return value;
		});
	};
	if (staleSeconds === NEVER_STALE || typeof caches === "undefined") return read();
	return fromShared(scope).then((shared) => {
		const stale = shared ? shared.at + (seconds + staleSeconds) * 1000 : 0;
		if (!shared || forgotten !== since || stale <= Date.now()) {
			if (shared) counted("refused");
			return read();
		}
		counted("shared");
		// Kept as this copy's own from here: fresh, or read again behind the reply.
		keep(scope, shared.value, seconds, staleSeconds, shared.at);
		return cached(key, load, seconds, staleSeconds);
	});
}

function keep(
	scope: string,
	value: unknown,
	seconds: number,
	staleSeconds: number,
	at = Date.now(),
): void {
	cache.delete(scope);
	// Answers to addresses asked for once (a slug that is no course) must
	// not pile up for the isolate's life: past MAX_KEPT, the oldest goes.
	if (cache.size >= MAX_KEPT) cache.delete(cache.keys().next().value as string);
	cache.set(scope, {
		fresh: at + seconds * 1000,
		stale: at + (seconds + staleSeconds) * 1000,
		value,
		refreshing: 0,
	});
}

/**
 * Put an answer whose read started at `at` in the shared cache for `seconds`,
 * behind the reply. Never worth a page failing: an answer not shared is read again.
 */
function share(scope: string, value: unknown, at: number, seconds: number): void {
	if (typeof caches === "undefined") return;
	const put = async () => {
		// Opened at each use: nothing made under one request is kept for another.
		const shared = await caches.open(SHARED);
		await shared.put(
			sharedUrl(scope),
			Response.json({ value, at }, { headers: { "Cache-Control": `max-age=${seconds}` } }),
		);
	};
	behindReply(put().catch(() => {}));
}

/**
 * An answer another copy shared, with when its read started; null when there
 * is none, or content was forgotten (by this copy or one beside it) since.
 */
async function fromShared(scope: string): Promise<{ value: unknown; at: number } | null> {
	try {
		const shared = await caches.open(SHARED);
		const [answer, note] = await Promise.all([
			shared.match(sharedUrl(scope)),
			shared.match(sharedUrl(forgottenScope())),
		]);
		if (!answer) {
			counted("missed");
			return null;
		}
		const kept = (await answer.json()) as { value: unknown; at: number };
		const cleared = note ? ((await note.json()) as { at: number }).at : 0;
		if (kept.at > Math.max(forgottenAt, cleared)) return kept;
		counted("refused");
		return null;
	} catch {
		// A cache that failed is counted with no entry.
		counted("missed");
		return null;
	}
}

function behindReply(done: Promise<unknown>): void {
	try {
		waitUntil(done);
	} catch {
		// The request that set it has finished; the work carries on regardless.
	}
}

/** Read a kept answer again behind the reply; the old one stays if this fails. */
function refresh<T>(
	scope: string,
	old: Kept,
	load: () => Promise<T>,
	seconds: number,
	staleSeconds: number,
): void {
	const started = Date.now();
	old.refreshing = started;
	behindReply(
		asNobody(load).then(
			(value) => {
				// Not if forgetContent() cleared it meanwhile, or another read replaced it.
				if (cache.get(scope) !== old) return;
				keep(scope, value, seconds, staleSeconds);
				share(scope, value, started, seconds + staleSeconds);
			},
			() => {
				old.refreshing = 0;
			},
		),
	);
}

interface Page<T> {
	data: T[];
	nextCursor: string | null;
	hasMore: boolean;
}

/** Follow `nextCursor` until a list has been read to the end. */
async function all<T>(fetchPage: (cursor: string | undefined) => Promise<Page<T>>): Promise<T[]> {
	const items: T[] = [];
	let cursor: string | undefined;
	do {
		const page = await fetchPage(cursor);
		items.push(...page.data);
		cursor = page.hasMore && page.nextCursor ? page.nextCursor : undefined;
	} while (cursor);
	return items;
}

const byPosition = (a: { position: number }, b: { position: number }) => a.position - b.position;

// --- Server-Timing ---------------------------------------------------------

/** When this copy of the site served its first request (a Worker's clock reads 0 before one). */
let started = 0;

/**
 * The request in hand's own, as the bookmark is: how many API reads it
 * waited for, and the reads started ahead for its page (`readAhead`).
 */
const waited = new AsyncLocalStorage<{
	reads: number;
	ahead: Map<string, Promise<unknown>>;
	/** Answers taken from the shared cache, found no entry for, or found and not used. */
	shared: number;
	missed: number;
	refused: number;
	/** How long the key check and the look took, when this request waited for them. */
	key?: number;
	look?: number;
	/** The longest time the API said it took, and its answers from a copy under a second old. */
	api: number;
	apiNew: number;
	/** Monopane answered 429 to one of its reads: too many at once (#1133). */
	busy?: boolean;
}>();

/** Note the API's own `Server-Timing` (#897): its time, and the age of the copy that answered. */
function noteApiTiming(response: Response): void {
	const store = waited.getStore();
	const timing = response.headers.get("Server-Timing");
	if (!store || !timing) return;
	const dur = (name: string) => Number(new RegExp(`\\b${name};dur=(\\d+)`).exec(timing)?.[1]);
	store.api = Math.max(store.api, dur("api") || 0);
	if (dur("age") < 1000) store.apiNew++;
}

function countRead(): void {
	const store = waited.getStore();
	if (store) store.reads++;
}

function counted(what: "shared" | "missed" | "refused"): void {
	const store = waited.getStore();
	if (store) store[what]++;
}

/** Note how long `read` took as this request's key check or look. */
export function timed<T>(what: "key" | "look", read: Promise<T>): Promise<T> {
	const store = waited.getStore();
	const start = Date.now();
	const done = () => {
		if (store) store[what] = Date.now() - start;
	};
	read.then(done, done);
	return read;
}

/**
 * Run a request and say in `Server-Timing` what it waited for: the time in
 * the middleware, how many API reads it waited for, how long the key check
 * and the look took (`timed`), how many answers it took from the shared
 * cache, found no entry for (or the cache failed) and found but did not use
 * (older than a forgetContent() or past their time), the age of this
 * copy of the site, and the longest time the API said it took for an answer
 * and how many answers came from a copy of it under a second old (#897).
 * Durations and counts only: a signed-out page is public, and a
 * kept page repeats the header of the request that made it (#839).
 *
 * A request that fails (an error, or a reply of 500 or more) after Monopane
 * answered one of its reads 429 is answered with `busy()` instead (#1133):
 * the site is busy for a minute, not broken.
 */
export async function withServerTiming(
	handle: () => Promise<Response>,
	busy: () => Response = () => new Response("Busy, try again in a minute.", { status: 503 }),
): Promise<Response> {
	const store: NonNullable<ReturnType<typeof waited.getStore>> = {
		reads: 0,
		ahead: new Map(),
		shared: 0,
		missed: 0,
		refused: 0,
		api: 0,
		apiNew: 0,
	};
	const start = Date.now();
	started ||= start;
	let response: Response;
	try {
		response = await waited.run(store, handle);
	} catch (error) {
		if (!store.busy) throw error;
		response = busy();
	}
	if (store.busy && response.status >= 500) response = busy();
	const waits = [
		store.key === undefined ? "" : `, key;dur=${store.key}`,
		store.look === undefined ? "" : `, look;dur=${store.look}`,
	].join("");
	response.headers.set(
		"Server-Timing",
		`mw;dur=${Date.now() - start}, reads;desc=${store.reads}${waits}, shared;desc=${store.shared}, missed;desc=${store.missed}, refused;desc=${store.refused}, age;dur=${start - started}, api;dur=${store.api}, apiNew;desc=${store.apiNew}`,
	);
	return response;
}

// --- Reads started ahead ----------------------------------------------------

/**
 * A read the middleware may have started for this request's page
 * (`readAhead`). The first ask takes that one; a later ask reads again, so a
 * page that changes something and asks again sees the change. Held by the
 * request alone, never by this copy of the site (see `cache` above).
 */
function startedAhead<T>(key: string, load: () => Promise<T>): Promise<T> {
	const ahead = waited.getStore()?.ahead;
	const read = ahead?.get(key) as Promise<T> | undefined;
	if (!read) return load();
	ahead?.delete(key);
	return read;
}

/**
 * Start what a lesson's page asks first about its user, the enrollment in its
 * course and the tutor, for the page to find. The middleware calls it beside its own
 * reads: the look is waited for whenever it is older than a few seconds, and
 * the page's reads would otherwise start only after it.
 */
export function readAhead(userId: string, courseId: string): void {
	const ahead = waited.getStore()?.ahead;
	if (!ahead) return;
	for (const [key, read] of [
		[`enrollment:${userId}:${courseId}`, everyEnrollment(userId, courseId)],
		[`tutor:${userId}`, tutorConversations(userId)],
	] as const) {
		// One that fails is the page's to hear of, if it asks.
		read.catch(() => {});
		ahead.set(key, read);
	}
}

// --- Start-up check ---------------------------------------------------------

/**
 * Confirm, once, that the API key works for this project and has every scope
 * the site uses. Throws a SetupError that names what is missing. Requests
 * that come before the first check has passed each check for themselves.
 */
export async function checkApiKey(): Promise<void> {
	if (keyChecked) return;
	countRead();
	// Remembered for every request, so made as nobody in particular.
	await timed("key", asNobody(runKeyCheck));
	keyChecked = true;
}

async function runKeyCheck(): Promise<void> {
	const unreachable = new SetupError([
		`The Monopane API at ${configured?.apiUrl} could not be reached.`,
	]);
	let result: Awaited<ReturnType<typeof getCurrentApiKey>>;
	try {
		result = await getCurrentApiKey({ path: { projectId: project() } });
	} catch {
		throw unreachable;
	}
	// The SDK reports a network failure as an error with no response.
	if (!result.response) throw unreachable;
	const status = result.response.status;
	if (status === 401) throw new SetupError(["Monopane rejected MONOPANE_API_KEY (401)."]);
	if (status === 403 || status === 404) {
		throw new SetupError([
			"MONOPANE_API_KEY does not belong to MONOPANE_PROJECT_ID, or is not an admin or scoped key.",
		]);
	}
	if (!result.data) {
		throw new SetupError([`Monopane answered ${status} to the API key check.`]);
	}
	const scopes: readonly string[] = result.data.scopes ?? ["*"];
	if (scopes.includes("*")) return;
	const missing = REQUIRED_SCOPES.filter((scope) => !scopes.includes(scope));
	if (missing.length > 0) {
		throw new SetupError(missing.map((scope) => `MONOPANE_API_KEY is missing the scope ${scope}.`));
	}
}

// --- Content: published only ------------------------------------------------

/**
 * The language a visitor reads courses in (lib/i18n.ts), for the request in
 * hand: kept in the request's own storage, as the bookmark is, since one
 * copy of the site serves many people at once. The middleware sets it for
 * the user pages; the admin area reads without one, in each course's own
 * words. Never with `drafts`: the site's key shows published languages only.
 */
const reading = new AsyncLocalStorage<string>();

/**
 * Run `handle` (the rest of a request) with its content read in `language`;
 * with null, in each course's own words (what is the same for everyone,
 * whatever their language: the catalogue for agents).
 */
export function readIn<T>(language: string | null, handle: () => T): T {
	return language ? reading.run(language, handle) : reading.exit(handle);
}

/** `language` for a content read: the request's, if it has one. */
function inLanguage(language = reading.getStore()): { language?: string } {
	return language ? { language } : {};
}

/** Published courses, newest first, in the request's language (or in `language`). */
export function listPublishedCourses(language = reading.getStore()): Promise<Course[]> {
	return cached(`courses@${language ?? ""}`, () =>
		all(async (cursor) => {
			const { data } = await listCourses({
				throwOnError: true,
				path: { projectId: project() },
				query: { status: "published", limit: 100, cursor, ...inLanguage(language) },
			});
			return data;
		}),
	);
}

/** Every tag a published course carries, in alphabetical order: the catalogue's filters. */
export async function publishedTags(): Promise<string[]> {
	const tags = new Set((await listPublishedCourses()).flatMap((course) => course.tags));
	return [...tags].sort((a, b) => a.localeCompare(b));
}

/**
 * The published course with this slug, or null: from the list of courses,
 * which most pages find kept, and asked for by its slug only when it is not
 * there, so a course published a moment ago is found at once.
 */
export async function getPublishedCourse(slug: string): Promise<Course | null> {
	if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) || slug.length > 255) return null;
	const listed = (await listPublishedCourses().catch(() => [])).find((c) => c.slug === slug);
	if (listed) return listed;
	const language = inLanguage();
	return cached(`course:${slug}@${language.language ?? ""}`, async () => {
		const { data } = await listCourses({
			throwOnError: true,
			path: { projectId: project() },
			query: { status: "published", slug, limit: 1, ...language },
		});
		return data.data[0] ?? null;
	});
}

export interface OutlineSection {
	/** Null for lessons that sit directly under the course. */
	module: Module | null;
	lessons: Lesson[];
}

/**
 * A course's published lessons in order: lessons outside any module first,
 * then each published module with its lessons. A published lesson inside an
 * unpublished module is left out, as a user must not see it.
 */
export function getOutline(courseId: string): Promise<OutlineSection[]> {
	const language = inLanguage();
	return cached(`outline:${courseId}@${language.language ?? ""}`, async () => {
		const path = { projectId: project(), courseId };
		const [modules, lessons] = await Promise.all([
			all(async (cursor) => {
				const { data } = await listModules({
					throwOnError: true,
					path,
					query: { status: "published", limit: 100, cursor, ...language },
				});
				return data;
			}),
			all(async (cursor) => {
				const { data } = await listLessons({
					throwOnError: true,
					path,
					query: { status: "published", limit: 100, cursor, ...language },
				});
				return data;
			}),
		]);
		modules.sort(byPosition);
		lessons.sort(byPosition);

		const sections: OutlineSection[] = [];
		const loose = lessons.filter((lesson) => lesson.moduleId === null);
		if (loose.length > 0) sections.push({ module: null, lessons: loose });
		for (const module of modules) {
			const inModule = lessons.filter((lesson) => lesson.moduleId === module.id);
			if (inModule.length > 0) sections.push({ module, lessons: inModule });
		}
		return sections;
	});
}

/**
 * When a lesson opens for someone enrolled. `open`: now. `scheduled`: at
 * `opensAt`. `waiting`: the course is taken in order, and `waitingFor` (a
 * lesson before it) is not finished yet; `opensAt` when a time applies too.
 */
export type LessonOpening =
	| { state: "open" }
	| { state: "scheduled"; opensAt: string }
	| { state: "waiting"; waitingFor: string; opensAt: string | null };

/** A lesson's or module's own rule for when it opens: a number of days after enrolling, or a time. */
export interface ReleaseRule {
	afterDays: number | null;
	date: string | null;
}

/**
 * The rule a lesson or module carries, or null when it opens with the
 * course.
 */
export function releaseRuleOf(item: Lesson | Module): ReleaseRule | null {
	const { releaseAfterDays, releaseDate } = item;
	if (typeof releaseAfterDays === "number") return { afterDays: releaseAfterDays, date: null };
	if (typeof releaseDate === "string") return { afterDays: null, date: releaseDate };
	return null;
}

/** Whether the course's lessons are taken in order. */
export function isSequential(course: Course): boolean {
	return course.sequential === true;
}

/**
 * Whether anything in the course opens later than enrolling: it is taken in
 * order, or one of its lessons or modules has a rule. Read from what the
 * site has already, so most courses ask Monopane nothing more.
 */
export function holdsLessonsBack(course: Course, sections: OutlineSection[]): boolean {
	return (
		isSequential(course) ||
		sections.some(
			(section) =>
				(section.module !== null && releaseRuleOf(section.module) !== null) ||
				section.lessons.some((lesson) => releaseRuleOf(lesson) !== null),
		)
	);
}

/**
 * Where each lesson of a course stands for someone enrolled: open, or when
 * it opens. Monopane works it out from the enrollment, the lessons done and
 * the clock, so it is read fresh every time, never kept for others. Lessons
 * missing from the map are open; a course that holds nothing back asks
 * nothing.
 */
export async function lessonOpenings(
	course: Course,
	sections: OutlineSection[],
	enrollmentId: string,
): Promise<Map<string, LessonOpening>> {
	const openings = new Map<string, LessonOpening>();
	if (!holdsLessonsBack(course, sections)) return openings;
	const { data, response } = await listEnrollmentLessons({
		path: { projectId: project(), enrollmentId },
	});
	// A Monopane older than lessons that open later holds none back.
	if (response?.status === 404 && !data) return openings;
	if (!data) throw new Error(`Monopane answered ${response?.status} for an enrollment's lessons.`);
	for (const row of data.data ?? []) {
		if (row.state === "waiting" && row.waitingFor) {
			openings.set(row.lessonId, {
				state: "waiting",
				waitingFor: row.waitingFor,
				opensAt: row.opensAt,
			});
		} else if (row.state === "scheduled" && row.opensAt) {
			openings.set(row.lessonId, { state: "scheduled", opensAt: row.opensAt });
		}
	}
	return openings;
}

/**
 * A lesson's published activities in order. Asked for with `answers=omit`, so
 * quiz answer keys never reach this site's code, let alone its HTML.
 */
export function listLessonActivities(courseId: string, lessonId: string): Promise<Activity[]> {
	const language = inLanguage();
	return cached(`activities:${courseId}:${lessonId}@${language.language ?? ""}`, async () => {
		const activities = await all(async (cursor) => {
			const { data } = await listActivities({
				throwOnError: true,
				path: { projectId: project(), courseId, lessonId },
				query: { status: "published", answers: "omit", limit: 100, cursor, ...language },
			});
			return data;
		});
		return activities.sort(byPosition);
	});
}

/**
 * Every published activity of a course's lessons, without its content, for
 * counting progress: a request per lesson would be more than a Worker may make.
 */
export function listCourseActivities(courseId: string): Promise<Omit<Activity, "config">[]> {
	return cached(`course-activities:${courseId}`, () =>
		all(async (cursor) => {
			const { data } = await listProjectActivities({
				throwOnError: true,
				path: { projectId: project() },
				query: { courseId, status: "published", fields: "summary", limit: 1000, cursor },
			});
			return data;
		}),
	);
}

// --- Users ---------------------------------------------------------------

/**
 * What Monopane checks when it signs a person in: the `ticket` it added to
 * the link it emailed them, or a user token.
 */
export type Proof = { ticket: string } | { userToken: string };

/** A person Monopane signed in, and the token the site acts for them with, for 30 days. */
export interface SignedIn {
	user: User;
	token: string;
}

/**
 * Sign a person in: their Monopane user, made on their first visit and
 * brought up to date on every later one, and their session token. Without a
 * `proof` the site's own word is taken, by `externalId`, when the project
 * allows it (README, "The API key"); `email` is then passed only when the sign-in adapter
 * can vouch for it (not in demo mode). The identity's metadata
 * (SSO_METADATA_CLAIMS) is merged into the user's, with `emailVerified` when
 * the provider says. With `knownOnly`, someone new is refused. Asked with
 * the site's key (`asSite`), whoever was signed in here before.
 */
export async function createSession(
	identity: Identity,
	options: { emailVerified: boolean; proof?: Proof; knownOnly?: boolean },
): Promise<SignedIn> {
	const metadata: Record<string, unknown> = { ...identity.metadata };
	if (identity.emailVerified !== undefined) metadata.emailVerified = identity.emailVerified;
	// Not in SDK 0.6.0, so asked by its address.
	const { data, error, response } = await asSite(() =>
		client.post<{ 200: SignedIn }>({
			security: [{ scheme: "bearer", type: "http" }],
			url: "/projects/{projectId}/sign-ins",
			path: { projectId: project() },
			headers: { "Content-Type": "application/json" },
			body: {
				...(options.proof ?? {
					externalId: identity.id,
					...(options.emailVerified ? { email: identity.email } : {}),
				}),
				displayName: identity.name,
				...(Object.keys(metadata).length > 0 ? { metadata } : {}),
				...(options.knownOnly ? { knownOnly: true } : {}),
			},
		}),
	);
	if (data) return data;
	const code = (error as { error?: { code?: string } } | undefined)?.error?.code;
	if (code === "NOT_INVITED") throw new NotInvited();
	if (code === "USER_DEACTIVATED") throw new AccessEnded();
	throw new SignInRefused(`Monopane answered ${response?.status} ${code ?? ""} for a sign-in.`);
}

/** Monopane did not take the proof of who the person is, or the site's word for it. */
export class SignInRefused extends Error {}

/**
 * The person's access to the academy has ended: whoever runs it deactivated
 * them. They are not signed in; the page says so (SIGNED_OUT_PATH, `ended`).
 */
export class AccessEnded extends Error {
	constructor() {
		super("This user is deactivated");
		this.name = "AccessEnded";
	}
}

/** Monopane would not make a user: the academy lets in only people it knows. */
export class NotInvited extends Error {
	constructor() {
		super("This site lets in only people it knows");
		this.name = "NotInvited";
	}
}

/** Keeps the language a user reads (#609): the language of Monopane's emails to them. */
export async function setUserLanguage(userId: string, language: string): Promise<void> {
	await updateUser({
		path: { projectId: project(), userId },
		body: { language },
		throwOnError: true,
	});
}

/**
 * A user read with their own user token instead of the site's key
 * (TOKEN_SIGN_IN, auth/token.ts): Monopane answers only for a good token of
 * a user of this project and environment. Null when it refuses.
 */
export async function userWithToken(userId: string, token: string): Promise<User | null> {
	// A refusal of theirs must not sign out whoever is signed in here.
	const { data } = await asSite(() =>
		getUser({ auth: token, path: { projectId: project(), userId } }),
	);
	return data ?? null;
}

/**
 * Whether a signed-in user, asked for as themselves, may stay signed in:
 * `active`, `deactivated` (by whoever runs the academy), or `gone` (deleted,
 * or every session of the academy ended).
 */
export async function userStanding(userId: string): Promise<"active" | "deactivated" | "gone"> {
	const { data, error, response } = await getUser({
		path: { projectId: project(), userId },
	});
	if (data) return "active";
	const status = response?.status;
	const code = error?.error?.code;
	if (status === 401 && code === "USER_DEACTIVATED") return "deactivated";
	// A refusal of the site's own key says nothing about the person.
	if (status === 404 || (status === 401 && code !== "SITE_KEY_REQUIRED")) return "gone";
	throw new Error(`Monopane answered ${status} for a user.`);
}

// --- Single sign-on through a client company's identity provider ------------
//
// auth/single-sign-on.ts says how it goes.

/** Where to send the person to sign in through their company, or null when none serves them. */
export async function startSingleSignOn(input: SsoStartInput): Promise<string | null> {
	const { data, error, response } = await asSite(() =>
		startSsoSignIn({ path: { projectId: project() }, body: input }),
	);
	// A connection that does not exist or is off: no sign-in, as for an address none serves.
	const code = (error as { error?: { code?: string } } | undefined)?.error?.code;
	if (response?.status === 400 && code === "SSO_CONNECTION_UNAVAILABLE") return null;
	if (!data)
		throw new Error(
			`Monopane answered ${response?.status} for a single sign-on: ${JSON.stringify(error)}`,
		);
	return data.url;
}

/** The person a code Monopane sent back stands for, signed in; throws when it is not good. */
export async function finishSingleSignOn(input: {
	code: string;
	codeVerifier: string;
	redirectUri: string;
}): Promise<SignedIn> {
	// `session` is not in the types of SDK 0.6.0: the token is then the person's
	// session token, as createSession's.
	const body = { ...input, session: true };
	const { data } = await asSite(() =>
		exchangeSsoCode({ path: { projectId: project() }, body, throwOnError: true }),
	);
	return data;
}

// --- Enrollment and progress ------------------------------------------------

/** How far a user is through an enrollment's course: activities completed of those to complete. */
export type EnrollmentProgress = SdkEnrollmentProgress & {
	// The last two are not in the types of SDK 0.6.0.
	/** The user has opened or done any of them. */
	started?: boolean;
	/** The type of the course's activity when it has just one. */
	onlyActivityType?: string | null;
};

/** An enrollment, with its progress when the API gives it. */
export type EnrollmentWithProgress = Enrollment & {
	progress?: EnrollmentProgress;
	/** Its course has exercises done with one's own agent. Newer than the SDK this site has. */
	agentExercises?: true;
};

/**
 * The user's enrollments, each with its progress. Progress is asked for
 * with `include=progress`; an API too old to know it leaves it out, and the
 * pages then show no numbers rather than wrong ones.
 */
export async function listEnrollments(userId: string): Promise<EnrollmentWithProgress[]> {
	return (await everyEnrollment(userId)).filter((enrollment) => enrollment.status !== "dropped");
}

/**
 * The user's enrollments, dropped ones included: all of them, or those in one
 * course, which come with their progress records.
 */
function everyEnrollment(userId: string, courseId?: string): Promise<EnrollmentWithProgress[]> {
	return all(async (cursor) => {
		const { data } = await listUserEnrollments({
			throwOnError: true,
			path: { projectId: project(), userId },
			query: { limit: 100, cursor, include: "progress", courseId },
		});
		return data;
	});
}

/**
 * The user's enrollment in a course, with its progress records
 * (`progressWith`), or null. Dropped enrollments do not count.
 */
export async function findEnrollment(
	userId: string,
	courseId: string,
): Promise<EnrollmentWithProgress | null> {
	const theirs = await startedAhead(`enrollment:${userId}:${courseId}`, () =>
		everyEnrollment(userId, courseId),
	);
	return theirs.find((e) => e.courseId === courseId && e.status !== "dropped") ?? null;
}

/**
 * Monopane would not enrol the user: the course needs others completed first
 * (its prerequisites). `courseIds` are the ones still to complete, in order.
 */
export class PrerequisitesNotMet extends Error {
	constructor(readonly courseIds: string[]) {
		super("The courses before this one are not all completed");
		this.name = "PrerequisitesNotMet";
	}
}

/** The courses still to complete, when an error reply says the prerequisites are not met. */
function unmetPrerequisites(error: unknown): string[] | null {
	const body = (error as { error?: { code?: unknown; details?: { courseIds?: unknown } } } | null)
		?.error;
	if (body?.code !== "PREREQUISITES_NOT_MET") return null;
	const ids = body.details?.courseIds;
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/**
 * The courses a user completes before enrolling in this one, in order: their
 * IDs, published or not.
 */
export function prerequisitesOf(course: Course): string[] {
	return course.prerequisites ?? [];
}

/**
 * Enrol the user. Enrolling twice returns the enrollment that already exists;
 * one that was dropped (by an admin, say) is brought back. Throws
 * `PrerequisitesNotMet` when the course needs others completed first.
 * `existing` is the caller's `findEnrollment` for the course, already read.
 */
export async function enrol(
	userId: string,
	courseId: string,
	existing: Enrollment | null,
): Promise<Enrollment> {
	if (existing) return existing;
	const created = await createEnrollment({
		path: { projectId: project(), courseId },
		body: { userId },
	});
	if (created.data) return created.data;
	const unmet = unmetPrerequisites(created.error);
	if (unmet) throw new PrerequisitesNotMet(unmet);
	// CONFLICT: the user has an enrollment in the course. Another 409 (a
	// learning path's order) is a refusal.
	if ((created.error as { error?: { code?: string } })?.error?.code === "CONFLICT") {
		const theirs = (await everyEnrollment(userId, courseId)).find((e) => e.courseId === courseId);
		if (theirs && theirs.status !== "dropped") return theirs;
		if (theirs) {
			const back = await updateEnrollment({
				path: { projectId: project(), enrollmentId: theirs.id },
				body: { status: "active" },
			});
			if (back.data) return back.data;
			const unmetAgain = unmetPrerequisites(back.error);
			if (unmetAgain) throw new PrerequisitesNotMet(unmetAgain);
			throw new Error(`Could not enroll again (${back.response?.status}).`);
		}
	}
	throw new Error(`Could not enroll (${created.response?.status}).`);
}

export async function readEnrollment(enrollmentId: string): Promise<Enrollment> {
	const { data } = await getEnrollment({
		throwOnError: true,
		path: { projectId: project(), enrollmentId },
	});
	return data;
}

/** Progress records of an enrollment, keyed by activity ID. All of them, a page at a time. */
export async function progressByActivity(enrollmentId: string): Promise<Map<string, Progress>> {
	const records = await all(async (cursor) => {
		const { data } = await listProgress({
			throwOnError: true,
			path: { projectId: project(), enrollmentId },
			query: { limit: 100, ...(cursor ? { cursor } : {}) },
		});
		return data;
	});
	return byActivity(records);
}

/** The progress records that came with an enrollment (`findEnrollment`), or read when none did. */
export async function progressWith(enrollment: Enrollment): Promise<Map<string, Progress>> {
	return enrollment.progressRecords
		? byActivity(enrollment.progressRecords)
		: progressByActivity(enrollment.id);
}

const byActivity = (records: Progress[]) =>
	new Map(records.map((record) => [record.activityId, record]));

/** Mark a reading or link as done. Monopane completes the course when all are. */
export async function completeActivity(enrollmentId: string, activityId: string): Promise<void> {
	const path = { projectId: project(), enrollmentId };
	// Created done: the list is read only when a record exists already (409).
	const created = await createProgress({ path, body: { activityId, status: "completed" } });
	if (created.data) return;
	const record =
		created.response?.status === 409
			? (await progressByActivity(enrollmentId)).get(activityId)
			: undefined;
	if (record?.status === "completed") return;
	if (!record) throw new Error(`Could not record progress (${created.response?.status}).`);
	await updateProgress({
		throwOnError: true,
		path: { ...path, progressId: record.id },
		body: { status: "completed" },
	});
}

// --- Quiz attempts -------------------------------------------------------------
//
// A quiz may limit its attempts, make a user wait after a failed one, and
// serve each attempt questions drawn from a larger set. Monopane keeps all of
// it: an attempt is started (or the open one handed back) before the quiz is
// shown, and the answers name it.

/** Why a quiz cannot be answered now. */
export type QuizRefusal =
	| { problem: "cooldown"; retryAt: string }
	| { problem: "exhausted"; maxAttempts: number | null }
	/** The attempt named was answered already, or the quiz changed under it. */
	| { problem: "stale" }
	| { problem: "unavailable" };

function quizRefusal(error: unknown): QuizRefusal {
	const body = (
		error as { error?: { code?: unknown; details?: Record<string, unknown> } } | undefined
	)?.error;
	if (body?.code === "QUIZ_COOLDOWN" && typeof body.details?.retryAt === "string") {
		return { problem: "cooldown", retryAt: body.details.retryAt };
	}
	if (body?.code === "ATTEMPTS_EXHAUSTED") {
		const max = body.details?.maxAttempts;
		return { problem: "exhausted", maxAttempts: typeof max === "number" ? max : null };
	}
	if (
		body?.code === "ATTEMPT_SUBMITTED" ||
		body?.code === "ATTEMPT_OUTDATED" ||
		body?.code === "ATTEMPT_REQUIRED"
	) {
		return { problem: "stale" };
	}
	return { problem: "unavailable" };
}

/**
 * Starts an attempt at a quiz for an enrollment, or hands back the open one:
 * its questions in the words of the quiz read in `language`.
 */
export async function startQuizAttempt(
	enrollmentId: string,
	activityId: string,
	language: string | null,
): Promise<{ attempt: QuizAttempt } | QuizRefusal> {
	const result = await sdkStartQuizAttempt({
		path: { projectId: project(), enrollmentId, activityId },
		...(language ? { query: { language } } : {}),
	});
	if (result.data?.id) return { attempt: result.data };
	return quizRefusal(result.error);
}

/**
 * Submit quiz answers, for the attempt the page showed. Monopane grades
 * them; the answers never come back, only which were right and why.
 */
export async function submitQuiz(
	enrollmentId: string,
	activityId: string,
	answers: SubmissionAnswer[],
	attemptId: string | null,
	language: string | null,
): Promise<{ submission: Submission } | QuizRefusal> {
	const result = await createSubmission({
		path: { projectId: project(), enrollmentId },
		// A quiz is graded in the language it was shown in.
		body: {
			activityId,
			answers,
			...(attemptId ? { attemptId } : {}),
			...(language ? { language } : {}),
		},
	});
	if (result.data) return { submission: result.data };
	const refusal = quizRefusal(result.error);
	if (refusal.problem === "unavailable") {
		throw new Error(`Could not submit the quiz (${result.response?.status}).`);
	}
	return refusal;
}

// --- SCORM packages ------------------------------------------------------------
//
// A `scorm` activity plays a package an admin uploaded to Monopane. Monopane
// keeps it and serves it, with a player that saves what it reports, from the
// project's content address; this site shows that player in a frame.

/** A SCORM activity's player for this enrollment, or why there is none. */
export type Launch = { url: string } | { problem: "no-package" | "unavailable" };

/** Asks Monopane for the player of a SCORM activity, good for one enrollment for 8 hours. */
export async function launchActivity(enrollmentId: string, activityId: string): Promise<Launch> {
	const result = await sdkLaunchActivity({
		path: { projectId: project(), enrollmentId, activityId },
	});
	if (result.data?.url) return { url: result.data.url };
	const code = (result.error as { error?: { code?: unknown } } | undefined)?.error?.code;
	return { problem: code === "NO_PACKAGE" ? "no-package" : "unavailable" };
}

// --- Content library ---------------------------------------------------------
//
// A `provider` activity is a course the academy licenses from a content
// provider (Go1) and added in the admin area. It plays in the provider's own
// player, in a new window: Monopane hands out a link to it that works once,
// for this user, and reads their completion back from the provider.

/** The provider's player or lab for this user, or why it cannot open. */
export type ProviderLaunch =
	| { url: string }
	| { problem: "withdrawn" | "not-connected" | "refused" | "unavailable"; message: string | null };

/** Asks Monopane for a link to a content or lab provider: it works once, so ask at each start. */
export async function launchAtProvider(
	enrollmentId: string,
	activityId: string,
): Promise<ProviderLaunch> {
	const result = await sdkLaunchActivity({
		path: { projectId: project(), enrollmentId, activityId },
	});
	if (result.data?.url) return { url: result.data.url };
	const error = (result.error as { error?: { code?: unknown; details?: unknown } } | undefined)
		?.error;
	const details = error?.details as { providerMessage?: unknown } | undefined;
	const message = typeof details?.providerMessage === "string" ? details.providerMessage : null;
	switch (error?.code) {
		case "PROVIDER_COURSE_WITHDRAWN":
			return { problem: "withdrawn", message: null };
		case "CONTENT_CONNECTION_MISSING":
		case "LAB_PROVIDER_NOT_READY":
		case "PROVIDER_CREDENTIAL_REFUSED":
			return { problem: "not-connected", message: null };
		case "PROVIDER_REFUSED":
			return { problem: "refused", message };
		default:
			return { problem: "unavailable", message: null };
	}
}

/** Reads the user's progress in a provider's course back from the provider, and records it. */
export async function syncProviderProgress(
	enrollmentId: string,
	activityId: string,
): Promise<void> {
	await syncActivityProgress({
		path: { projectId: project(), enrollmentId, activityId },
	});
}

// --- Hands-on labs ------------------------------------------------------------
//
// A `lab` activity is work the user does in the real product. In `check` mode
// each step has a "Check my work" button: Monopane asks the project's own
// backend whether this user has done it (a signed request; see
// seed/lab-check-endpoint.mjs) and records the answer. In `embed` mode the
// lab runs at a lab provider and is shown in a frame; the project's backend
// reports it done.

/** Where a user stands on one step of a lab. */
export type LabStepStanding = Pick<
	SdkLabStepStanding,
	"stepId" | "title" | "status" | "message" | "attempts" | "locked"
> & {
	/** Why there is no answer. `broken`: the person's place cannot be checked as it is. */
	error?: string | null;
};

/** Every step of a lab with where the user stands on it, or null when it cannot be read. */
export async function labStanding(
	enrollmentId: string,
	activityId: string,
): Promise<{ steps: LabStepStanding[]; completed: boolean } | null> {
	const result = await listLabChecks({
		path: { projectId: project(), enrollmentId, activityId },
		query: { limit: 1 },
	});
	return result.data ?? null;
}

/**
 * What came of pressing "Check my work": the check ran (whatever it found;
 * the page reads the result back), or why it did not.
 *
 * - `wait`: the step was checked too often in the last minute;
 * - `locked`: the steps are done in order and an earlier one has not passed;
 * - `unavailable`: the lab cannot be checked now (no check secret yet, or
 *   Monopane did not answer).
 */
export type LabCheckRun =
	| { ran: true }
	| { ran: false; problem: "wait" | "locked" | "unavailable"; retryAfter: number | null };

/** Asks Monopane to check one step of a lab for this enrollment. */
export async function runLabCheck(
	enrollmentId: string,
	activityId: string,
	stepId: string,
	runId?: string,
): Promise<LabCheckRun> {
	const result = await sdkRunLabCheck({
		path: { projectId: project(), enrollmentId, activityId },
		body: { stepId, ...(runId ? { runId } : {}) },
	});
	const status = result.response?.status ?? 0;
	if (status === 200 || status === 201) return { ran: true };
	const code = (result.error as { error?: { code?: unknown } } | undefined)?.error?.code;
	const retryAfter = Number(result.response?.headers.get("Retry-After"));
	if (status === 429) {
		return { ran: false, problem: "wait", retryAfter: retryAfter > 0 ? retryAfter : null };
	}
	// The page, read again, shows that the run is over.
	if (code === "RUN_ENDED" || code === "EXAM_RUN") return { ran: true };
	if (code === "STEP_LOCKED") return { ran: false, problem: "locked", retryAfter: null };
	return { ran: false, problem: "unavailable", retryAfter: null };
}

/** One go at a lab: its state, the place to work in, and each step with the hints opened in it. */
export interface LabRun {
	id: string;
	state: "preparing" | "ready" | "checking" | "ended" | "could_not_start";
	endReason: "ended" | "time_up" | "abandoned" | "removed" | null;
	error: string | null;
	mode: "practice" | "exam";
	attemptBack: "could_not_check" | "given_back" | "started_over" | null;
	/** How an exam went: this site is told whether the person passed, and the areas to work on. */
	result: { passed: boolean; areas: string[] } | null;
	hasEnvironment: boolean;
	endsAt: string | null;
	url: string | null;
	values: { name: string; value: string }[];
	steps: (LabStepStanding & { hintCount: number; hints: string[] })[];
}

/** Where a person stands on a lab that is done in runs. */
export interface LabPlace {
	hasEnvironment: boolean;
	run: LabRun | null;
	exam: {
		minutes: number;
		maxAttempts: number | null;
		attemptsUsed: number;
		retryAt: string | null;
		passed: boolean;
	} | null;
}

const LAB_RUNS = "/projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/runs";

/** The person's newest run of a lab and what an exam leaves them, or null when it cannot be read. */
export async function labPlace(enrollmentId: string, activityId: string): Promise<LabPlace | null> {
	// Newer than the SDK this site has.
	const { data } = await client.get<{ 200: LabPlace }>({
		security: [{ scheme: "bearer", type: "http" }],
		url: LAB_RUNS,
		path: { projectId: project(), enrollmentId, activityId },
		query: inLanguage(),
	});
	return data ?? null;
}

const LAB_WORK = {
	start: LAB_RUNS,
	reset: `${LAB_RUNS}/{runId}/reset`,
	end: `${LAB_RUNS}/{runId}/end`,
	hint: `${LAB_RUNS}/{runId}/steps/{stepId}/hints`,
};
export type LabWork = keyof typeof LAB_WORK;

/** What the page shows by itself once it is read again: the run is over, or the exam allows no other. */
const LAB_SHOWN = new Set([
	"RUN_ENDED",
	"EXAM_RUN",
	"EXAM_PASSED",
	"ATTEMPTS_EXHAUSTED",
	"EXAM_COOLDOWN",
	"NO_MORE_HINTS",
]);

/** Starts a run of a lab, puts its place back, ends it or opens a hint. Null when done, else why not. */
export async function workLab(
	work: LabWork,
	enrollmentId: string,
	activityId: string,
	at: { runId: string; stepId: string },
): Promise<{ retryAfter: number | null } | null> {
	const { response, error } = await client.post({
		security: [{ scheme: "bearer", type: "http" }],
		url: LAB_WORK[work],
		path: { projectId: project(), enrollmentId, activityId, ...at },
	});
	const code = (error as { error?: { code?: string } } | undefined)?.error?.code;
	if (response?.ok || (code && LAB_SHOWN.has(code))) return null;
	const retryAfter = Number(response?.headers.get("Retry-After"));
	return { retryAfter: response?.status === 429 && retryAfter > 0 ? retryAfter : null };
}

// --- Practice tasks -----------------------------------------------------------
//
// A practice task is graded by the project's own backend, which reports each
// attempt's result to Monopane.

/** The result of one attempt at a practice task, as the project's backend reported it. Plain text throughout. */
export type AssessmentResult = Pick<
	SdkAssessmentResult,
	| "id"
	| "attempt"
	| "passed"
	| "score"
	| "headline"
	| "fields"
	| "didWell"
	| "revisit"
	| "dimensions"
	| "generatedBy"
	| "reportedAt"
>;

/**
 * The latest result reported for this enrollment's practice task: null when
 * there is none yet, undefined when it cannot be read now.
 */
export async function latestPracticeResult(
	enrollmentId: string,
	activityId: string,
): Promise<AssessmentResult | null | undefined> {
	const result = await listAssessmentResults({
		path: { projectId: project(), enrollmentId, activityId },
		query: { limit: 1 },
	});
	if (!result.data) return undefined;
	return result.data.data[0] ?? null;
}

// --- Hand-ins -----------------------------------------------------------------
//
// Work graded by a person: the user hands in text, files or both, someone at
// the academy grades it in the admin area, and the lesson shows the grade.
// The site's key acts for the user's own enrollment, and never grades.

/**
 * One hand-in. Its text and its grade's words are plain text. Written out
 * because the types of SDK 0.6.0 leave out that `result` can be null.
 */
export interface HandIn {
	id: string;
	enrollmentId: string;
	activityId: string;
	userId: string;
	number: number;
	status: "waiting" | "passed" | "not_passed" | "done" | "replaced";
	text: string | null;
	files: HandInFile[];
	/** The grade, once graded: `score` is the points over the most, the feedback is `note`. */
	result: {
		passed: boolean;
		score: number | null;
		headline: string | null;
		note: string | null;
	} | null;
	gradedAt: string | null;
	handedInAt: string;
	/** What AI does with the work, when it does something: whom it is for, and when it read it. */
	ai?: { use: "practice" | "counts"; readAt: string | null };
}

/** This enrollment's hand-ins for an activity, newest first; undefined when they cannot be read now. */
export async function listHandIns(
	enrollmentId: string,
	activityId: string,
): Promise<HandIn[] | undefined> {
	const result = await sdkListHandIns({
		path: { projectId: project(), enrollmentId, activityId },
		query: { limit: 100 },
	});
	return result.data?.data;
}

/** A user's hand-ins that wait, were passed or were not, across their courses (`analytics:read`). */
export async function listUserHandIns(userId: string): Promise<HandIn[]> {
	const read = (status: Exclude<HandIn["status"], "done" | "replaced">) =>
		all(async (cursor) => {
			const result = await listProjectHandIns({
				path: { projectId: project() },
				query: { userId, status, limit: 100, cursor },
			});
			return result.data ?? { data: [], nextCursor: null, hasMore: false };
		});
	return (await Promise.all([read("waiting"), read("not_passed"), read("passed")])).flat();
}

/**
 * Handing in did not go through: Monopane's error code (`FILE_NOT_ACCEPTED`,
 * `ALREADY_PASSED`, `TOO_MANY_FILES` ...), or "unavailable".
 */
export class HandInRefused extends Error {
	constructor(readonly code: string) {
		super(`The hand-in was refused: ${code}`);
		this.name = "HandInRefused";
	}
}

const handInRefusal = (result: { error?: unknown }) => {
	const code = (result.error as { error?: { code?: unknown } } | undefined)?.error?.code;
	return new HandInRefused(typeof code === "string" ? code : "unavailable");
};

/**
 * Hands in for this enrollment: each file sent to Monopane first (an address,
 * then the bytes, from this server), then the text and the files. `type` is
 * each file's type as the page worked it out; Monopane checks the bytes.
 */
export async function handIn(
	enrollmentId: string,
	activityId: string,
	text: string,
	files: { file: File; type: CreateHandInFile["contentType"] }[],
): Promise<HandIn> {
	const path = { projectId: project(), enrollmentId, activityId };
	const fileIds: string[] = [];
	for (const { file, type } of files) {
		const started = await createHandInFile({
			path,
			body: { name: file.name, contentType: type, size: file.size },
		});
		if (!started.data) throw handInRefusal(started);
		// The address is the authority: only the headers Monopane named go with it.
		const sent = await fetch(started.data.uploadUrl, {
			method: "PUT",
			body: file,
			headers: started.data.headers ?? {},
		});
		if (!sent.ok) throw new HandInRefused("unavailable");
		fileIds.push(started.data.id);
	}
	const made = await createHandIn({
		path,
		body: { ...(text.trim() ? { text } : {}), ...(fileIds.length > 0 ? { fileIds } : {}) },
	});
	if (!made.data) throw handInRefusal(made);
	return made.data;
}

/** A five-minute address that serves a file of this enrollment's hand-in; null when there is none. */
export async function handInFileUrl(
	enrollmentId: string,
	handInId: string,
	fileId: string,
): Promise<string | null> {
	const result = await getHandInFileUrl({
		path: { projectId: project(), enrollmentId, handInId, fileId },
	});
	return result.data?.url ?? null;
}

// --- Work that is watched and signed --------------------------------------------
//
// A user asks an assessor, who gets a link by email and signs on this site.
// Newer than the SDK this site has, so asked by address.

interface ScoringCriterion {
	id: string;
	label: string;
	description?: string;
	graderNote?: string;
	levels?: { label: string; description?: string }[];
}

/** One request to an assessor. What they wrote is plain text. */
export interface Observation {
	id: string;
	status: "asked" | "signed" | "ended" | "withdrawn";
	assessor: { name: string | null };
	scoringGuide: { criteria: ScoringCriterion[] };
	signOff: { observedOn: string; place: string; signedName: string | null } | null;
	result: {
		passed: boolean;
		note?: string | null;
		dimensions: { id: string; level: number; rationale?: string | null }[];
	} | null;
	expiresAt: string;
	createdAt: string;
}

/** This enrollment's requests, newest first, and whom the person may ask now. */
export interface Observations {
	data: Observation[];
	assessors: { id: string; name: string }[];
}

export async function listObservations(
	enrollmentId: string,
	activityId: string,
): Promise<Observations | undefined> {
	const result = await client.get<{ 200: Observations }>({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/observations",
		path: { projectId: project(), enrollmentId, activityId },
	});
	return result.data;
}

/** Null once the assessor has the link, else the refusal's code. */
export async function askAssessor(
	enrollmentId: string,
	activityId: string,
	assessor: string,
): Promise<string | null> {
	const result = await client.post({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/observations",
		path: { projectId: project(), enrollmentId, activityId },
		body: { assessor },
		headers: { "Content-Type": "application/json" },
	});
	return refusalOf(result);
}

/** Null once the link has stopped, else the refusal's code. */
export async function withdrawObservation(
	enrollmentId: string,
	observationId: string,
): Promise<string | null> {
	const result = await client.post({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/observations/{observationId}/withdraw",
		path: { projectId: project(), enrollmentId, observationId },
	});
	return refusalOf(result);
}

/** What an assessor's link asks of them. */
export interface SignOffRequest {
	person: string;
	activity: string;
	course: string;
	language: string | null;
	instructions: string;
	scoringGuide: { criteria: ScoringCriterion[] };
	knownBy: "signed_in" | "link";
}

export interface SignOffBody {
	criteria: { id: string; level?: number; cannotJudge?: true; reason?: string }[];
	note: string;
	observedOn: string;
	place: string;
	signedName: string;
}

/**
 * The link's token is all an assessor needs: this site's key is never sent.
 * Someone signed in here is asked for as themself, which Monopane records.
 */
const signOffCall = (token: string) => ({
	...(personInHand() ? { security: [{ scheme: "bearer", type: "http" } as const] } : {}),
	url: "/sign-offs/{token}",
	path: { token },
});

/** What the link asks, or the refusal's code. */
export async function readSignOff(token: string): Promise<SignOffRequest | string> {
	const result = await client.get<{ 200: SignOffRequest }>(signOffCall(token));
	return result.data ?? refusalOf(result) ?? "";
}

/** Null once signed, else the refusal's code. */
export async function sendSignOff(token: string, body: SignOffBody): Promise<string | null> {
	const result = await client.post({
		...signOffCall(token),
		body: { ...body },
		headers: { "Content-Type": "application/json" },
	});
	return refusalOf(result);
}

// --- Learning paths -----------------------------------------------------------
//
// A path is courses in order that end in a credential.

export type Path = Pick<
	SdkPath,
	| "id"
	| "title"
	| "slug"
	| "description"
	| "imageUrl"
	| "status"
	| "sequential"
	| "courses"
	| "access"
>;

/** `to_buy`: the course has a price and the user has not bought it. */
export type PathCourseState = "completed" | "in_progress" | "not_started" | "locked" | "to_buy";

/** Published paths, newest first. */
export function listPublishedPaths(): Promise<Path[]> {
	const language = inLanguage();
	return cached(`paths@${language.language ?? ""}`, () =>
		all(async (cursor) => {
			const { data } = await listPaths({
				throwOnError: true,
				path: { projectId: project() },
				query: { status: "published", limit: 100, cursor, ...language },
			});
			return data;
		}),
	);
}

/**
 * The published path with this slug, or null. From the list of paths, then
 * asked for by its slug, as a course is, so a path published a moment ago is
 * found at once.
 */
export async function getPublishedPath(slug: string): Promise<Path | null> {
	if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug) || slug.length > 255) return null;
	const listed = (await listPublishedPaths().catch(() => [])).find((p) => p.slug === slug);
	if (listed) return listed;
	const language = inLanguage();
	return cached(`path:${slug}@${language.language ?? ""}`, async () => {
		const { data } = await listPaths({
			throwOnError: true,
			path: { projectId: project() },
			query: { status: "published", slug, limit: 1, ...language },
		});
		return data.data[0] ?? null;
	});
}

// --- Searching the catalogue --------------------------------------------------

/** The most characters a search may have. */
export const SEARCH_MAX_LENGTH = 200;

/** A course or learning path a search found, best first. */
export type SearchHit = ContentSearchHit;

/**
 * The published courses and paths that match the words, best first (with a
 * topic, its courses only). Not kept in this site's memory: searches vary
 * without end, and Monopane keeps a repeat for a few seconds itself.
 */
export async function searchCatalog(
	query: string,
	options: { tag?: string; kind?: "course" | "path"; limit?: number } = {},
): Promise<SearchHit[]> {
	// The same for everyone, so asked as nobody: Monopane keeps a repeat only for the key.
	const { data } = await asNobody(() =>
		searchContent({
			throwOnError: true,
			path: { projectId: project() },
			query: {
				q: query.slice(0, SEARCH_MAX_LENGTH),
				limit: options.limit ?? 50,
				...(options.tag ? { tag: options.tag } : {}),
				...(options.kind ? { kind: options.kind } : {}),
				...inLanguage(),
			},
		}),
	);
	return data.data;
}

/** The user's path enrollments, each with where they stand in every course. */
export async function listPathEnrollments(userId: string): Promise<PathEnrollment[]> {
	const enrollments = await all(async (cursor) => {
		const { data } = await listUserPathEnrollments({
			throwOnError: true,
			path: { projectId: project(), userId },
			query: { limit: 100, cursor },
		});
		return data;
	});
	return enrollments.filter((enrollment) => enrollment.status !== "dropped");
}

/**
 * Enrol the user in a path, which enrols them in its required courses
 * (in a sequential one, those they can start now). Enrolling twice returns
 * the path enrollment that already exists.
 */
export async function enrolInPath(userId: string, pathId: string): Promise<void> {
	const existing = (await listPathEnrollments(userId)).find((e) => e.pathId === pathId);
	if (existing) return;
	const created = await createPathEnrollment({
		path: { projectId: project(), pathId },
		body: { userId },
	});
	if (created.data || created.response?.status === 409) return;
	throw new Error(`Could not enroll in the path (${created.response?.status}).`);
}

/** The credential for a completed path enrollment. Asking again returns the same one. */
export async function issuePathCredential(pathEnrollmentId: string): Promise<Credential | null> {
	const result = await sdkIssuePathCredential({
		path: { projectId: project(), pathEnrollmentId },
	});
	return result.data ?? null;
}

// --- Selling a course ---------------------------------------------------------
//
// A course with a price is bought through the project's own Stripe account:
// Monopane makes the payment page, and enrols the user once it is paid.

/** Whether enrolling in the course takes a payment. An API too old to say leaves it open. */
export function isPaid(item: Course | Path): boolean {
	return item.access === "paid";
}

/**
 * The prices a course (or, with `on` "path", a learning path) is on sale at.
 * Empty when it has none, and also when the site's API key may not read them
 * (it needs the scope offers:read): the page then says it is not on sale,
 * rather than failing.
 */
export function listOffers(id: string, on: "course" | "path" = "course"): Promise<Offer[]> {
	return cached(`offers:${id}`, async () => {
		const result = await sdkListOffers({
			path: { projectId: project() },
			query: { [on === "path" ? "pathId" : "courseId"]: id, status: "active", limit: 100 },
		});
		if (result.data) return result.data.data;
		if (result.response?.status === 403) return [];
		throw new Error(`Could not read the course's prices (${result.response?.status}).`);
	});
}

/**
 * Every price on sale in the academy, for the catalogue: one read (of every
 * page) for all its courses rather than one a course. Empty when the site's
 * key may not read prices, as for `listOffers`.
 */
export function listAllOffers(): Promise<Offer[]> {
	return cached("offers", async () => {
		try {
			return await all(async (cursor) => {
				const result = await sdkListOffers({
					path: { projectId: project() },
					query: { status: "active", limit: 100, ...(cursor ? { cursor } : {}) },
				});
				if (result.data) return result.data;
				if (result.response?.status === 403) throw FORBIDDEN;
				throw new Error(`Could not read the site's prices (${result.response?.status}).`);
			});
		} catch (error) {
			if (error === FORBIDDEN) return [];
			throw error;
		}
	});
}
const FORBIDDEN = new Error("offers:read");

export type Checkout =
	/** Send the user to `url` to pay. */
	| { url: string }
	/** They have the course already: paid for, or enrolled some other way. */
	| { already: true }
	/** An earlier payment of theirs for it is still on its way (a bank debit takes days). */
	| { pending: true }
	/** The course needs others completed first: those still to complete, in order. */
	| { waiting: string[] }
	/** It cannot be bought right now. `reason` is for the site's log, not for the user. */
	| { refused: string };

/**
 * Start a payment for an offer. Stripe sends the user back to `successUrl`
 * once they have paid (`{ORDER_ID}` in it becomes the order's ID) or to
 * `cancelUrl` if they leave. Both must be addresses of this site that
 * Monopane knows for the project.
 */
export async function startCheckout(
	userId: string,
	offerId: string,
	urls: { successUrl: string; cancelUrl: string },
	/**
	 * Seats for a team: delivered as access codes, or for an LMS as the
	 * user's dispatch (`dispatchId` adds to one); the user enrolled in nothing.
	 */
	team?: { seats: number; seatsFor?: string; accessCodeId?: string; dispatchId?: string },
): Promise<Checkout> {
	const result = await createCheckoutSession({
		path: { projectId: project() },
		body: { offerId, userId, ...urls, ...team },
	});
	if (result.data) return { url: result.data.url };
	const error = (result.error as { error?: { code?: unknown; message?: unknown } } | undefined)
		?.error;
	const code = typeof error?.code === "string" ? error.code : "";
	if (code === "ALREADY_PURCHASED" || code === "ALREADY_ENROLLED") return { already: true };
	if (code === "PAYMENT_PENDING") return { pending: true };
	if (code === "PREREQUISITES_NOT_MET") return { waiting: unmetPrerequisites(result.error) ?? [] };
	return {
		refused: `${result.response?.status ?? "no answer"} ${code}: ${
			typeof error?.message === "string" ? error.message : "no reason given"
		}`,
	};
}

/** What redeeming an access code did: where it let the user in, or why not. */
export type Redeemed = { courseId: string | null; pathId: string | null } | { refused: string };

/**
 * Redeem an access code for the signed-in user: Monopane enrols them in its
 * course or path, past the price. `refused` is Monopane's reason, by its
 * code (CODE_NOT_FOUND, CODE_FULL, ...), for the page to say in its words.
 */
export async function redeemAccessCode(userId: string, code: string): Promise<Redeemed> {
	const result = await sdkRedeemAccessCode({
		path: { projectId: project() },
		body: { code, userId },
	});
	if (result.data) return { courseId: result.data.courseId, pathId: result.data.pathId };
	const error = (result.error as { error?: { code?: unknown } } | undefined)?.error;
	return { refused: typeof error?.code === "string" ? error.code : "UNKNOWN" };
}

// --- Seats bought for a team ---------------------------------------------------

/** Access codes a user bought as seats for others: each a set of one-person codes. */
export type BoughtCode = AccessCode;

/** One seat: its code, and where it went. */
export type Seat = AccessCodeValue;

/** Someone who used a seat, and how far they are in the course. Nothing else of theirs. */
export type SeatUser = AccessCodeRedemption;

/** Seats a user bought for their organization's own LMS, as Monopane gives them. */
export type BoughtDispatch = Dispatch;

/** A person the buyer's LMS sent, by the name it gave, and how far they are. */
export type LmsPerson = DispatchUser;

/**
 * The seats a user bought for their own LMS, newest first. Empty when they
 * bought none, and when Monopane will not say.
 */
export async function listBoughtDispatches(userId: string): Promise<BoughtDispatch[]> {
	const result = await listDispatches({
		path: { projectId: project() },
		query: { buyerId: userId, limit: 100 },
	});
	if (result.data) return result.data.data;
	if (result.response?.status === 403) return [];
	throw new Error(`Could not read the seats bought (${result.response?.status}).`);
}

/** The people the buyer's LMS sent through their seats. */
export function lmsPeopleOf(dispatchId: string): Promise<LmsPerson[]> {
	return all(async (cursor) => {
		const result = await listDispatchUsers({
			path: { projectId: project(), dispatchId },
			query: { limit: 100, ...(cursor ? { cursor } : {}) },
		});
		if (result.data) return result.data;
		throw new Error(`Could not read who used the seats (${result.response?.status}).`);
	});
}

/**
 * A set-up link for whoever runs the buyer's LMS: shown once. Monopane
 * checks the user is the buyer; null when it refused.
 */
export async function lmsSetupLink(
	userId: string,
	dispatchId: string,
): Promise<{ url: string; expiresAt: string } | null> {
	const result = await createDispatchSetupLink({
		path: { projectId: project(), dispatchId },
		body: { byUserId: userId },
	});
	if (result.data) return result.data;
	console.error(`A set-up link could not be made (${result.response?.status}).`);
	return null;
}

/**
 * The seats a user bought, newest first: their single-use codes (a shared
 * code an admin named them the buyer of has no seats to hand out). Empty
 * when they bought none, and when Monopane will not say.
 */
export async function listBoughtCodes(userId: string): Promise<BoughtCode[]> {
	const result = await listAccessCodes({
		path: { projectId: project() },
		query: { buyerId: userId, limit: 100 },
	});
	if (result.data) return result.data.data.filter((code) => code.kind === "single_use");
	if (result.response?.status === 403) return [];
	throw new Error(`Could not read the seats bought (${result.response?.status}).`);
}

/** Every seat of a bought code, and who used each. */
export async function seatsOf(accessCodeId: string): Promise<{ seats: Seat[]; users: SeatUser[] }> {
	const path = { projectId: project(), accessCodeId };
	const query = (cursor?: string) => ({ limit: 100, ...(cursor ? { cursor } : {}) });
	const pageOf = <T>(result: { data?: Page<T>; response?: Response }): Page<T> => {
		if (result.data) return result.data;
		throw new Error(`Could not read the seats (${result.response?.status}).`);
	};
	const [seats, users] = await Promise.all([
		all(async (cursor) => pageOf(await listAccessCodeValues({ path, query: query(cursor) }))),
		all(async (cursor) => pageOf(await listAccessCodeRedemptions({ path, query: query(cursor) }))),
	]);
	return { seats, users };
}

/**
 * Emails one seat for the user who bought it, or replaces its code. Monopane
 * writes the email itself (the course, the buyer's name and `link`) and
 * checks the user is the buyer. Null when done; otherwise Monopane's reason,
 * by its code (`CODE_USED`, `EMAIL_LIMIT`, ...).
 */
export async function handOutSeat(
	userId: string,
	accessCodeId: string,
	code: string,
	what: { send: { email: string; link: string } } | { replace: true },
): Promise<string | null> {
	const path = { projectId: project(), accessCodeId, code };
	const result =
		"send" in what
			? await sendAccessCodeValue({ path, body: { byUserId: userId, ...what.send } })
			: await replaceAccessCodeValue({ path, body: { byUserId: userId } });
	if (result.response?.ok) return null;
	const error = (result.error as { error?: { code?: unknown } } | undefined)?.error;
	return typeof error?.code === "string" ? error.code : "UNKNOWN";
}

/**
 * The order a user comes back from paying. Reading it also makes Monopane
 * check with Stripe, so a payment is seen here even when Stripe's own
 * message about it has not arrived yet. Null when it cannot be read: no such
 * order, or someone else's.
 */
export async function readOrder(orderId: string): Promise<Order | null> {
	if (!/^ord_[a-z0-9]{10,64}$/.test(orderId)) return null;
	const result = await getOrder({
		path: { projectId: project(), orderId },
	});
	return result.data ?? null;
}

// --- Brand ------------------------------------------------------------------

/**
 * The project's branding, as set in Monopane for this environment, checked
 * value by value (src/lib/brand.ts). Read on every request and kept only a
 * few seconds, so a change in the console shows on the next page. Nothing
 * set (NO_BRAND) when Monopane has none, when the API is too old to have
 * branding, or when it cannot be read: the site then looks as its settings
 * and stylesheet say, rather than failing.
 */
export function readBranding(): Promise<Brand> {
	return cached(
		"branding",
		async () => {
			try {
				const result = await getBranding({
					path: { projectId: project() },
				});
				return result.data ? toBrand(result.data) : { ...NO_BRAND };
			} catch (error) {
				console.error("Could not read the project's branding:", error);
				return { ...NO_BRAND };
			}
		},
		BRAND_CACHE_SECONDS,
		NEVER_STALE,
	);
}

// --- Template settings --------------------------------------------------------

/**
 * The academy's settings when Monopane runs it from a template
 * (src/lib/settings.ts): kept as the branding is. A change made in the admin
 * area clears what is kept (`forgetContent`), so it shows on the next page.
 * With `preview`, their draft. The answer as Monopane gives it; the caller
 * checks every value. Null when it cannot be read: the academy then keeps
 * its defaults rather than failing.
 */
export function readTemplateSettings(preview: boolean): Promise<unknown | null> {
	return cached(
		`template-settings:${preview}`,
		() => loadTemplateSettings(preview),
		BRAND_CACHE_SECONDS,
		NEVER_STALE,
	);
}

/** The template's settings as Monopane has them now, never a kept copy; null when they cannot be read. */
export async function loadTemplateSettings(preview: boolean): Promise<unknown | null> {
	try {
		const result = await getTemplateSettings({
			path: { projectId: project() },
			// In the shape this code reads, whatever Monopane stores.
			query: {
				settingsVersion: SETTINGS_VERSION,
				...(preview ? { preview: "true" } : {}),
			},
		});
		return result.data ?? null;
	} catch (error) {
		console.error("Could not read the site's settings:", error);
		return null;
	}
}

// --- Credentials ------------------------------------------------------------

/** The credential for a completed enrollment. Asking again returns the same one. */
export async function issueCredential(enrollmentId: string): Promise<Credential | null> {
	const result = await createCredential({ path: { projectId: project(), enrollmentId } });
	return result.data ?? null;
}

/** What anyone may know about a credential code. Needs no API key. */
export async function verify(code: string): Promise<CredentialVerification> {
	const { data } = await verifyCredential({ throwOnError: true, path: { code } });
	return data;
}

/**
 * A valid credential as a signed Open Badge: a compact JWS, the text of a
 * `.jwt` file. Null when there is none (an unknown or revoked code, or a
 * Monopane that does not sign badges). Needs no API key.
 */
export async function openBadge(code: string): Promise<string | null> {
	const result = await getOpenBadge({
		path: { code },
		parseAs: "text",
	});
	return result.response?.status === 200 && typeof result.data === "string" ? result.data : null;
}

// --- A user's own agent -------------------------------------------------------
//
// Keys a signed-in user gives their own AI agent, to use the project's
// connector for users (lib/agent.ts). Each acts as that user only, and lasts
// until it is revoked.

export interface AgentKey {
	id: string;
	name: string;
	/** The first characters of the key, to tell keys apart. */
	prefix: string;
	createdAt: string;
}

/** A key just made: `rawKey` is the key itself, shown to the user once and kept nowhere. */
export type NewAgentKey = AgentKey & { rawKey: string };

/** How many keys a user may have at once (Monopane's limit). */
export const MAX_AGENT_KEYS = 10;

function agentKeyOf(key: AgentKey): AgentKey {
	return { id: key.id, name: key.name, prefix: key.prefix, createdAt: key.createdAt };
}

/** The user's active keys, newest first. */
export async function listAgentKeys(userId: string): Promise<AgentKey[]> {
	const { data } = await listUserApiKeys({
		path: { projectId: project(), userId },
		throwOnError: true,
	});
	return data.data.map(agentKeyOf);
}

/** Makes a key for the user; null when they already have as many as they may. */
export async function makeAgentKey(userId: string, name: string): Promise<NewAgentKey | null> {
	const result = await createUserApiKey({
		path: { projectId: project(), userId },
		body: { name },
	});
	if (result.data) return { ...agentKeyOf(result.data), rawKey: result.data.rawKey };
	if (result.response?.status === 409) return null;
	throw new Error(`Could not make a key (${result.response?.status}).`);
}

/** Revokes one of the user's keys. Revoking one already gone is not an error. */
export async function revokeAgentKey(userId: string, keyId: string): Promise<void> {
	const result = await deleteUserApiKey({
		path: { projectId: project(), userId, keyId },
	});
	const status = result.response?.status ?? 0;
	if (status !== 200 && status !== 404) throw new Error(`Could not revoke the key (${status}).`);
}

// --- Agents added by the connector's address -------------------------------
//
// An agent that adds the connector by its address alone asks Monopane to
// connect, and Monopane sends the person to this site's connect page
// (`/connect`, lib/pages.ts). The site signs them in its own way and answers
// as them, allowed or refused; the agent then acts as that user
// only, until they disconnect it.

/** An agent's request to connect, as the connect page shows it. */
export interface ConnectRequest {
	id: string;
	/** The agent's app, as it named itself: nobody has checked it. */
	clientName: string;
	/** Where the person goes back to with the answer. */
	redirectHost: string;
}

/** An agent the user allowed. */
export interface ConnectedAgent {
	id: string;
	clientName: string;
	redirectHost: string;
	connectedAt: string;
}

/** The request, or null when there is none, or it was answered or ended. */
export async function connectRequest(requestId: string): Promise<ConnectRequest | null> {
	const result = await getConnectorRequest({
		path: { projectId: project(), requestId },
	});
	if (result.data) {
		const { id, clientName, redirectHost } = result.data;
		return { id, clientName, redirectHost };
	}
	const status = result.response?.status ?? 0;
	if (status === 404 || status === 409) return null;
	throw new Error(`Could not read the request to connect (${status}).`);
}

/**
 * Allows the request for the user, or refuses it. Returns where to send the
 * browser (the agent's own address, with the answer), or null when the
 * request has ended.
 */
export async function answerConnectRequest(
	requestId: string,
	answer: { userId: string } | { refused: true },
): Promise<string | null> {
	const result = await answerConnectorRequest({
		path: { projectId: project(), requestId },
		body: answer,
	});
	if (result.data) return result.data.redirectTo;
	const status = result.response?.status ?? 0;
	if (status === 404 || status === 409) return null;
	throw new Error(`Could not answer the request to connect (${status}).`);
}

/** The agents the user allowed, newest first. */
export async function listConnectedAgents(userId: string): Promise<ConnectedAgent[]> {
	const { data } = await listConnectorGrants({
		path: { projectId: project(), userId },
		throwOnError: true,
	});
	return data.data.map(({ id, clientName, redirectHost, connectedAt }) => ({
		id,
		clientName,
		redirectHost,
		connectedAt,
	}));
}

/** Disconnects one of the user's agents. One already gone is not an error. */
export async function disconnectAgent(userId: string, grantId: string): Promise<void> {
	const result = await deleteConnectorGrant({
		path: { projectId: project(), userId, grantId },
	});
	const status = result.response?.status ?? 0;
	if (status !== 204 && status !== 404)
		throw new Error(`Could not disconnect the agent (${status}).`);
}

// --- Exercises done with one's own agent (#1400) ------------------------------

/** One exercise of "Learn with your agent", as the person has it. */
export interface AgentExercise {
	id: string;
	lessonId: string;
	objective: string;
	kind: "explain" | "catch_mistake" | "playbook";
	state: "open" | "after_lesson" | "lesson_not_open" | "done";
	task: string | null;
	answer: { answer: string; why: string | null; correction: string | null } | null;
	goodAnswer: string[] | null;
	correction: string | null;
}

/** The exercises of the person's enrollment, read as them: nobody else is given their words. */
export async function agentExercises(enrollmentId: string): Promise<AgentExercise[]> {
	// Newer than the SDK this site has.
	const { data } = await client.get<{ 200: { exercises: AgentExercise[] } }, unknown, true>({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/agent-exercises",
		path: { projectId: project(), enrollmentId },
		throwOnError: true,
	});
	return data.exercises;
}

/** The playbook of an enrollment, as the person reads it on the site. */
export interface Playbook {
	state: "off" | "not_open" | "open";
	limits: string | null;
	starter: string | null;
	body: string | null;
	findings:
		| {
				kind: "disagrees" | "planted_mistake" | "not_allowed";
				quote: string;
				course: string | null;
				why: string;
		  }[]
		| null;
	approvedAt: string | null;
	approvedBody: string | null;
	courseChanged: boolean;
	updatedAt: string | null;
}

// Newer than the SDK this site has, so asked by their address.
const playbookCall = (enrollmentId: string, after = "") => ({
	security: [{ scheme: "bearer", type: "http" }] as const,
	url: `/projects/{projectId}/enrollments/{enrollmentId}/playbook${after}`,
	path: { projectId: project(), enrollmentId },
});
const json = { "Content-Type": "application/json" };

export async function playbookOf(enrollmentId: string): Promise<Playbook> {
	const { data } = await client.get<{ 200: Playbook }, unknown, true>({
		...playbookCall(enrollmentId),
		throwOnError: true,
	});
	return data;
}

/** Why Monopane refused, or null when it did not. */
const refusalOf = (result: { error?: unknown; response?: Response }): string | null =>
	result.response?.ok
		? null
		: ((result.error as { error?: { code?: string } } | undefined)?.error?.code ??
			String(result.response?.status ?? 0));

/** Keeps the words and checks them against the course. They are kept even when the check is refused. */
export async function savePlaybook(enrollmentId: string, body: string): Promise<string | null> {
	return refusalOf(
		await client.put({ ...playbookCall(enrollmentId), body: { body }, headers: json }),
	);
}

export async function approvePlaybook(
	enrollmentId: string,
	updatedAt: string,
): Promise<string | null> {
	return refusalOf(
		await client.post({
			...playbookCall(enrollmentId, "/approve"),
			body: { updatedAt },
			headers: json,
		}),
	);
}

/** The approved playbook as a zip with its SKILL.md; null when there is none. */
export async function playbookFile(enrollmentId: string): Promise<Blob | null> {
	const result = await client.get({ ...playbookCall(enrollmentId, "/skill"), parseAs: "blob" });
	return result.response?.status === 200 ? (result.data as Blob) : null;
}

// --- Required training ------------------------------------------------------
//
// A course or path the academy requires of a user, with a due date (and, for
// training that recurs, a renewal), and a statement the user confirms.
// It is read as the user; when Monopane will not say, the page says it could
// not be loaded.

/** The user's current required training. Throws when it cannot be read, which is not "none". */
export async function listMyAssignments(userId: string): Promise<Assignment[]> {
	const result = await listUserAssignments({
		path: { projectId: project(), userId },
		query: { limit: 100 },
	});
	if (!result.data) {
		throw new Error(`Monopane answered ${result.response?.status} for a user's assignments.`);
	}
	return result.data.data;
}

/**
 * The people whose manager is this user, from what the company's HR system
 * or directory says, and with `indirect` their reports' reports too. Empty
 * for someone who manages no one, and when the Monopane this site uses is
 * too old to know managers. `limit` 1 only asks whether there is anyone.
 */
export async function listMyTeam(
	userId: string,
	limit = 100,
	indirect = false,
): Promise<TeamMember[]> {
	const members: TeamMember[] = [];
	let cursor: string | undefined;
	do {
		const result = await listUserReports({
			path: { projectId: project(), userId },
			query: {
				limit: Math.min(limit, 100),
				...(cursor ? { cursor } : {}),
				...(indirect ? { include: "indirect" } : {}),
			},
		});
		const page = result.data;
		if (!page) return members;
		members.push(...page.data);
		cursor =
			page.hasMore && page.nextCursor && members.length < limit ? page.nextCursor : undefined;
	} while (cursor);
	return members.slice(0, limit);
}

/** Whether anyone reports to this user; false when Monopane cannot say. */
export async function managesSomeone(userId: string): Promise<boolean> {
	return (await listMyTeam(userId, 1).catch(() => [])).length > 0;
}

/**
 * Emails a reminder of their required training: to the named people on the
 * user's team (of everything they have still to do), or to everyone on it
 * with something overdue (of that). Monopane sends each person at most one
 * a day for the same training, and none to someone deactivated.
 */
export async function remindMyTeam(
	userId: string,
	userIds: string[] | null,
	indirect: boolean,
): Promise<{ sent: number; skipped: number }> {
	const result = await remindUserReports({
		path: { projectId: project(), userId },
		body: { ...(userIds ? { userIds } : {}), ...(indirect ? { include: "indirect" } : {}) },
	});
	if (!result.data) {
		throw new Error(`Could not send the reminders (${result.response?.status ?? "no answer"}).`);
	}
	return result.data;
}

/**
 * Records that the user confirmed an acknowledgement's statement, exactly as
 * the page showed it. `changed`: the statement is not the one shown any more.
 */
export async function acknowledge(
	enrollmentId: string,
	activityId: string,
	statement: string,
	language: string | null,
): Promise<"done" | "changed"> {
	const result = await createAcknowledgement({
		path: { projectId: project(), enrollmentId },
		body: { activityId, statement, ...(language ? { language } : {}) },
	});
	const status = result.response?.status ?? 0;
	if (status === 201) return "done";
	if (status === 409) return "changed";
	throw new Error(`Could not record the acknowledgement (${status}).`);
}

/** When the user last confirmed an acknowledgement; null when never, or when it cannot be read. */
export async function acknowledgedAt(
	enrollmentId: string,
	activityId: string,
): Promise<string | null> {
	const result = await listEnrollmentAcknowledgements({
		path: { projectId: project(), enrollmentId },
		query: { activityId, limit: 1 },
	});
	return result.data?.data[0]?.acknowledgedAt ?? null;
}

// --- Live sessions ---------------------------------------------------------------

/**
 * A time a live session activity runs, in the academy's own meeting tool or
 * in a Zoom meeting Monopane made for it (`meeting`, to those who run it).
 * `joinUrl` comes only with the person's own registration while they hold a
 * place.
 */
export type LiveSession = Pick<
	SdkLiveSession,
	| "id"
	| "courseId"
	| "lessonId"
	| "activityId"
	| "title"
	| "startsAt"
	| "endsAt"
	| "timeZone"
	| "durationMinutes"
	| "capacity"
	| "registered"
	| "waitlisted"
	| "placesLeft"
	| "joinUrl"
	| "location"
	| "host"
	| "recordingUrl"
	| "status"
	| "cancelledAt"
	| "cancelMessage"
> & {
	/** With a Zoom meeting: how much of the session someone must stay for to have attended. */
	attendancePercent?: number | null;
	meeting?: {
		state: "synced" | "pending" | "failed";
		reason: string | null;
		attendance: "waiting" | "read" | "unavailable";
		attendanceReason: string | null;
		unmatched: {
			participantId: string;
			name: string | null;
			email: string | null;
			minutes: number;
		}[];
	} | null;
};

/** A person's place in a session, or on its waiting list, and their attendance. */
export type LiveSessionRegistration = Pick<
	SdkLiveSessionRegistration,
	| "id"
	| "sessionId"
	| "activityId"
	| "enrollmentId"
	| "userId"
	| "status"
	| "waitlistPosition"
	| "cancelledBy"
	| "attendance"
	| "registeredAt"
	| "updatedAt"
> & { session?: LiveSession };

/** A live session activity's sessions that end from `from` (now) on, soonest first; no join link. */
export async function activitySessions(
	ids: { courseId: string; lessonId: string; activityId: string },
	from?: string,
): Promise<LiveSession[]> {
	const result = await listActivityLiveSessions({
		path: { projectId: project(), ...ids },
		query: from ? { from } : {},
	});
	if (!result.data) throw new Error(`Could not read the sessions (${result.response?.status}).`);
	return result.data.data;
}

/** An enrollment's registrations, newest first, each with its session. */
export async function enrollmentSessions(enrollmentId: string): Promise<LiveSessionRegistration[]> {
	const result = await listEnrollmentLiveSessions({
		path: { projectId: project(), enrollmentId },
	});
	if (!result.data) {
		throw new Error(`Could not read the registrations (${result.response?.status}).`);
	}
	return result.data.data;
}

/** A user's coming sessions across courses, soonest first: what "My learning" lists. */
export async function userSessions(userId: string): Promise<LiveSessionRegistration[]> {
	const result = await listUserLiveSessions({
		path: { projectId: project(), userId },
	});
	return result.data?.data ?? [];
}

/**
 * Registers the enrollment's user for a session (or puts them on its waiting
 * list), or cancels their place: null when Monopane did it, else its
 * refusal's code for the page to put in words.
 */
export async function changeSessionPlace(
	method: "put" | "delete",
	enrollmentId: string,
	sessionId: string,
): Promise<string | null> {
	const change = method === "put" ? registerForLiveSession : cancelLiveSessionRegistration;
	const result = await change({ path: { projectId: project(), enrollmentId, sessionId } });
	const status = result.response?.status ?? 0;
	if (status >= 200 && status < 300) return null;
	if (status >= 500 || status === 0)
		throw new Error(`Monopane did not take the change (${status}).`);
	return (result.error as { error?: { code?: string } } | undefined)?.error?.code ?? String(status);
}

/** The registered person's calendar file; null when they hold no place in the session. */
export async function sessionCalendar(
	enrollmentId: string,
	sessionId: string,
): Promise<string | null> {
	const result = await getLiveSessionCalendar({
		path: { projectId: project(), enrollmentId, sessionId },
		parseAs: "text",
	});
	return result.response?.status === 200 && typeof result.data === "string" ? result.data : null;
}

// --- A course's discussion -----------------------------------------------------

/** A post of a course's discussion, as the enrollment's user may see it. */
export type DiscussionPost = Pick<
	SdkDiscussionPost,
	| "id"
	| "courseId"
	| "lessonId"
	| "threadId"
	| "author"
	| "body"
	| "status"
	| "editedAt"
	| "mine"
	| "reportedByMe"
	| "createdAt"
>;

export type DiscussionThread = DiscussionPost & { replies: DiscussionPost[] };

export type DiscussionRead = Omit<EnrollmentDiscussion, "data"> & { data: DiscussionThread[] };

/** The course's threads, newest activity first, as the user may see them; null while it is off. */
export async function readDiscussion(
	enrollmentId: string,
	query: { lessonId?: string; threadId?: string; cursor?: string } = {},
): Promise<DiscussionRead | null> {
	const result = await listEnrollmentDiscussion({
		path: { projectId: project(), enrollmentId },
		query: { ...query, limit: 30 },
	});
	const status = result.response?.status ?? 0;
	if (status === 404 || status === 403) return null;
	if (!result.data) throw new Error(`Could not read the discussion (${status}).`);
	return result.data;
}

/**
 * A post, an edit, a delete or a report, as the enrollment's user: null when
 * Monopane made it, else its refusal's code for the page to put in words.
 */
async function discussionChange(
	change: Promise<{ error?: unknown; response?: Response }>,
): Promise<string | null> {
	const { error, response } = await change;
	const status = response?.status ?? 0;
	if (status >= 200 && status < 300) return null;
	if (status >= 500 || status === 0) throw new Error(`Monopane did not take the post (${status}).`);
	return (error as { error?: { code?: string } } | undefined)?.error?.code ?? String(status);
}

export function postInDiscussion(
	enrollmentId: string,
	post: { body: string; lessonId?: string; replyTo?: string },
): Promise<string | null> {
	return discussionChange(
		createDiscussionPost({ path: { projectId: project(), enrollmentId }, body: post }),
	);
}

export function editPost(
	enrollmentId: string,
	postId: string,
	body: string,
): Promise<string | null> {
	return discussionChange(
		updateDiscussionPost({ path: { projectId: project(), enrollmentId, postId }, body: { body } }),
	);
}

export function deletePost(enrollmentId: string, postId: string): Promise<string | null> {
	return discussionChange(
		deleteDiscussionPost({ path: { projectId: project(), enrollmentId, postId } }),
	);
}

export function reportPost(
	enrollmentId: string,
	postId: string,
	report: CreateDiscussionReport,
): Promise<string | null> {
	return discussionChange(
		reportDiscussionPost({ path: { projectId: project(), enrollmentId, postId }, body: report }),
	);
}

export type DiscussionSettings = Pick<SdkDiscussionSettings, "replyEmails" | "seenAt">;

/** Whether the user gets the daily email of new replies, and when they last looked at them. */
export async function discussionSettings(userId: string): Promise<DiscussionSettings> {
	const result = await getDiscussionSettings({
		path: { projectId: project(), userId },
	});
	return result.data ?? { replyEmails: true, seenAt: null };
}

export async function changeDiscussionSettings(
	userId: string,
	change: { replyEmails?: boolean; seenAt?: string },
): Promise<void> {
	const result = await updateDiscussionSettings({
		path: { projectId: project(), userId },
		body: change,
	});
	if (!result.response?.ok) {
		throw new Error(`Could not save the setting (${result.response?.status}).`);
	}
}

/** Replies by others in the user's threads and those they replied in, since they last looked. */
export async function newReplies(userId: string): Promise<DiscussionPost[]> {
	const result = await listDiscussionReplies({
		path: { projectId: project(), userId },
		query: { limit: 20 },
	});
	return result.data?.data ?? [];
}

// --- The survey after a course ----------------------------------------------------

/**
 * A question of the survey asked once a course is completed; the first is the
 * overall rating. One shape for every type, where the SDK has one per type:
 * the admin area's editor builds a question field by field.
 */
export interface SurveyQuestion {
	id: string;
	type: "rating" | "choice" | "text";
	text: string;
	required?: boolean;
	/** A rating's words for 1 and for 5. */
	lowLabel?: string;
	highLabel?: string;
	/** A choice's options, and whether several may be chosen. */
	options?: string[];
	multiple?: boolean;
}

/** The survey asked after an enrollment's course; null when it cannot be read. */
export async function enrollmentSurvey(enrollmentId: string): Promise<EnrollmentSurvey | null> {
	const result = await getEnrollmentSurvey({
		path: { projectId: project(), enrollmentId },
	});
	return result.data ?? null;
}

/**
 * Sends the person's answers. `refused`: Monopane did not take them (a
 * required question left out, or answered already).
 */
export async function answerSurvey(
	enrollmentId: string,
	answers: SurveyAnswer[],
): Promise<"done" | "refused"> {
	const result = await submitSurveyResponse({
		path: { projectId: project(), enrollmentId },
		body: { answers },
	});
	const status = result.response?.status ?? 0;
	if (status === 200 || status === 201) return "done";
	if (status === 409 || status === 422) return "refused";
	throw new Error(`Could not save the survey (${status}).`);
}

export type CourseRating = Pick<SdkCourseRating, "average" | "count">;

/**
 * Each published course's average rating, by course, while the academy shows
 * them (only courses rated five times or more). Kept five minutes. Empty when
 * it cannot be read: ratings are never worth a page failing.
 */
export function courseRatings(): Promise<Map<string, CourseRating>> {
	return cached(
		"course-ratings",
		async () => {
			const result = await listCourseRatings({
				path: { projectId: project() },
			});
			// Kept as the rows Monopane gave: what the site's copies share is JSON.
			if (result.data) return result.data.data;
			// A key that may not read them, or an API without them: none, kept.
			if (result.response?.status === 403 || result.response?.status === 404) return [];
			// Any other failure is not kept: none for this page, read again for the next.
			throw new Error(`Could not read the course ratings (${result.response?.status}).`);
		},
		300,
	).then(
		(rows) => new Map(rows.map((row) => [row.courseId, row])),
		() => new Map(),
	);
}

// --- Points and the leaderboard ---------------------------------------------

/**
 * The academy's points settings, the same for everyone and kept as content
 * is; null when Monopane cannot say (they are then taken as off).
 */
export function getPointsSettings(): Promise<PointsSettings | null> {
	return cached("points-settings", async () => {
		const result = await sdkGetPointsSettings({
			path: { projectId: project() },
		});
		if (result.data) return result.data;
		if (result.response?.status === 403 || result.response?.status === 404) return null;
		// Not kept: one failed read would take the points off for everyone a while.
		throw new Error(`Could not read the points settings (${result.response?.status}).`);
	}).catch(() => null);
}

/** A person's points, the last 30 days', and their streak; null while points are off. */
export type MyPoints = UserPoints;

export async function getMyPoints(userId: string): Promise<MyPoints | null> {
	const result = await getUserPoints({
		path: { projectId: project(), userId },
	});
	return result.data ?? null;
}

export async function getLeaderboard(
	period: "30d" | "all",
	userId: string,
): Promise<Leaderboard | null> {
	const result = await sdkGetLeaderboard({
		path: { projectId: project() },
		query: { period, userId },
	});
	return result.data ?? null;
}

/** The person's own choice to leave the leaderboard, or come back. */
export async function setLeaderboardHidden(userId: string, hidden: boolean): Promise<void> {
	const result = await setLeaderboardChoice({
		path: { projectId: project(), userId },
		body: { hidden },
	});
	if (!result.response?.ok) {
		throw new Error(`Could not save the choice (${result.response?.status ?? "no answer"}).`);
	}
}

// --- The AI tutor ------------------------------------------------------------

/** A question to the tutor and its answer, which cites `sources` as [1], [2]. */
export type TutorExchange = TutorMessage & { choices?: string[] };

/**
 * What Monopane sends for the user's latest conversation with the tutor (of
 * the last 30 days); null while the academy has the tutor off (or Monopane
 * cannot say).
 */
export function tutorConversations(
	userId: string,
): Promise<(Omit<TutorConversation, "messages"> & { messages: TutorExchange[] })[] | null> {
	return startedAhead(`tutor:${userId}`, async () => {
		const result = await listTutorConversations({
			path: { projectId: project(), userId },
			query: { limit: 1 },
		});
		return result.data?.data ?? null;
	});
}

/**
 * Asks the tutor as the user: null once answered, else the refusal's code.
 * With `stream`, Monopane's answer as it is written in place of null: its
 * `text/event-stream` of `text` pieces, then `message` (or `error`).
 */
export async function askTutor(
	userId: string,
	question: {
		message: string;
		conversationId?: string;
		courseId?: string;
		lessonId?: string;
		/** Words of the lesson the message is about. */
		selection?: string;
		help?: "explain" | "example" | "quiz" | "talk";
	},
	stream = false,
): Promise<string | ReadableStream<Uint8Array> | null> {
	const result = await sendTutorMessage({
		path: { projectId: project(), userId },
		body: question,
		headers: {
			"Content-Type": "application/json",
			...(stream ? { Accept: "text/event-stream" } : {}),
		},
		parseAs: stream ? "stream" : "json",
	});
	if (result.response?.ok)
		return stream ? (result.data as unknown as ReadableStream<Uint8Array>) : null;
	return result.error?.error?.code ?? String(result.response?.status ?? 0);
}

/**
 * The questions the tutor suggests on a lesson, made once for each version of
 * it, and whether it has text to be helped with; else the refusal's code.
 */
export async function suggestTutorQuestions(
	userId: string,
	place: { courseId?: string; lessonId: string },
): Promise<{ suggestions: string[]; hasText: boolean } | string> {
	// Newer than the SDK this site has.
	const result = await client.post<
		{ 200: { suggestions: string[]; hasText: boolean } },
		{ 409: { error: { code: string } } }
	>({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/users/{userId}/tutor/suggestions",
		path: { projectId: project(), userId },
		body: place,
		headers: { "Content-Type": "application/json" },
	});
	return result.data ?? result.error?.error?.code ?? String(result.response?.status ?? 0);
}

// --- Role-plays: a conversation with a character an AI plays ---------------------

export interface RolePlayTurn {
	message: string;
	reply: string;
	/** Where the character did not answer: someone needs help, or asked whether it is an AI. */
	kind?: "care" | "ai";
}

export interface RolePlay {
	id: string;
	number: number;
	status: "open" | "finished";
	turns: RolePlayTurn[];
	turnsLeft: number;
	/** Null until it is written; empty when nothing was said. */
	feedback:
		| {
				criterion: string;
				outcome: "did" | "missed" | "unclear";
				comment: string;
				quote: string | null;
		  }[]
		| null;
}

export interface RolePlays {
	/** The person's of the last 30 days, newest first. */
	data: RolePlay[];
	/** Whether the character can answer now: false once the AI budget is used up. */
	available: boolean;
}

/** One request of a role-play or a taught session. Newer than the SDK this site has. */
async function enrollmentPost<T>(
	path: string,
	body?: Record<string, unknown>,
	stream = false,
): Promise<T | string> {
	const result = await client.post<{ 200: T }, { 409: { error: { code: string } } }>({
		security: [{ scheme: "bearer", type: "http" }],
		url: `/projects/{projectId}/enrollments${path}`,
		path: { projectId: project() },
		body,
		headers: {
			"Content-Type": "application/json",
			...(stream ? { Accept: "text/event-stream" } : {}),
		},
		parseAs: stream ? "stream" : "json",
	});
	if (result.response?.ok) return result.data as T;
	return result.error?.error?.code ?? String(result.response?.status ?? 0);
}

const of = (enrollmentId: string) => `/${encodeURIComponent(enrollmentId)}`;

export async function listRolePlays(
	enrollmentId: string,
	activityId: string,
): Promise<RolePlays | undefined> {
	const result = await client.get<{ 200: RolePlays }>({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/role-plays",
		path: { projectId: project(), enrollmentId, activityId },
	});
	return result.data;
}

/** Starts a conversation, or gives the open one; else the refusal's code. */
export const startRolePlay = (enrollmentId: string, activityId: string) =>
	enrollmentPost<RolePlay>(
		`${of(enrollmentId)}/activities/${encodeURIComponent(activityId)}/role-plays`,
	);

/** Null once answered, else the refusal's code; with `stream`, the answer as it is written. */
export async function sendRolePlayMessage(
	enrollmentId: string,
	rolePlayId: string,
	body: { message: string; language?: string },
	stream = false,
): Promise<string | ReadableStream<Uint8Array> | null> {
	const path = `${of(enrollmentId)}/role-plays/${encodeURIComponent(rolePlayId)}/messages`;
	const answer = await enrollmentPost<ReadableStream<Uint8Array>>(path, body, stream);
	return typeof answer === "string" || stream ? answer : null;
}

/** Null once it is ended with what feedback there is, else the refusal's code. */
export async function finishRolePlay(
	enrollmentId: string,
	rolePlayId: string,
	language?: string,
): Promise<string | null> {
	const path = `${of(enrollmentId)}/role-plays/${encodeURIComponent(rolePlayId)}/finish`;
	const answer = await enrollmentPost<RolePlay>(path, { language });
	return typeof answer === "string" ? answer : null;
}

// --- Taught sessions: the tutor teaches to the author's outline ---------------------

export interface TaughtSessionTurn {
	/** The section of the outline it was in. */
	section: string;
	/** Empty where the tutor opens a section. */
	message: string;
	answer: string;
	sources: {
		title: string;
		courseTitle: string | null;
		courseSlug: string | null;
		lessonId: string | null;
	}[];
	/** Where the tutor did not answer: a question of an open quiz, or a section with nothing open to teach from. */
	kind?: "open_quiz" | "not_open";
}

export interface TaughtSession {
	id: string;
	status: "open" | "finished";
	turns: TaughtSessionTurn[];
	covered: string[];
	/** The section it is in or comes to next; null once every one is covered. */
	section: string | null;
}

export interface TaughtSessions {
	/** The person's of the last 30 days, newest first. */
	data: TaughtSession[];
	/** Whether the tutor can teach now: false once the AI budget is used up. */
	available: boolean;
}

export async function listTaughtSessions(
	enrollmentId: string,
	activityId: string,
): Promise<TaughtSessions | undefined> {
	const result = await client.get<{ 200: TaughtSessions }>({
		security: [{ scheme: "bearer", type: "http" }],
		url: "/projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/taught-sessions",
		path: { projectId: project(), enrollmentId, activityId },
	});
	return result.data;
}

/** Starts a session, or gives the open one; else the refusal's code. */
export const startTaughtSession = (enrollmentId: string, activityId: string, known: string) =>
	enrollmentPost<TaughtSession>(
		`${of(enrollmentId)}/activities/${encodeURIComponent(activityId)}/taught-sessions`,
		{ known },
	);

/** Null once answered, else the refusal's code; with `stream`, the answer as it is written. Without a message the tutor opens the next section. */
export async function sendTaughtSessionMessage(
	enrollmentId: string,
	sessionId: string,
	body: { message?: string; language?: string },
	stream = false,
): Promise<string | ReadableStream<Uint8Array> | null> {
	const path = `${of(enrollmentId)}/taught-sessions/${encodeURIComponent(sessionId)}/messages`;
	const answer = await enrollmentPost<ReadableStream<Uint8Array>>(path, body, stream);
	return typeof answer === "string" || stream ? answer : null;
}

/** Null once it is finished, else the refusal's code. */
export async function finishTaughtSession(
	enrollmentId: string,
	sessionId: string,
): Promise<string | null> {
	const path = `${of(enrollmentId)}/taught-sessions/${encodeURIComponent(sessionId)}/finish`;
	const answer = await enrollmentPost<TaughtSession>(path);
	return typeof answer === "string" ? answer : null;
}

// --- A person's own learning plans -------------------------------------------------
// Newer than the SDK this site has, so asked by their address.

/** One step of a plan: a course, or one lesson of it (`lessonId`). */
export interface PlanStep {
	id: string;
	courseId: string;
	courseSlug: string;
	courseTitle: string;
	lessonId: string | null;
	lessonTitle: string | null;
	language: string | null;
	why: string;
	estimatedMinutes: number | null;
	needsPurchase: boolean;
	status: "todo" | "started" | "done";
}

export interface LearningPlan {
	id: string;
	goal: string;
	steps: PlanStep[];
	saved: boolean;
	shared: boolean;
	/** False for one somebody else shared. */
	own: boolean;
}

/** How well they know it: the one question asked back. */
export const FAMILIARITY = ["new", "basics", "refresher"] as const;
export type Familiarity = (typeof FAMILIARITY)[number];

const BEARER = [{ scheme: "bearer", type: "http" }] as const;
const PLANS = "/projects/{projectId}/users/{userId}/learning-plans";
const JSON_BODY = { "Content-Type": "application/json" };

/** The plan for what they want to learn, the question to ask first, or the closest courses; else the refusal's code. */
export async function askForPlan(
	userId: string,
	body: { goal: string; familiarity?: Familiarity },
): Promise<
	{ plan: LearningPlan | null; question: "familiarity" | null; closest: PlanStep[] } | string
> {
	const result = await client.post<
		{ 200: { plan: LearningPlan | null; question: "familiarity" | null; closest: PlanStep[] } },
		{ 409: { error: { code: string } } }
	>({
		security: [...BEARER],
		url: PLANS,
		path: { projectId: project(), userId },
		body,
		headers: JSON_BODY,
	});
	return result.data ?? result.error?.error?.code ?? String(result.response?.status ?? 0);
}

/** The plans they saved, the newest first. */
export async function listPlans(userId: string): Promise<LearningPlan[]> {
	const result = await client.get<{ 200: { data: LearningPlan[] } }>({
		security: [...BEARER],
		url: PLANS,
		path: { projectId: project(), userId },
	});
	return result.data?.data ?? [];
}

/** A plan of theirs, or one shared with them; null when there is none they may read. */
export async function getPlan(userId: string, planId: string): Promise<LearningPlan | null> {
	const result = await client.get<{ 200: LearningPlan }>({
		security: [...BEARER],
		url: `${PLANS}/{planId}`,
		path: { projectId: project(), userId, planId },
	});
	if (!result.data && result.response?.status !== 404) {
		throw new Error(`Could not read the plan (${result.response?.status ?? "no answer"}).`);
	}
	return result.data ?? null;
}

/** Saves, shares or shortens a plan of theirs, or deletes it (`null`). */
export async function changePlan(
	userId: string,
	planId: string,
	change: { saved?: boolean; shared?: boolean; removeSteps?: string[] } | null,
): Promise<void> {
	const at = {
		security: [...BEARER],
		url: `${PLANS}/{planId}`,
		path: { projectId: project(), userId, planId },
	};
	const result = change
		? await client.patch({ ...at, body: change, headers: JSON_BODY })
		: await client.delete(at);
	if (!result.response?.ok && result.response?.status !== 404) {
		throw new Error(`Could not change the plan (${result.response?.status ?? "no answer"}).`);
	}
}

// --- Refreshers, some weeks after a course. Newer than the SDK this site has. ---

export interface Refreshers {
	/** Those sent in the last 30 days, the newest first. */
	data: {
		id: string;
		course: { id: string; title: string; slug: string };
		/** Its author has to look at it again: no cards until then. */
		courseChanged: boolean;
		done: boolean;
		cards: {
			id: string;
			question: string;
			/** Empty: they think of the answer and turn the card over. */
			options: string[];
			lesson: { id: string; title: string } | null;
			chosen: string | null;
			/** Null until they chose. */
			correctOption: string | null;
			answer: string | null;
		}[];
	}[];
	/** They turned refreshers off. */
	off: boolean;
}

const refreshersAt = (userId: string, rest = "") => ({
	security: [...BEARER],
	url: `/projects/{projectId}/users/{userId}/${rest}`,
	path: { projectId: project(), userId },
});

export async function listRefreshers(userId: string): Promise<Refreshers> {
	const { data } = await client.get<{ 200: Refreshers }, unknown, true>({
		...refreshersAt(userId, "refreshers"),
		throwOnError: true,
	});
	return data;
}

/** As listRefreshers, as the person: each is counted as opened, once. */
export async function openRefreshers(userId: string): Promise<Refreshers> {
	const { data } = await client.post<{ 200: Refreshers }, unknown, true>({
		...refreshersAt(userId, "refreshers/open"),
		throwOnError: true,
	});
	return data;
}

/** The person's choice at a card. One that is gone or changed meanwhile is left: the page shows what is there. */
export async function answerRefresher(
	userId: string,
	refresherId: string,
	cardId: string,
	option: string,
): Promise<void> {
	const result = await client.put({
		...refreshersAt(
			userId,
			`refreshers/${encodeURIComponent(refresherId)}/cards/${encodeURIComponent(cardId)}`,
		),
		body: { option },
		headers: JSON_BODY,
	});
	const status = result.response?.status ?? 500;
	if (status >= 500) throw new Error(`Could not save the answer (${status}).`);
}

export async function chooseRefreshers(userId: string, off: boolean): Promise<void> {
	await client.put({
		...refreshersAt(userId, "refresher-choice"),
		body: { off },
		headers: JSON_BODY,
		throwOnError: true,
	});
}

// --- Certifications: what one takes, and where a person stands. Newer than the SDK this site has. ---

/** What is asked for: a thing to do, or some of a group of them. */
export type Requirement =
	| { type: "group"; need: "all" | number; of: Requirement[] }
	| {
			type: "course" | "path" | "activity" | "certification" | "credits" | "approval" | "proof";
			courseId?: string;
			pathId?: string;
			activityId?: string;
			certificationId?: string;
			reviewer?: string;
			name?: string;
			total?: number;
			categories?: { name: string; min?: number; max?: number }[];
			minScore?: number;
			withinMonths?: number;
	  };

type Group = Extract<Requirement, { type: "group" }>;

interface Named {
	/** The titles of what is named, by ID. */
	titles: Record<string, string>;
	/** The course each activity named is in. */
	activityCourses: Record<string, string>;
}

export interface PublishedCertification extends Named {
	id: string;
	name: string;
	description: string | null;
	version: number;
	rules: {
		earn: Group;
		earnWithinMonths?: number;
		term:
			| { type: "months"; months: number }
			| { type: "until"; date: string }
			| { type: "forever" };
		renewal?: { opensMonthsBefore: number; requirements: Group };
		graceDays?: number;
	};
}

export type CertificationStatus =
	| "not_certified"
	| "active"
	| "renewal_open"
	| "grace"
	| "expired"
	| "suspended"
	| "revoked";

/** One thing asked for and what became of it; `path` says where it is among the others: "of[1].of[0]". */
export interface RequirementResult {
	path: string;
	type: Requirement["type"];
	/** An ID, or a name from the rules. */
	subject: string | null;
	met: boolean;
	have: number | null;
	need: number | null;
	categories?: { name: string; have: number; min: number | null; max: number | null }[];
}

export interface CertificationStanding extends Named {
	status: CertificationStatus;
	awards: { code: string | null }[];
	next: {
		step: "earn" | "renewal" | "return";
		opensAt: string | null;
		trace: RequirementResult[];
	} | null;
	/** Where they stand, in sentences. */
	why: string[];
}

export interface UserCertification {
	certificationId: string;
	name: string;
	status: CertificationStatus;
	endsAt: string | null;
	graceEndsAt: string | null;
	awaitingApproval: boolean;
}

export interface Evidence {
	id: string;
	kind: string;
	subject: string | null;
	happenedAt: string;
	category: string | null;
	amount: number | null;
	note: string | null;
	url: string | null;
	state: "counts" | "waiting" | "refused" | "voided";
	reason: string | null;
}

export type NewEvidence = { happenedAt: string; note?: string; url?: string } & (
	| { kind: "proof"; name: string }
	| { kind: "credits"; amount: number; category?: string }
);

const certificationAt = (certificationId: string, rest: string) => ({
	security: [...BEARER],
	url: `/projects/{projectId}/certifications/{certificationId}/${rest}`,
	path: { projectId: project(), certificationId },
});

/** The answer, null when there is no such thing; any other failure is one. */
function orNull<T>(result: { data?: T; response?: Response }): T | null {
	if (result.data !== undefined) return result.data;
	const status = result.response?.status ?? 500;
	if (status === 404 || status === 403) return null;
	throw new Error(`Could not read the certification (${status}).`);
}

/** What a certification takes: the same for everyone, signed in or not. */
export async function publishedCertification(
	certificationId: string,
	language: string,
): Promise<PublishedCertification | null> {
	return orNull(
		await client.get<{ 200: PublishedCertification }>({
			...certificationAt(certificationId, "published"),
			query: { language },
		}),
	);
}

export async function certificationStanding(
	certificationId: string,
	userId: string,
	language: string,
): Promise<CertificationStanding | null> {
	return orNull(
		await client.get<{ 200: CertificationStanding }>({
			...certificationAt(certificationId, `holders/${encodeURIComponent(userId)}`),
			query: { language },
		}),
	);
}

/** Opens a course or path again for what the certification asks for. Refused: why, as a code. */
export async function startRenewal(
	certificationId: string,
	userId: string,
	what: { courseId: string } | { pathId: string },
): Promise<Refused | null> {
	const result = await client.post({
		...certificationAt(certificationId, `holders/${encodeURIComponent(userId)}/renewal`),
		body: what,
		headers: JSON_BODY,
	});
	return result.response?.ok ? null : refusedOf(result.error);
}

const ofUser = (userId: string, rest: string) => ({
	security: [...BEARER],
	url: `/projects/{projectId}/users/{userId}/${rest}`,
	path: { projectId: project(), userId },
});

/** The certifications the person was awarded, or did something towards. */
export async function userCertifications(userId: string): Promise<UserCertification[]> {
	const { data } = await client.get<{ 200: { data: UserCertification[] } }, unknown, true>({
		...ofUser(userId, "certifications"),
		throwOnError: true,
	});
	return data.data;
}

/** The latest of what counts, or may, towards the person's certifications. */
export async function listEvidence(userId: string): Promise<Evidence[]> {
	const { data } = await client.get<{ 200: { data: Evidence[] } }, unknown, true>({
		...ofUser(userId, "evidence"),
		query: { limit: 100 },
		throwOnError: true,
	});
	return data.data;
}

/** Sends proof or credits from outside, which wait until someone accepts them. */
export async function sendEvidence(userId: string, evidence: NewEvidence): Promise<Refused | null> {
	const result = await client.post({
		...ofUser(userId, "evidence"),
		body: evidence,
		headers: JSON_BODY,
	});
	return result.response?.ok ? null : refusedOf(result.error);
}

export interface AwardCheck {
	status: "valid" | "suspended" | "expired" | "revoked";
	code: string;
	certificationId: string;
	name: string;
	userName: string | null;
	projectName: string;
	awardedAt: string;
	validUntil: string | null;
	newerCode: string | null;
	openBadgeUrl: string | null;
}

/** What anyone may know about an award's code. Needs no API key. */
export async function checkAward(code: string): Promise<AwardCheck | null> {
	return orNull(
		await client.get<{ 200: AwardCheck }>({
			url: "/certification-awards/{code}/verify",
			path: { code },
		}),
	);
}

/** An award as a signed Open Badge, as `openBadge` gives a credential's. */
export async function awardBadge(code: string): Promise<string | null> {
	const result = await client.get<{ 200: string }>({
		url: "/certification-awards/{code}/open-badge",
		path: { code },
		parseAs: "text",
	});
	return result.response?.status === 200 && typeof result.data === "string" ? result.data : null;
}

/** What to offer them to learn; null while the site has the tutor off, which makes the plans. */
export async function learningSuggestions(
	userId: string,
): Promise<{ courseId: string; reason: "due" | "started" | "popular" | "new" }[] | null> {
	const result = await client.get<{
		200: { data: { courseId: string; reason: "due" | "started" | "popular" | "new" }[] };
	}>({
		security: [...BEARER],
		url: "/projects/{projectId}/users/{userId}/learning-suggestions",
		path: { projectId: project(), userId },
	});
	return result.data?.data ?? null;
}

// --- A course taken in another learning system, linked by the person (#979) ------

type Refused = { refused: string };

function refusedOf(error: unknown): Refused {
	const code = (error as { error?: { code?: unknown } } | undefined)?.error?.code;
	return { refused: typeof code === "string" ? code : "UNKNOWN" };
}

/** What a link code names, or why it is refused. */
export async function previewDispatchLink(
	userId: string,
	code: string,
): Promise<DispatchLinkPreview | Refused> {
	const result = await sdkPreviewDispatchLink({
		path: { projectId: project(), userId },
		query: { code },
	});
	return result.data ?? refusedOf(result.error);
}

/** The user confirms, as themselves: what they finish there counts here. */
export async function confirmDispatchLink(userId: string, code: string): Promise<true | Refused> {
	const result = await sdkConfirmDispatchLink({
		path: { projectId: project(), userId },
		body: { code },
	});
	return result.data ? true : refusedOf(result.error);
}

/** The courses taken in another learning system that count for the user. */
export async function listDispatchLinks(userId: string): Promise<DispatchLink[]> {
	const { data } = await sdkListDispatchLinks({
		path: { projectId: project(), userId },
		throwOnError: true,
	});
	return data.data;
}

/**
 * The user takes a link off, as themselves: from now on it counts no
 * more. One gone already (a second press) is left as it is.
 */
export async function removeDispatchLink(userId: string, dispatchUserId: string): Promise<void> {
	const { response } = await sdkRemoveDispatchLink({
		path: { projectId: project(), userId, dispatchUserId },
	});
	if (!response?.ok && response?.status !== 404) {
		throw new Error(`Monopane answered ${response?.status} removing a link.`);
	}
}
