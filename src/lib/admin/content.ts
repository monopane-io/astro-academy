import { clockTime } from "../metadata";
import type { LiveSession, RolePlay, RolePlayTurn } from "../monopane";
import type { PageContext, PageResult, RolePlayView } from "../pages";
import { pictureFocus, withFocus } from "../picture";
import { packageLessons } from "../progress";
import { isRolePlayForm, refusalText, rolePlayTalk } from "../role-play";
import { type SessionTalk, sectionsOf, sessionRefusal, sessionTalk } from "../taught-session";
/**
 * The course editor: what the pages under /admin/courses do.
 *
 * Each page shows one thing and edits one thing: a course's lessons, its
 * details, a lesson's activities, one activity, one question. Every change is
 * an ordinary form post. The form says what to do in a field named `do`; the
 * function for the page carries it out at Monopane with the admin's token and
 * sends the browser on (so reloading never repeats a change). If Monopane
 * refuses, the page is drawn again with what it said and what was typed.
 *
 * A course is made of lessons, optionally grouped into modules; a lesson is
 * made of activities. Each of the four has its own "published" switch, and a
 * user only sees something when it and everything above it is published.
 */
import { renderText } from "../text";
import { httpsOrLocal } from "../video";
import { type AdminApi, AdminRequestFailed } from "./api";
import { type ReviewerChoice, reviewerChoices } from "./grading";
import { adminWhen, placesText, sessionHref } from "./live-sessions";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	keepMessage,
	mayChange,
	minutesLeft,
	signedIn,
	submitsForReview,
	text,
} from "./pages";
import { type ItemPrices, itemPrices, priceAction } from "./prices";
import { type RehearsalView, rehearsalAction, rehearsalView } from "./rehearsal";
import { activityResultsHref } from "./results";
import {
	type SessionReview,
	type SessionTry,
	changesText,
	partsOf,
	sectionFacts,
	sectionFromForm,
	sessionSettings,
	sourcesIn,
	takePdf,
	trySession,
	withOwnSources,
} from "./session-outline";
import { type State, flip, stateOf, toggledMessage } from "./state";
import { languageName, languageTag } from "./translations";
import { type ApiUpload, chosenFile, declaredType, uploadFile, withFile } from "./upload";

export type Status = "draft" | "in_review" | "published" | "archived";

export interface ApiCourse {
	id: string;
	updatedAt: string;
	title: string;
	slug: string;
	/** Off, open or read only: whether it has a discussion. */
	discussion?: string;
	description?: string | null;
	imageUrl: string | null;
	tags: string[];
	estimatedMinutes: number | null;
	achievement: ApiAchievement | null;
	/** Newer than some Monopanes: read with a default. */
	level?: string | null;
	language?: string | null;
	audience?: string | null;
	objectives?: string[];
	/** Its lessons are taken in order. Newer than some Monopanes: read with a default. */
	sequential?: boolean;
	/** The courses to complete before enrolling in this one, in order. Newer than some Monopanes. */
	prerequisites?: string[];
	/** Earlier completions of a shared module that count here: null any, 0 none, else months. */
	acceptCompletionsWithinMonths?: number | null;
	/** On a copy another project shares to this one: its modules stay its own. */
	sharedFrom?: unknown;
	status: Status;
	publishAt?: string | null;
	unpublishAt?: string | null;
}
/** When a lesson or module opens for someone enrolled. Newer than some Monopanes. */
interface ApiRelease {
	releaseAfterDays?: number | null;
	releaseDate?: string | null;
	publishAt?: string | null;
	unpublishAt?: string | null;
}
interface ApiModule extends ApiRelease {
	id: string;
	/** The course it is kept in: a module can be used in several. */
	homeCourseId: string;
	/** Every course it is in, its home first. */
	courseIds: string[];
	updatedAt: string;
	title: string;
	description?: string | null;
	position: number;
	status: Status;
}
interface ApiLesson extends ApiRelease {
	id: string;
	updatedAt: string;
	moduleId: string | null;
	title: string;
	description?: string | null;
	/** Newer than some Monopanes: read with a default. */
	objectives?: string[];
	estimatedMinutes?: number | null;
	position: number;
	status: Status;
}
interface ApiActivity {
	id: string;
	updatedAt: string;
	title: string;
	type:
		| "reading"
		| "video"
		| "external_link"
		| "embed"
		| "quiz"
		| "scorm"
		| "lab"
		| "practice"
		| "hand_in"
		| "role_play"
		| "observation"
		| "taught_session"
		| "acknowledgement"
		| "provider"
		| "live_session";
	config: Record<string, unknown>;
	position: number;
	status: Status;
}
interface ApiStats {
	totalEnrollments: number;
	activeEnrollments: number;
	completedEnrollments: number;
}
/** What Monopane finds would stop or weaken publishing a course. */
interface ApiCheck {
	code: string;
	kind: "course" | "module" | "lesson" | "activity";
	id: string;
	title: string;
	lessonId?: string;
	language?: string;
	step?: string;
}

export const byPosition = (a: { position: number }, b: { position: number }) =>
	a.position - b.position;

// --- When a lesson or module opens ------------------------------------------

/** The form's three choices for when something opens. */
export const RELEASE_CHOICES = [
	{ value: "now", label: "Straight away", hint: "As soon as someone enrolls." },
	{
		value: "days",
		label: "A number of days after enrolling",
		hint: "Counted for each person from the moment they enrolled.",
	},
	{ value: "date", label: "On a date", hint: "The same day for everyone enrolled." },
];

/** The date part of a time Monopane gives (UTC), for a date field. */
const dateOnly = (iso: string) => iso.slice(0, 10);

/** The form's values for when a lesson or module opens. */
export function releaseValues(item: ApiRelease): Record<string, string> {
	const days = typeof item.releaseAfterDays === "number" ? item.releaseAfterDays : null;
	const date = typeof item.releaseDate === "string" ? item.releaseDate : null;
	return {
		opens: days !== null ? "days" : date !== null ? "date" : "now",
		releaseAfterDays: days !== null ? String(days) : "",
		releaseDate: date !== null ? dateOnly(date) : "",
		// The time Monopane holds, sent back so a save that keeps the day keeps the time.
		releaseDateWas: date ?? "",
	};
}

/** What the form says about when it opens, as Monopane takes it. */
export function releaseFromForm(form: FormData): {
	releaseAfterDays?: number | null;
	releaseDate?: string | null;
} {
	const choice = text(form, "opens");
	if (choice === "days") {
		const days = whole(form, "releaseAfterDays");
		if (!days || days < 1 || days > 3650) {
			throw new AdminRequestFailed(400, "Give the number of days after enrolling, from 1 to 3650.");
		}
		return { releaseAfterDays: days };
	}
	if (choice === "date") {
		const date = text(form, "releaseDate");
		if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
			throw new AdminRequestFailed(400, "Choose the date it opens on.");
		}
		// The same day as before keeps the time set elsewhere (an agent, the API), not midnight.
		const was = text(form, "releaseDateWas");
		if (was && dateOnly(was) === date) return {};
		return { releaseDate: date };
	}
	if (choice === "now") return { releaseAfterDays: null, releaseDate: null };
	// A form without the choice (an older page) leaves it as it is.
	return {};
}

/** When it opens, as a fact: "Straight away", "7 days after enrolling", "On 12 January 2027". */
export function releaseFact(item: ApiRelease): string {
	if (typeof item.releaseAfterDays === "number") {
		return `${item.releaseAfterDays} ${item.releaseAfterDays === 1 ? "day" : "days"} after enrolling`;
	}
	if (typeof item.releaseDate === "string") {
		const day = new Date(item.releaseDate).toLocaleDateString("en-GB", {
			dateStyle: "long",
			timeZone: "UTC",
		});
		return `On ${day}`;
	}
	return "Straight away";
}

/** When it opens, in a word for a row of the course's outline: "Day 7", "From 12 Jan". Null for straight away. */
export function releaseMark(item: ApiRelease): string | null {
	if (typeof item.releaseAfterDays === "number") return `Day ${item.releaseAfterDays}`;
	if (typeof item.releaseDate === "string") {
		const day = new Date(item.releaseDate).toLocaleDateString("en-GB", {
			day: "numeric",
			month: "short",
			timeZone: "UTC",
		});
		return `From ${day}`;
	}
	return null;
}

// --- When it is published and taken back ------------------------------------

/** The minute of a time Monopane gives (UTC), for a date-and-time field. */
const minuteOf = (iso: string | null | undefined) => (iso ? iso.slice(0, 16) : "");

/** The schedule form's values: the two times in UTC, and what Monopane held, to tell a change. */
export function scheduleValues(item: {
	publishAt?: string | null;
	unpublishAt?: string | null;
}): Record<string, string> {
	return {
		publishAt: minuteOf(item.publishAt),
		unpublishAt: minuteOf(item.unpublishAt),
		publishAtWas: minuteOf(item.publishAt),
		unpublishAtWas: minuteOf(item.unpublishAt),
	};
}

/** The times to send: only one that changed, and null for one emptied. */
export function scheduleFromForm(form: FormData): {
	publishAt?: string | null;
	unpublishAt?: string | null;
} {
	const out: { publishAt?: string | null; unpublishAt?: string | null } = {};
	for (const name of ["publishAt", "unpublishAt"] as const) {
		const typed = text(form, name);
		if (typed === text(form, `${name}Was`)) continue;
		if (typed && !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(typed)) {
			throw new AdminRequestFailed(
				400,
				"Give the date and the time, for example 2027-01-12 09:00.",
			);
		}
		out[name] = typed ? `${typed}:00Z` : null;
	}
	return out;
}

/** The times as facts, for someone who may not change them. */
export function scheduleFact(item: { publishAt?: string | null; unpublishAt?: string | null }) {
	const when = (iso: string | null | undefined) =>
		iso ? `${minuteOf(iso).replace("T", " ")} UTC` : "Not set";
	return { publishAt: when(item.publishAt), unpublishAt: when(item.unpublishAt) };
}

// --- A badge ----------------------------------------------------------------

/**
 * How a course or path reads on the Open Badge of a credential earned for it.
 * Each part is optional: what is not set comes from the course or path itself.
 */
export interface ApiAchievement {
	description?: string;
	criteria?: string;
	imageUrl?: string;
}

/** The badge form's three fields, each left out when empty; all three empty clears it. */
export function achievementFromForm(form: FormData): ApiAchievement | null {
	const achievement: ApiAchievement = {};
	const description = optional(form, "badgeDescription");
	const criteria = optional(form, "badgeCriteria");
	const imageUrl = optional(form, "badgeImageUrl");
	if (description) achievement.description = description;
	if (criteria) achievement.criteria = criteria;
	if (imageUrl) achievement.imageUrl = imageUrl;
	return Object.keys(achievement).length > 0 ? achievement : null;
}

/** What the badge form shows for a course or path. */
export const achievementValues = (achievement: ApiAchievement | null | undefined) => ({
	badgeDescription: achievement?.description ?? "",
	badgeCriteria: achievement?.criteria ?? "",
	badgeImageUrl: achievement?.imageUrl ?? "",
});

/**
 * What a page with a details form and a badge form shows: what is stored,
 * and in the refused form, what was typed in it.
 */
export function valuesAfter(
	stored: Record<string, string>,
	typed: Record<string, string> | undefined,
): Record<string, string> {
	if (!typed || typed.do?.startsWith("delete-")) return stored;
	const badge = Object.fromEntries(
		Object.entries(stored).filter(([name]) => name.startsWith("badge")),
	);
	return typed.do === "save-badge" ? { ...stored, ...typed } : { ...typed, ...badge };
}

// --- Reading a form ---------------------------------------------------------

/** Left empty, a field is cleared rather than set to nothing. */
export const optional = (form: FormData, name: string): string | undefined =>
	text(form, name) || undefined;
/** One item per line, blank lines dropped. */
const lines = (form: FormData, name: string): string[] =>
	text(form, name)
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);
const whole = (form: FormData, name: string): number | undefined => {
	const value = Number(text(form, name));
	return text(form, name) !== "" && Number.isInteger(value) && value > 0 ? value : undefined;
};

/** "Getting started!" becomes "getting-started": the last part of a course's address. */
export function slugFrom(title: string): string {
	return (
		title
			.toLowerCase()
			.normalize("NFKD")
			// Accents come apart from their letters above; drop them, keep the letters.
			.replace(/\p{M}/gu, "")
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 80)
	);
}

/**
 * Make something whose address comes from its title (`fallback` when the
 * title has no letters or digits). The address must be free: if it is
 * taken, the next few are tried, then `taken` is the refusal.
 */
export async function withFreeSlug<T>(
	title: string,
	fallback: string,
	make: (slug: string) => Promise<T>,
	taken: string,
): Promise<T> {
	const base = slugFrom(title) || fallback;
	for (const slug of [base, `${base}-2`, `${base}-3`, `${base}-${Date.now().toString(36)}`]) {
		try {
			return await make(slug);
		} catch (error) {
			if (!(error instanceof AdminRequestFailed) || error.status !== 409) throw error;
		}
	}
	throw new AdminRequestFailed(409, taken);
}

/** Move `id` one place up or down in `ids`. Unchanged if it is already at that end. */
export function moved(ids: string[], id: string, direction: string): string[] {
	const from = ids.indexOf(id);
	const to = direction === "up" ? from - 1 : from + 1;
	if (from < 0 || to < 0 || to >= ids.length) return ids;
	const next = [...ids];
	[next[from], next[to]] = [next[to] as string, next[from] as string];
	return next;
}

/** The top of every page about one course. */
export interface CourseHead {
	id: string;
	title: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	/** The lessons page, the details page, and where it is sent to other LMSs. */
	href: string;
	detailsHref: string;
	dispatchesHref: string;
	/** What a person is asked once they complete it. */
	surveyHref: string;
	/** The exercises people do with their own agent (agent-learning.ts). */
	agentHref: string;
	refresherHref: string;
	/** Its languages besides its own (translations.ts). */
	translationsHref: string;
	/** What learners saw after each change, and restoring it (versions.ts). */
	versionsHref: string;
	/** The course as users see it; null while it is a draft. */
	viewHref: string | null;
	/** The course as a learner would see it, drafts included, with nothing recorded. */
	previewHref: string;
}

const coursePath = (courseId: string) => `/admin/courses/${courseId}`;
const lessonPath = (courseId: string, lessonId: string) =>
	`${coursePath(courseId)}/lessons/${lessonId}`;
const activityPath = (courseId: string, lessonId: string, activityId: string) =>
	`${lessonPath(courseId, lessonId)}/activities/${activityId}`;

export function courseHead(course: ApiCourse): CourseHead {
	return {
		id: course.id,
		title: course.title,
		published: course.status === "published",
		state: stateOf(course.status),
		href: coursePath(course.id),
		detailsHref: `${coursePath(course.id)}/details`,
		dispatchesHref: `${coursePath(course.id)}/dispatches`,
		surveyHref: `${coursePath(course.id)}/survey`,
		agentHref: `${coursePath(course.id)}/agent`,
		refresherHref: `${coursePath(course.id)}/refresher`,
		translationsHref: `${coursePath(course.id)}/translations`,
		versionsHref: `${coursePath(course.id)}/versions`,
		viewHref: course.status === "published" ? `/courses/${course.slug}` : null,
		previewHref: `${coursePath(course.id)}/preview`,
	};
}

async function readOutline(api: AdminApi, courseId: string) {
	const [modules, lessons] = await Promise.all([
		api.all<ApiModule>(`/courses/${courseId}/modules`),
		api.all<ApiLesson>(`/courses/${courseId}/lessons`),
	]);
	return { modules: modules.sort(byPosition), lessons: lessons.sort(byPosition) };
}

/**
 * The titles of the other courses each module is in, by module, from one
 * list of courses; if that read fails, the module is still marked as in
 * other courses, without their names.
 */
async function otherCourses(
	api: AdminApi,
	courseId: string,
	modules: ApiModule[],
): Promise<Map<string, string[]>> {
	if (modules.every((module) => module.courseIds.length < 2)) return new Map();
	const courses = await api.all<ApiCourse>("/courses").catch(() => []);
	const titles = new Map(courses.map((course) => [course.id, course.title]));
	return new Map(
		modules.map((module) => [
			module.id,
			[
				...new Set(
					module.courseIds
						.filter((id) => id !== courseId)
						.map((id) => titles.get(id) ?? "another course"),
				),
			],
		]),
	);
}

/** Months as the course page's form has them: any, never or within. */
function acceptValues(months: number | null | undefined): Record<string, string> {
	return {
		accept: months === null || months === undefined ? "any" : months === 0 ? "never" : "within",
		acceptMonths: months ? String(months) : "",
	};
}

export const ACCEPT_CHOICES = [
	{ value: "any", label: "Any time", hint: "However long ago it was finished." },
	{ value: "never", label: "Never", hint: "The module is taken again in this course." },
	{ value: "within", label: "Within a number of months", hint: "Finished at most that long ago." },
];

// --- A new course -----------------------------------------------------------

export interface NewCourseData extends AdminPage {
	values: Record<string, string>;
}

/** Make a draft course and go to it. Its address is made from its title. */
async function createCourse(
	context: PageContext,
	api: AdminApi,
	form: FormData,
): Promise<Response> {
	const title = text(form, "title");
	const course = await withFreeSlug(
		title,
		"course",
		(slug) =>
			api.send<ApiCourse>("POST", "/courses", {
				title,
				slug,
				description: optional(form, "description"),
			}),
		"A course already has that address. Try another title.",
	);
	return go(context, coursePath(course.id), "Course created as a draft");
}

export function newCoursePage(context: PageContext): Promise<PageResult<NewCourseData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, (form) => createCourse(context, api, form));
		if (result instanceof Response) return result;
		return {
			values: result.typed ?? {},
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A course's lessons -----------------------------------------------------

export interface EditorLesson {
	id: string;
	title: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	href: string;
	first: boolean;
	last: boolean;
	/** It opens later for someone enrolled: "Day 7", "From 12 Jan". */
	opens: string | null;
}

export interface EditorSection {
	/** Null for the lessons that sit directly under the course. */
	module: {
		id: string;
		title: string;
		description: string;
		published: boolean;
		/** Draft, in review or published (state.ts). */
		state: State;
		first: boolean;
		last: boolean;
		editHref: string;
		/** Its lessons open later for someone enrolled: "Day 7", "From 12 Jan". */
		opens: string | null;
		/** The other courses it is in, by title: taken out here, it stays in them. */
		elsewhere: string[];
	} | null;
	lessons: EditorLesson[];
	/** A module that is one SCORM package: its package, replaced from here. */
	package: CoursePackage | null;
}

/**
 * The SCORM package of a course or module that is one: its only published
 * lesson holds only that published activity, so learners see the package.
 */
export interface CoursePackage {
	lessonId: string;
	activityId: string;
	title: string;
	href: string;
	/** Read for a course that is one package; a module's row links to them. */
	facts: PackageFacts | null;
	/** Why the package cannot be shown or replaced, when it cannot. */
	problem: string | null;
}

export interface CourseOutlineData extends AdminPage {
	course: CourseHead;
	sections: EditorSection[];
	enrolled: number;
	completed: number;
	/** What Publish everything publishes: each draft or part in review, the course included. */
	drafts: { title: string; kind: string }[];
	/** What to look at before publishing: none when there is nothing to fix or finish. */
	checks: CheckRow[];
	/** What AI readers found in it, or would go through (rehearsal.ts). */
	rehearsal: RehearsalView | null;
	/** The course is one SCORM package: its facts and Replace package on this page. */
	package: CoursePackage | null;
	/** Its prices, while the academy has Stripe connected (prices.ts). */
	prices: ItemPrices;
	/** What was typed in a price that was refused, to show it again. */
	typedPrice?: Record<string, string>;
}

async function outlineAction(
	context: PageContext,
	api: AdminApi,
	courseId: string,
	form: FormData,
): Promise<Response> {
	const base = `/courses/${courseId}`;
	const here = coursePath(courseId);
	const id = text(form, "id");
	const priced = await priceAction(api, { courseId }, form);
	if (priced) return go(context, here, priced, "prices");
	const rehearsed = await rehearsalAction(context, api, courseId, form);
	if (rehearsed) return rehearsed;
	const pkg = await packageAction(
		context,
		api,
		`${base}/lessons/${encodeURIComponent(text(form, "lessonId"))}/activities/${encodeURIComponent(text(form, "activityId"))}`,
		form,
		here,
	);
	if (pkg) return pkg;
	switch (text(form, "do")) {
		case "toggle-course": {
			// Taking a published course down is asked in a dialog first.
			if (text(form, "status") === "published" && text(form, "confirm") !== "yes") {
				throw new AdminRequestFailed(400, "Confirm moving the course back to draft.");
			}
			const status = flip(text(form, "status"), await submitsForReview(context));
			await api.send("PATCH", base, { status });
			return go(context, here, toggledMessage("Course", status));
		}
		case "publish-all": {
			// Asked in a dialog that lists what goes out.
			if (text(form, "confirm") !== "yes") {
				throw new AdminRequestFailed(400, "Confirm publishing everything in the course.");
			}
			// One request: the course and every draft in it (archived items stay archived).
			await api.send("POST", `${base}/publish`);
			return go(context, here, "The course and everything in it is published.");
		}
		case "add-module": {
			await api.send("POST", `${base}/modules`, { title: text(form, "title") });
			return go(context, here, "Module added");
		}
		case "toggle-module": {
			await api.send("PATCH", `${base}/modules/${id}`, {
				status: flip(text(form, "status"), await submitsForReview(context)),
			});
			return go(context, here, "Module updated", id);
		}
		case "delete-module": {
			// The page offers it only for an empty module; a lesson may have
			// been added since, and Monopane deletes a module's lessons with it.
			const { lessons } = await readOutline(api, courseId);
			if (lessons.some((lesson) => lesson.moduleId === id)) {
				throw new AdminRequestFailed(
					400,
					"A module with lessons in it cannot be deleted. Move its lessons out of it first.",
				);
			}
			await api.send("DELETE", `${base}/modules/${id}`);
			return go(context, here, "Module moved to the trash");
		}
		case "detach-module": {
			// Only a module other courses use too: it stays in them.
			const { modules } = await readOutline(api, courseId);
			const others = (await otherCourses(api, courseId, modules)).get(id) ?? [];
			await api.send("PUT", `${base}/modules`, {
				moduleIds: modules.map((module) => module.id).filter((item) => item !== id),
			});
			return go(
				context,
				here,
				`Module taken out of this course. It stays in ${others.join(", ")}.`,
			);
		}
		case "move-module": {
			const { modules } = await readOutline(api, courseId);
			const order = moved(
				modules.map((module) => module.id),
				id,
				text(form, "direction"),
			);
			await api.send("PUT", `${base}/modules/reorder`, { order });
			return go(context, here, "Module moved", id);
		}
		case "add-lesson": {
			const lesson = await api.send<ApiLesson>("POST", `${base}/lessons`, {
				title: text(form, "title"),
				moduleId: optional(form, "moduleId") ?? null,
			});
			return go(context, lessonPath(courseId, lesson.id), "Lesson added as a draft");
		}
		case "toggle-lesson": {
			await api.send("PATCH", `${base}/lessons/${id}`, {
				status: flip(text(form, "status"), await submitsForReview(context)),
			});
			return go(context, here, "Lesson updated", id);
		}
		case "move-lesson": {
			// Within its own group: the lessons of one module, or those under the course.
			const { lessons } = await readOutline(api, courseId);
			const lesson = lessons.find((item) => item.id === id);
			const group = lessons.filter((item) => item.moduleId === (lesson?.moduleId ?? null));
			const order = moved(
				group.map((item) => item.id),
				id,
				text(form, "direction"),
			);
			await api.send("PUT", `${base}/lessons/reorder`, { order });
			return go(context, here, "Lesson moved", id);
		}
		default:
			throw new AdminRequestFailed(400, "That form is not one this page knows.");
	}
}

/** One thing to look at before publishing, as the course page lists it. */
export interface CheckRow {
	title: string;
	meta?: string;
	href?: string;
}

const CHECK_WORDS: Record<string, string> = {
	draft: "Not published yet, so learners do not see it.",
	no_description: "The course has no description.",
	no_cover: "The course has no cover picture.",
	module_not_published:
		"This module is not published, so learners do not see the published lessons in it.",
	empty_course: "The course has no lessons.",
	empty_lesson: "This lesson has no activities.",
	empty_reading: "This reading has no text.",
	quiz_passes_everyone: "This quiz has a pass mark of 0, so everyone passes.",
	lab_test_failed: "This lab failed its last test, so people may get stuck in it.",
	lab_changed_since_tested: "This lab changed since its last test.",
	lab_not_tested: "This lab has not been tested.",
	lab_cannot_be_proven:
		"This lab cannot be proven to work: it gives nothing to test it with. Try it yourself.",
	no_package: "No package has been uploaded for this activity.",
	session_not_tried:
		"This taught session has not been tried as it is now. Try it on its page before you publish it.",
};

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** What a save says, and that learners see it at once when they do. */
const live = (message: string, shown: boolean) =>
	shown ? `${message}. Learners see the change now.` : message;

/** Whether learners see a lesson: it, its module and its course published. */
async function lessonShown(
	context: PageContext,
	api: AdminApi,
	courseId: string,
	lessonId: string,
) {
	const read = await readLesson(context, api, courseId, lessonId);
	return !(read instanceof Response) && read.head.viewHref !== null;
}

/**
 * Monopane's findings in plain words, each draft and other finding linked to
 * where it is changed, and one row for each language
 * with parts not translated or changed since they were.
 */
function checkRows(courseId: string, findings: ApiCheck[]): CheckRow[] {
	const base = coursePath(courseId);
	const hrefOf = (finding: ApiCheck) =>
		finding.kind === "course"
			? `${base}/details`
			: finding.kind === "module"
				? `${base}/modules/${finding.id}`
				: finding.kind === "lesson"
					? lessonPath(courseId, finding.id)
					: activityPath(courseId, finding.lessonId ?? "", finding.id);
	const rows: CheckRow[] = [];
	const languages = new Map<string, { untranslated: number; changed: number }>();
	for (const finding of findings) {
		const words = CHECK_WORDS[finding.code];
		const meta = finding.step ? `${words} Step: ${finding.step}` : words;
		if (words) rows.push({ title: finding.title, meta, href: hrefOf(finding) });
		if (finding.language) {
			const counts = languages.get(finding.language) ?? { untranslated: 0, changed: 0 };
			counts[finding.code === "untranslated" ? "untranslated" : "changed"] += 1;
			languages.set(finding.language, counts);
		}
	}
	for (const [language, { untranslated, changed }] of languages) {
		rows.push({
			title: languageName(language),
			meta: [
				untranslated > 0 && `${plural(untranslated, "part", "parts")} not translated`,
				changed > 0 && `${plural(changed, "part", "parts")} changed since translated`,
			]
				.filter(Boolean)
				.join(", "),
			href: `${base}/translations/${encodeURIComponent(language)}`,
		});
	}
	return rows;
}

export function courseOutlinePage(context: PageContext): Promise<PageResult<CourseOutlineData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const result = await handle(context, (form) => outlineAction(context, api, courseId, form));
		if (result instanceof Response) return result;

		// The course's reads start with it; for a course that is not there they
		// fail too, and the 404 is the course read's.
		const rest = Promise.all([
			readOutline(api, courseId).then(async (outline) => ({
				...outline,
				elsewhere: await otherCourses(api, courseId, outline.modules),
			})),
			api.get<ApiStats>(`/courses/${courseId}/stats`),
			itemPrices(api, { courseId }, false, context.url),
			// What would stop or weaken publishing, drafts and translations
			// included, in one request.
			api.get<{ findings: ApiCheck[] }>(`/courses/${courseId}/checks`),
			api.all<ApiActivity & { lessonId: string }>("/activities", {
				courseId,
				status: "published",
				answers: "omit",
			}),
			rehearsalView(api, courseId),
		]);
		rest.catch(() => {});
		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const [{ modules, lessons, elsewhere }, stats, prices, { findings }, activities, rehearsal] =
			await rest;

		// What learners see: published lessons, outside a module or in a published one.
		const shown = lessons.filter(
			(lesson) =>
				lesson.status === "published" &&
				(lesson.moduleId === null ||
					modules.some((module) => module.id === lesson.moduleId && module.status === "published")),
		);
		const packages = packageLessons(activities);
		const packageOf = (group: ApiLesson[]): CoursePackage | null => {
			const activity =
				group.length === 1 && packages.has(group[0].id)
					? activities.find((item) => item.lessonId === group[0].id)
					: undefined;
			if (!activity) return null;
			return {
				lessonId: activity.lessonId,
				activityId: activity.id,
				title: activity.title,
				href: activityPath(courseId, activity.lessonId, activity.id),
				facts: null,
				problem: null,
			};
		};
		const whole = packageOf(shown);
		if (whole) {
			Object.assign(
				whole,
				await readPackage(
					api,
					`/courses/${courseId}/lessons/${whole.lessonId}/activities/${whole.activityId}`,
				),
			);
		}
		prices.published = course.status === "published";

		const rows = (group: ApiLesson[]): EditorLesson[] =>
			group.map((lesson, index) => ({
				id: lesson.id,
				title: lesson.title,
				published: lesson.status === "published",
				state: stateOf(lesson.status),
				href: lessonPath(courseId, lesson.id),
				first: index === 0,
				last: index === group.length - 1,
				opens: releaseMark(lesson),
			}));
		const loose = lessons.filter((lesson) => lesson.moduleId === null);
		const sections: EditorSection[] = [
			...(loose.length > 0 || modules.length === 0
				? [{ module: null, lessons: rows(loose), package: null }]
				: []),
			...modules.map((module, index) => ({
				module: {
					id: module.id,
					title: module.title,
					description: module.description ?? "",
					published: module.status === "published",
					state: stateOf(module.status),
					first: index === 0,
					last: index === modules.length - 1,
					editHref: `${coursePath(courseId)}/modules/${module.id}`,
					opens: releaseMark(module),
					elsewhere: elsewhere.get(module.id) ?? [],
				},
				lessons: rows(lessons.filter((lesson) => lesson.moduleId === module.id)),
				// The course's own package is shown once, above.
				package: whole ? null : packageOf(shown.filter((lesson) => lesson.moduleId === module.id)),
			})),
		];

		return {
			course: courseHead(course),
			sections,
			enrolled: stats.totalEnrollments,
			completed: stats.completedEnrollments,
			drafts: findings
				.filter((finding) => finding.code === "draft")
				.map(({ title, kind }) => ({ title, kind })),
			checks: checkRows(courseId, findings),
			rehearsal,
			package: whole,
			prices,
			typedPrice: result.typed?.do === "add-price" ? result.typed : undefined,
			done: doneMessage(context),
			keep: keepMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A course's details -----------------------------------------------------

/** A course to complete before this one, as its details page lists it. */
export interface CourseBeforeRow {
	id: string;
	title: string;
	href: string;
	/** A course that is not published holds nobody back. */
	published: boolean;
	first: boolean;
	last: boolean;
}

/** At most this many courses before one (Monopane's limit). */
export const MAX_PREREQUISITES = 10;

export interface CourseDetailsData extends AdminPage {
	/** The version shown, sent back so a save over someone else's is refused. */
	version: string;
	course: CourseHead;
	values: Record<string, string>;
	/** The courses a person completes before enrolling in this one, in order. */
	prerequisites: CourseBeforeRow[];
	/** The academy's other courses that can be added to them. */
	addable: { id: string; title: string }[];
	/** Whether the cover is kept with Monopane, so its focal point can be chosen. */
	focusable: boolean;
}

export function courseDetailsPage(context: PageContext): Promise<PageResult<CourseDetailsData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const base = `/courses/${courseId}`;
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "delete-course") {
				if (text(form, "confirm") !== "yes") {
					throw new AdminRequestFailed(400, "Tick the box to confirm deleting the course.");
				}
				await api.send("DELETE", base);
				return go(context, "/admin/courses", "Course moved to the trash");
			}
			if (text(form, "do") === "save-discussion") {
				await api.send("PATCH", base, { discussion: text(form, "discussion") });
				return go(context, `${coursePath(courseId)}/details`, "Discussion saved", "discussion");
			}
			if (text(form, "do") === "save-accept") {
				const choice = text(form, "accept");
				const months = whole(form, "acceptMonths");
				if (choice === "within" && (!months || months < 1 || months > 120)) {
					throw new AdminRequestFailed(400, "Give the number of months, from 1 to 120.");
				}
				await api.send("PATCH", base, {
					acceptCompletionsWithinMonths: choice === "any" ? null : choice === "never" ? 0 : months,
				});
				return go(context, `${coursePath(courseId)}/details`, "Saved", "shared-modules");
			}
			if (text(form, "do") === "save-badge") {
				await api.send("PATCH", base, { achievement: achievementFromForm(form) });
				return go(context, `${coursePath(courseId)}/details`, "Badge saved", "badge");
			}
			const before = text(form, "do").match(/^(add|move|remove)-prerequisite$/)?.[1];
			if (before) {
				const current = (await api.get<ApiCourse>(base)).prerequisites ?? [];
				const id = text(form, "id");
				let next = current;
				let message = "";
				if (before === "add") {
					if (!id) throw new AdminRequestFailed(400, "Choose a course to add.");
					next = [...current, id];
					message = "Course added before this one";
				} else if (before === "move") {
					next = moved(current, id, text(form, "direction"));
					message = "Course moved";
				} else {
					next = current.filter((item) => item !== id);
					message = "Course removed from before this one";
				}
				try {
					await api.send("PUT", `${base}/prerequisites`, { courseIds: next });
				} catch (error) {
					if (error instanceof AdminRequestFailed && error.code === "PREREQUISITE_CYCLE") {
						throw new AdminRequestFailed(
							422,
							"That course already needs this one first, directly or through others, so it cannot come before it.",
						);
					}
					throw error;
				}
				return go(context, `${coursePath(courseId)}/details`, message, "prerequisites");
			}
			const saved = await api.send<ApiCourse>("PATCH", base, {
				expectedUpdatedAt: optional(form, "expectedUpdatedAt"),
				title: text(form, "title"),
				slug: text(form, "slug"),
				description: text(form, "description"),
				// A picture kept with Monopane carries the point its crops keep in view.
				imageUrl: withFocus(text(form, "imageUrl"), text(form, "focus")) || null,
				tags: text(form, "tags")
					.split(",")
					.map((tag) => tag.trim())
					.filter(Boolean),
				estimatedMinutes: whole(form, "estimatedMinutes") ?? null,
				level: optional(form, "level") ?? null,
				language: optional(form, "language") ?? null,
				audience: optional(form, "audience") ?? null,
				objectives: lines(form, "objectives"),
				sequential: form.get("sequential") === "on",
				...scheduleFromForm(form),
			});
			// A cover picture sent with the form: Monopane keeps it and makes it the
			// course's picture, in place of the address above and of the cover before.
			const cover = chosenFile(form, "cover");
			if (cover) {
				await uploadFile(api, cover, { purpose: "course_cover", courseId });
				return go(
					context,
					`${coursePath(courseId)}/details`,
					live("Course saved, with its new cover picture", saved.status === "published"),
				);
			}
			return go(
				context,
				`${coursePath(courseId)}/details`,
				live("Course saved", saved.status === "published"),
			);
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(base));
		if (course instanceof Response) return course;
		const ids = course.prerequisites ?? [];
		// Every course only for someone offered the form that adds one; anyone
		// else reads just the courses listed (at most ten), so a page read often
		// costs no more than it did.
		const may = await mayChange(context, "project.content.write");
		const all = may
			? await api.all<ApiCourse>("/courses")
			: (
					await Promise.all(
						ids.map((id) =>
							api.get<ApiCourse>(`/courses/${id}`).catch((error: unknown) => {
								// Deleted meanwhile: left out, as from the list.
								if (error instanceof AdminRequestFailed && error.status === 404) return null;
								throw error;
							}),
						),
					)
				).filter((item): item is ApiCourse => item !== null);
		const byId = new Map(all.map((item) => [item.id, item]));
		return {
			course: courseHead(course),
			version: course.updatedAt,
			prerequisites: ids.map((id, i) => ({
				id,
				title: byId.get(id)?.title ?? "A course that is no longer there",
				href: `/admin/courses/${id}`,
				published: byId.get(id)?.status === "published",
				first: i === 0,
				last: i === ids.length - 1,
			})),
			addable:
				!may || ids.length >= MAX_PREREQUISITES
					? []
					: all
							.filter((item) => item.id !== course.id && !ids.includes(item.id))
							.map((item) => ({ id: item.id, title: item.title })),
			values: valuesAfter(
				{
					title: course.title,
					slug: course.slug,
					description: course.description ?? "",
					imageUrl: course.imageUrl ?? "",
					focus: pictureFocus(course.imageUrl ?? "") ?? "",
					tags: course.tags.join(", "),
					estimatedMinutes: course.estimatedMinutes ? String(course.estimatedMinutes) : "",
					level: course.level ?? "",
					language: course.language ?? "",
					audience: course.audience ?? "",
					objectives: (course.objectives ?? []).join("\n"),
					sequential: course.sequential ? "on" : "",
					discussion: course.discussion ?? "off",
					...scheduleValues(course),
					...acceptValues(course.acceptCompletionsWithinMonths),
					...achievementValues(course.achievement),
				},
				result.typed,
			),
			focusable: pictureFocus(course.imageUrl ?? "") !== null,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A module ---------------------------------------------------------------

export interface ModuleData extends AdminPage {
	/** The version shown, sent back so a save over someone else's is refused. */
	version: string;
	course: CourseHead;
	values: Record<string, string>;
	/** When its lessons open, as a fact, for someone who may not change it. */
	opens: string;
	scheduled: { publishAt: string; unpublishAt: string };
}

export function modulePage(context: PageContext): Promise<PageResult<ModuleData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const moduleId = context.params.moduleId ?? "";
		const path = `/courses/${courseId}/modules/${moduleId}`;
		const result = await handle(context, async (form) => {
			await api.send("PATCH", path, {
				expectedUpdatedAt: optional(form, "expectedUpdatedAt"),
				title: text(form, "title"),
				description: text(form, "description"),
				...releaseFromForm(form),
				...scheduleFromForm(form),
			});
			return go(context, coursePath(courseId), "Module saved", moduleId);
		});
		if (result instanceof Response) return result;

		const read = await found(
			context,
			Promise.all([api.get<ApiCourse>(`/courses/${courseId}`), api.get<ApiModule>(path)]),
		);
		if (read instanceof Response) return read;
		const [course, module] = read;
		return {
			course: courseHead(course),
			version: module.updatedAt,
			values: valuesAfter(
				{
					title: module.title,
					description: module.description ?? "",
					...releaseValues(module),
					...scheduleValues(module),
				},
				result.typed,
			),
			opens: releaseFact(module),
			scheduled: scheduleFact(module),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A module of another course ---------------------------------------------

export interface UseModuleData extends AdminPage {
	course: CourseHead;
	/** The modules kept in the academy's other courses that this one does not use. */
	choices: { id: string; title: string }[];
}

/** Choose a module of another course to use at the end of this one too. */
export function useModulePage(context: PageContext): Promise<PageResult<UseModuleData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const result = await handle(context, async (form) => {
			const { modules } = await readOutline(api, courseId);
			await api.send("PUT", `/courses/${courseId}/modules`, {
				moduleIds: [...modules.map((module) => module.id), text(form, "id")],
			});
			return go(context, coursePath(courseId), "Module added at the end of this course");
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const [own, all, modules] = await Promise.all([
			readOutline(api, courseId),
			api.all<ApiCourse>("/courses"),
			api.all<ApiModule>("/modules"),
		]);
		// A shared copy's modules are its own: they change only with the course it copies.
		const others = new Map(
			all
				.filter((item) => item.id !== courseId && !item.sharedFrom)
				.map((item) => [item.id, item.title]),
		);
		return {
			course: courseHead(course),
			choices: modules
				.filter(
					(module) =>
						others.has(module.homeCourseId) && !own.modules.some((mine) => mine.id === module.id),
				)
				.map((module) => ({
					id: module.id,
					title: `${module.title} (${others.get(module.homeCourseId)})`,
				})),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A lesson's activities --------------------------------------------------

/** A kind of question as stored, and "true_false", made as one right answer of two choices. */
export type QuestionKind =
	| "multiple_choice"
	| "true_false"
	| "multi_select"
	| "fill_in_blank"
	| "short_answer"
	| "matching"
	| "ordering"
	| "numeric";
type ActivityType = ApiActivity["type"];

export const QUESTION_KINDS: { value: QuestionKind; label: string }[] = [
	{ value: "multiple_choice", label: "One right answer" },
	{ value: "true_false", label: "True or false" },
	{ value: "multi_select", label: "Several right answers" },
	{ value: "fill_in_blank", label: "Fill in the blank" },
	{ value: "short_answer", label: "Short answer" },
	{ value: "matching", label: "Matching" },
	{ value: "ordering", label: "Ordering" },
	{ value: "numeric", label: "Number" },
];
const KIND_LABELS = Object.fromEntries(
	QUESTION_KINDS.map((kind) => [kind.value, kind.label]),
) as Record<QuestionKind, string>;
export const ACTIVITY_TYPES: { value: ActivityType; label: string }[] = [
	{ value: "reading", label: "Reading" },
	{ value: "video", label: "Video" },
	{ value: "external_link", label: "Link" },
	{ value: "embed", label: "Embedded page" },
	{ value: "quiz", label: "Quiz" },
	{ value: "hand_in", label: "Hand-in" },
	{ value: "role_play", label: "Role-play" },
	{ value: "taught_session", label: "Taught session" },
	{ value: "scorm", label: "SCORM package" },
	{ value: "live_session", label: "Live session" },
];
/** A kind's name inside a sentence: "Add reading", but "Add SCORM package". */
export function inSentence(label: string): string {
	const first = label.split(" ")[0] ?? "";
	return first.length > 1 && first === first.toUpperCase() ? label : label.toLowerCase();
}
/**
 * A lab (hands-on work checked by the project's own backend, or embedded
 * from a lab provider) and a practice task (done on this site and graded by
 * the project's own backend) are made through Monopane's API or its
 * connector, not here: this area shows them, changes their titles, and keeps
 * their settings. So is work someone watches and signs by a link (its
 * assessors and its scoring guide), and a library course's activity (a course licensed from
 * a content provider, added from the Content library): it keeps the course it
 * plays.
 */
export const TYPE_LABELS = {
	...Object.fromEntries(ACTIVITY_TYPES.map((type) => [type.value, type.label])),
	lab: "Lab",
	practice: "Practice task",
	observation: "Watched work",
	acknowledgement: "Acknowledgement",
	provider: "Library course",
} as Record<ActivityType, string>;

/** The top of every page about one lesson. */
export interface LessonHead {
	id: string;
	title: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	href: string;
	detailsHref: string;
	/** The lesson as users see it; null until it and what is above it are published. */
	viewHref: string | null;
}

export interface EditorActivity {
	id: string;
	typeLabel: string;
	title: string;
	/** One line about what it holds: "4 questions", "About 2 min". */
	summary: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	first: boolean;
	last: boolean;
	href: string;
	/** A quiz's or package's results under Reports; null for any other kind. */
	resultsHref: string | null;
}

export interface LessonData extends AdminPage {
	course: CourseHead;
	lesson: LessonHead;
	activities: EditorActivity[];
	/** One link per kind of activity that can be added. */
	add: { label: string; href: string }[];
}

const stringList = (value: unknown): string[] =>
	Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const stringOf = (value: unknown): string => (typeof value === "string" ? value : "");

type RawQuestion = Record<string, unknown> & { id: string; type: QuestionKind; text: string };

function questionsOf(config: Record<string, unknown>): RawQuestion[] {
	return Array.isArray(config.questions) ? (config.questions as RawQuestion[]) : [];
}

function activitySummary(activity: ApiActivity): string {
	const config = activity.config ?? {};
	if (activity.type === "quiz") {
		const count = questionsOf(config).length;
		const pass = typeof config.passingThreshold === "number" ? config.passingThreshold : 0.7;
		return `${count} ${count === 1 ? "question" : "questions"}, ${Math.round(pass * 100)}% to pass`;
	}
	if (activity.type === "reading") {
		const words = stringOf(config.content).split(/\s+/).filter(Boolean).length;
		return `${words} ${words === 1 ? "word" : "words"}`;
	}
	if (activity.type === "hand_in") return gradedText(config);
	if (activity.type === "role_play") return `With ${stringOf(config.characterName)}`;
	if (activity.type === "taught_session") return stringOf(config.subject);
	return stringOf(config.url);
}

async function readLesson(context: PageContext, api: AdminApi, courseId: string, lessonId: string) {
	const read = await found(
		context,
		Promise.all([
			api.get<ApiCourse>(`/courses/${courseId}`),
			api.get<ApiLesson>(`/courses/${courseId}/lessons/${lessonId}`),
			api.all<ApiModule>(`/courses/${courseId}/modules`),
		]),
	);
	if (read instanceof Response) return read;
	const [course, lesson, modules] = read;
	const module = modules.find((item) => item.id === lesson.moduleId);
	const visible =
		course.status === "published" &&
		lesson.status === "published" &&
		(!module || module.status === "published");
	const head: LessonHead = {
		id: lesson.id,
		title: lesson.title,
		published: lesson.status === "published",
		state: stateOf(lesson.status),
		href: lessonPath(courseId, lessonId),
		detailsHref: `${lessonPath(courseId, lessonId)}/details`,
		viewHref: visible ? `/courses/${course.slug}/${lesson.id}` : null,
	};
	return { course, lesson, modules: modules.sort(byPosition), head };
}

export function lessonPage(context: PageContext): Promise<PageResult<LessonData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const lessonId = context.params.lessonId ?? "";
		const base = `/courses/${courseId}/lessons/${lessonId}`;
		const here = lessonPath(courseId, lessonId);
		const result = await handle(context, async (form) => {
			const id = text(form, "id");
			switch (text(form, "do")) {
				case "toggle-lesson": {
					const status = flip(text(form, "status"), await submitsForReview(context));
					await api.send("PATCH", base, { status });
					return go(context, here, toggledMessage("Lesson", status));
				}
				case "toggle-activity": {
					await api.send("PATCH", `${base}/activities/${id}`, {
						status: flip(text(form, "status"), await submitsForReview(context)),
					});
					return go(context, here, "Activity updated", id);
				}
				case "delete-activity": {
					await api.send("DELETE", `${base}/activities/${id}`);
					return go(context, here, "Activity moved to the trash");
				}
				case "move-activity": {
					const activities = (await api.all<ApiActivity>(`${base}/activities`)).sort(byPosition);
					const order = moved(
						activities.map((item) => item.id),
						id,
						text(form, "direction"),
					);
					await api.send("PUT", `${base}/activities/reorder`, { order });
					return go(context, here, "Activity moved", id);
				}
				default:
					throw new AdminRequestFailed(400, "That form is not one this page knows.");
			}
		});
		if (result instanceof Response) return result;

		const read = await readLesson(context, api, courseId, lessonId);
		if (read instanceof Response) return read;
		const activities = (await api.all<ApiActivity>(`${base}/activities`)).sort(byPosition);
		return {
			course: courseHead(read.course),
			lesson: read.head,
			activities: activities.map((activity, index) => ({
				id: activity.id,
				typeLabel: TYPE_LABELS[activity.type] ?? activity.type,
				title: activity.title,
				summary: activitySummary(activity),
				published: activity.status === "published",
				state: stateOf(activity.status),
				first: index === 0,
				last: index === activities.length - 1,
				href: activityPath(courseId, lessonId, activity.id),
				resultsHref: activityResultsHref(activity.type, activity.id),
			})),
			add: ACTIVITY_TYPES.map((type) => ({
				label: type.label,
				href: `${here}/activities/new?type=${type.value}`,
			})),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A lesson's details -----------------------------------------------------

export interface LessonDetailsData extends AdminPage {
	/** The version shown, sent back so a save over someone else's is refused. */
	version: string;
	course: CourseHead;
	lesson: LessonHead;
	modules: { id: string; title: string }[];
	values: Record<string, string>;
	/** When it opens, as a fact, for someone who may not change it. */
	opens: string;
	scheduled: { publishAt: string; unpublishAt: string };
}

export function lessonDetailsPage(context: PageContext): Promise<PageResult<LessonDetailsData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const lessonId = context.params.lessonId ?? "";
		const base = `/courses/${courseId}/lessons/${lessonId}`;
		const result = await handle(context, async (form) => {
			if (text(form, "do") === "delete-lesson") {
				if (text(form, "confirm") !== "yes") {
					throw new AdminRequestFailed(400, "Tick the box to confirm deleting the lesson.");
				}
				await api.send("DELETE", base);
				return go(context, coursePath(courseId), "Lesson moved to the trash");
			}
			await api.send("PATCH", base, {
				expectedUpdatedAt: optional(form, "expectedUpdatedAt"),
				title: text(form, "title"),
				description: text(form, "description"),
				moduleId: optional(form, "moduleId") ?? null,
				objectives: lines(form, "objectives"),
				estimatedMinutes: whole(form, "estimatedMinutes") ?? null,
				...releaseFromForm(form),
				...scheduleFromForm(form),
			});
			return go(
				context,
				`${lessonPath(courseId, lessonId)}/details`,
				live("Lesson saved", await lessonShown(context, api, courseId, lessonId)),
			);
		});
		if (result instanceof Response) return result;

		const read = await readLesson(context, api, courseId, lessonId);
		if (read instanceof Response) return read;
		return {
			course: courseHead(read.course),
			lesson: read.head,
			version: read.lesson.updatedAt,
			modules: read.modules.map((module) => ({ id: module.id, title: module.title })),
			values: valuesAfter(
				{
					title: read.lesson.title,
					description: read.lesson.description ?? "",
					moduleId: read.lesson.moduleId ?? "",
					objectives: (read.lesson.objectives ?? []).join("\n"),
					estimatedMinutes: read.lesson.estimatedMinutes
						? String(read.lesson.estimatedMinutes)
						: "",
					...releaseValues(read.lesson),
					...scheduleValues(read.lesson),
				},
				result.typed,
			),
			opens: releaseFact(read.lesson),
			scheduled: scheduleFact(read.lesson),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One activity -----------------------------------------------------------

export interface EditorQuestion {
	id: string;
	kindLabel: string;
	text: string;
	href: string;
}

export interface ActivityData extends AdminPage {
	/** The version shown, sent back so a save over someone else's is refused. */
	version: string;
	course: CourseHead;
	lesson: LessonHead;
	/** Null for one that is being made. */
	activityId: string | null;
	type: ActivityType;
	typeLabel: string;
	published: boolean;
	/** Draft, in review or published (state.ts). */
	state: State;
	values: Record<string, string>;
	/** A quiz's questions. Empty for the other kinds, and for a quiz being made. */
	questions: EditorQuestion[];
	addQuestionHref: string | null;
	/** A SCORM activity's package, once one is uploaded. */
	package: PackageFacts | null;
	/** Why a SCORM activity's package cannot be shown or uploaded, when it cannot. */
	packageProblem: string | null;
	/** A live session's coming times, as text; each is changed on the Live sessions page. */
	sessions: { when: string; places: string; href: string }[];
	/** Where a time is scheduled for a live session; null for the other kinds. */
	scheduleHref: string | null;
	/** A hand-in's possible reviewers, the ones named ticked; empty for the other kinds. */
	reviewers: ReviewerChoice[];
	/** A hand-in's settings as facts, for someone who may not change them; null for the other kinds. */
	handInFacts: { name: string; value: string }[] | null;
	/** A hand-in graded by a scoring guide: the form leaves out points and the pass mark. */
	byGuide: boolean;
	/** The courses a role-play may take as background; empty for the other kinds. */
	backgrounds: { value: string; label: string }[];
	/** A saved role-play's try and how often people did it; null for the other kinds. */
	rolePlay: { view: RolePlayView; carried: Record<string, string>; use: string | null } | null;
	/** A taught session's files, outline and try; null for the other kinds. */
	session: SessionFacts | null;
}

export interface SessionFacts {
	/** The PDFs it is taught from, as its form lists them. */
	files: { value: string; label: string }[];
	/** What changed in its sources since it was last tried. */
	changes: string | null;
	/** Whether it was tried as it is now: only then can it be published. */
	tried: boolean;
	sections: { id: string; title: string; facts: string; href: string }[];
	addHref: string;
	/** Null until it has an outline. */
	talk: SessionTalk | null;
	carried: Record<string, string>;
}

/** What Monopane says of a SCORM package (getScormPackage). */
interface ApiPackage {
	version: "1.2" | "2004";
	edition: string | null;
	title: string | null;
	launchPath: string;
	scoCount: number;
	fileCount: number;
	size: number;
	uploadedAt: string;
}

export interface PackageFacts {
	items: { name: string; value: string; code?: boolean }[];
	/** More than one SCO: only the first plays, and the page says so. */
	scoCount: number;
}

function megabytes(bytes: number): string {
	const mb = bytes / 1024 / 1024;
	return mb >= 10 ? `${Math.round(mb)} MB` : `${Math.max(0.1, Math.round(mb * 10) / 10)} MB`;
}

/** The facts an admin wants about a package. */
export function packageFacts(pkg: ApiPackage): PackageFacts {
	return {
		scoCount: pkg.scoCount,
		items: [
			...(pkg.title ? [{ name: "Title", value: pkg.title }] : []),
			{
				name: "SCORM",
				value:
					pkg.edition && pkg.edition !== pkg.version
						? `${pkg.version} (${pkg.edition})`
						: pkg.version,
			},
			{ name: "Starts at", value: pkg.launchPath, code: true },
			{
				name: "Parts",
				value: pkg.scoCount > 1 ? `${pkg.scoCount} SCOs; only the first plays here` : "One SCO",
			},
			{ name: "Size", value: `${megabytes(pkg.size)}, ${pkg.fileCount} files` },
			{ name: "Uploaded", value: new Date(pkg.uploadedAt).toISOString().slice(0, 10) },
		],
	};
}

/** A SCORM activity's package (`activity` is its address at Monopane), or why it cannot be read. */
async function readPackage(
	api: AdminApi,
	activity: string,
): Promise<{ facts: PackageFacts | null; problem: string | null }> {
	try {
		return { facts: packageFacts(await api.get<ApiPackage>(`${activity}/package`)), problem: null };
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return { facts: null, problem: failure.status === 404 ? null : failure.message };
	}
}

/**
 * PackageUpload's two posts, on the activity's page or its course's:
 * `package-address` asks for the address the page's script sends the zip
 * to (it never passes through this site), `complete-package` has Monopane
 * check it. Null for any other form.
 */
async function packageAction(
	context: PageContext,
	api: AdminApi,
	activity: string,
	form: FormData,
	back: string,
): Promise<Response | null> {
	const action = text(form, "do");
	if (action === "package-address") {
		try {
			const upload = await api.send<{ uploadUrl: string; headers?: Record<string, string> }>(
				"POST",
				`${activity}/package`,
				{ size: Number(text(form, "size")) },
			);
			return Response.json({ uploadUrl: upload.uploadUrl, headers: upload.headers ?? {} });
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			return Response.json({ error: failure.message }, { status: 400 });
		}
	}
	if (action === "complete-package") {
		// Monopane checks the zip it was sent, and says why when it refuses it.
		const pkg = await api.send<ApiPackage>("POST", `${activity}/package/complete`);
		return go(
			context,
			back,
			`Package uploaded: SCORM ${pkg.version}${pkg.scoCount > 1 ? `, ${pkg.scoCount} SCOs` : ""}`,
		);
	}
	return null;
}

/**
 * VideoUpload's first post, on a video activity's page: the address the
 * page's script sends the file to (it never passes through this site).
 */
async function videoAddress(api: AdminApi, form: FormData, lessonId: string): Promise<Response> {
	const name = text(form, "fileName");
	try {
		if (!/\.(mp4|m4v)$/i.test(name)) {
			throw new AdminRequestFailed(
				400,
				"Choose an MP4 file. Save any other kind of video as an MP4 with H.264 video and AAC sound first.",
			);
		}
		const started = await api.send<{
			upload: ApiUpload;
			uploadUrl: string;
			headers?: Record<string, string>;
		}>("POST", "/uploads", {
			name,
			contentType: "video/mp4",
			size: Number(text(form, "size")),
			purpose: "lesson",
			lessonId,
		});
		return Response.json({
			uploadId: started.upload.id,
			uploadUrl: started.uploadUrl,
			headers: started.headers ?? {},
		});
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return Response.json({ error: failure.message }, { status: 400 });
	}
}

/**
 * The video a form's script sent, checked by Monopane, whose address becomes
 * the form's: kept there too when the rest of the form is refused.
 */
async function takeVideo(api: AdminApi, form: FormData): Promise<void> {
	const id = text(form, "uploadId");
	if (!id) return;
	const upload = await api.send<ApiUpload>("POST", `/uploads/${encodeURIComponent(id)}/complete`);
	form.set("url", upload.url ?? "");
}

/**
 * The caption file a video's form sent, kept with Monopane as a file of the
 * lesson, whose address joins the form's captions in place of the one its
 * language had: kept there too when the rest of the form is refused.
 */
async function takeCaptions(api: AdminApi, form: FormData, lessonId: string): Promise<void> {
	const file = chosenFile(form, "captionFile");
	if (!file) return;
	if (!/\.vtt$/i.test(file.name)) {
		throw new AdminRequestFailed(
			400,
			"Choose a WebVTT file (.vtt). Convert captions in another format, such as .srt, to WebVTT first.",
		);
	}
	const language = languageTag(text(form, "captionLanguage"));
	// Monopane's own rule: a code of two or three letters first, never a name ("English").
	if (!language || !/^[a-z]{2,3}(-|$)/i.test(language)) {
		throw new AdminRequestFailed(
			400,
			"Say what language the caption file is in, as in en or pt-BR.",
		);
	}
	const upload = await uploadFile(api, file, { purpose: "lesson", lessonId }, "text/vtt");
	// In the old line's place: the order says which file a player turns on when none fits the page.
	const all = lines(form, "captions");
	const same = (line: string) => line.split(/\s+/)[0]?.toLowerCase() === language.toLowerCase();
	const at = all.findIndex(same);
	const others = all.filter((line) => !same(line));
	others.splice(at < 0 ? others.length : at, 0, `${language} ${upload.url}`);
	form.set("captions", others.join("\n"));
	form.delete("captionLanguage");
}

/** A number as typed: "1.5" or "1,5", spaces ignored; null when it is not one. */
export function numberFrom(typed: string): number | null {
	const compact = typed.replace(/\s+/g, "");
	if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(compact)) return null;
	return Number(compact.replace(",", "."));
}

/** A matching question's pair, "the item = what it matches", from one line. */
function pairFrom(line: string): { prompt: string; match: string } {
	const spaced = line.includes(" = ");
	const at = spaced ? line.indexOf(" = ") : line.indexOf("=");
	const prompt = at < 0 ? "" : line.slice(0, at).trim();
	const match = at < 0 ? "" : line.slice(at + (spaced ? 3 : 1)).trim();
	if (!prompt || !match) {
		throw new AdminRequestFailed(
			400,
			`"${line}" is not a pair. Write each pair on its own line as the item, then = and what it matches.`,
		);
	}
	return { prompt, match };
}

/** A question as Monopane stores it, from the fields of a form. Its picture is added after (questionPicture). */
export function questionFromForm(form: FormData, id: string, kind: string): RawQuestion {
	// Shown under the question once the quiz is sent; left empty, there is none.
	const explanation = optional(form, "explanation");
	const imageAlt = optional(form, "imageAlt");
	const base = {
		id,
		text: text(form, "text"),
		...(explanation ? { explanation } : {}),
		...(imageAlt ? { imageAlt } : {}),
	};
	const answers = lines(form, "answers");
	if (kind === "true_false") {
		// Editable, for an academy in another language; True and False when left empty.
		const options = lines(form, "options");
		return {
			...base,
			type: "multiple_choice",
			options: options.length > 0 ? options : ["True", "False"],
			correctAnswer: answers[0] ?? "",
		};
	}
	if (kind === "matching") {
		const distractors = lines(form, "options");
		return {
			...base,
			type: kind,
			pairs: answers.map(pairFrom),
			...(distractors.length > 0 ? { distractors } : {}),
		};
	}
	if (kind === "ordering") return { ...base, type: kind, items: answers };
	if (kind === "numeric") {
		const correctValue = numberFrom(answers[0] ?? "");
		if (correctValue === null) {
			throw new AdminRequestFailed(400, "The right number has to be a number, such as 1.5.");
		}
		const typedTolerance = text(form, "tolerance");
		const tolerance = typedTolerance ? numberFrom(typedTolerance) : 0;
		if (tolerance === null || tolerance < 0) {
			throw new AdminRequestFailed(
				400,
				"How far off still counts as right has to be a number, 0 or more, such as 0.1.",
			);
		}
		const unit = optional(form, "unit");
		return {
			...base,
			type: kind,
			correctValue,
			...(tolerance > 0 ? { tolerance } : {}),
			...(unit ? { unit } : {}),
		};
	}
	if (kind === "multiple_choice") {
		return {
			...base,
			type: kind,
			options: lines(form, "options"),
			correctAnswer: answers[0] ?? "",
		};
	}
	if (kind === "multi_select") {
		return { ...base, type: kind, options: lines(form, "options"), correctAnswers: answers };
	}
	if (kind === "fill_in_blank") return { ...base, type: kind, acceptedAnswers: answers };
	if (kind === "short_answer") return { ...base, type: kind, acceptedPatterns: answers };
	throw new AdminRequestFailed(400, "Choose what kind of question this is.");
}

/** A question as its form saves it, over the one it replaces: its picture stays unless removed. */
export function editedQuestion(form: FormData, existing: RawQuestion): RawQuestion {
	const question = questionFromForm(form, existing.id, existing.type);
	const removed = form.get("removeImage") !== null;
	if (existing.match !== undefined) question.match = existing.match;
	if (existing.imageUrl !== undefined && !removed) question.imageUrl = existing.imageUrl;
	return question;
}

/**
 * The question with the picture its form sent, kept with Monopane as a file
 * of the lesson; as it was when none was chosen, but for a description with
 * no picture to describe.
 */
async function questionPicture(
	api: AdminApi,
	form: FormData,
	lessonId: string,
	question: RawQuestion,
): Promise<RawQuestion> {
	const file = chosenFile(form, "image");
	if (!file) return question.imageUrl ? question : { ...question, imageAlt: undefined };
	if (declaredType(file) === "application/pdf") {
		throw new AdminRequestFailed(400, "A question's picture has to be a picture, not a PDF.");
	}
	if (!question.imageAlt) throw new AdminRequestFailed(400, NO_DESCRIPTION);
	const upload = await uploadFile(api, file, { purpose: "lesson", lessonId });
	return { ...question, imageUrl: upload.url };
}

const NO_DESCRIPTION = "Say what the picture shows, for someone who cannot see it.";

/** A right answer has to be one of the choices, letter for letter; a picture needs its description. */
function checkQuestion(question: RawQuestion): void {
	if (question.imageUrl && !question.imageAlt) throw new AdminRequestFailed(400, NO_DESCRIPTION);
	const options = stringList(question.options);
	const chosen =
		question.type === "multiple_choice"
			? [stringOf(question.correctAnswer)]
			: question.type === "multi_select"
				? stringList(question.correctAnswers)
				: [];
	for (const answer of chosen) {
		if (!options.includes(answer)) {
			throw new AdminRequestFailed(
				400,
				`"${answer}" is given as a right answer but is not one of the choices. Write it exactly as the choice is written.`,
			);
		}
	}
}

/** "1:35" or "1:02:05" as seconds; null when it is not a time. */
function secondsOf(time: string): number | null {
	if (!/^\d+(:\d{1,2}){0,2}$/.test(time)) return null;
	return time.split(":").reduce((total, part) => total * 60 + Number(part), 0);
}

/** "en https://.../en.vtt" per line: a caption file and its language. */
export function captionsFromForm(form: FormData): { language: string; url: string }[] {
	return lines(form, "captions").map((line) => {
		const [language, url, ...rest] = line.split(/\s+/);
		if (!url || rest.length > 0 || !httpsOrLocal(url)) {
			throw new AdminRequestFailed(
				400,
				`"${line}" is not a caption file. Write its language, a space, then the https address of its .vtt file.`,
			);
		}
		return { language, url };
	});
}

/** "1:35 Title" per line: where a chapter starts, and its name. */
export function chaptersFromForm(form: FormData): { startSeconds: number; title: string }[] {
	return lines(form, "chapters").map((line) => {
		const [time = "", ...words] = line.split(/\s+/);
		const startSeconds = secondsOf(time);
		if (startSeconds === null || words.length === 0) {
			throw new AdminRequestFailed(
				400,
				`"${line}" is not a chapter. Write where it starts (1:35), a space, then its name.`,
			);
		}
		return { startSeconds, title: words.join(" ") };
	});
}

export function captionLines(value: unknown): string {
	if (!Array.isArray(value)) return "";
	return value
		.map((caption) => `${stringOf(caption?.language)} ${stringOf(caption?.url)}`.trim())
		.filter(Boolean)
		.join("\n");
}

export function chapterLines(value: unknown): string {
	if (!Array.isArray(value)) return "";
	return value
		.filter((chapter) => typeof chapter?.startSeconds === "number")
		.map((chapter) => `${clockTime(chapter.startSeconds)} ${stringOf(chapter.title)}`)
		.join("\n");
}

function configFromForm(
	form: FormData,
	type: string,
	/** Its settings before the form. */
	config: Record<string, unknown> = {},
): Record<string, unknown> {
	if (type === "reading") {
		return { content: text(form, "content"), estimatedMinutes: whole(form, "minutes") };
	}
	if (type === "video") {
		const minutes = whole(form, "durationMinutes");
		return {
			url: text(form, "url"),
			description: optional(form, "description"),
			durationSeconds: minutes ? minutes * 60 : undefined,
			transcript: optional(form, "transcript") ?? null,
			captions: captionsFromForm(form),
			chapters: chaptersFromForm(form),
		};
	}
	if (type === "external_link") {
		return {
			url: text(form, "url"),
			description: optional(form, "description"),
			openInNewTab: form.get("newTab") === "on",
			buttonLabel: optional(form, "buttonLabel"),
			imageUrl: optional(form, "imageUrl"),
		};
	}
	if (type === "embed") {
		return {
			url: text(form, "url"),
			height: whole(form, "height"),
			description: optional(form, "description"),
		};
	}
	if (type === "scorm") return { description: optional(form, "description") };
	if (type === "live_session") {
		return { description: optional(form, "description"), emails: form.get("emails") === "on" };
	}
	if (type === "hand_in") return handInSettings(form, config);
	if (type === "role_play") return rolePlaySettings(form);
	if (type === "taught_session") return sessionSettings(form, {});
	throw new AdminRequestFailed(400, "Choose what kind of activity this is.");
}

/** How hard a role-play's character is. */
export const ROLE_PLAY_DIFFICULTIES = [
	{ value: "easy_going", label: "Easy-going", hint: "Friendly, and quick to agree." },
	{ value: "neutral", label: "Neutral", hint: "Fair, and wants a reason." },
	{ value: "difficult", label: "Difficult", hint: "Impatient and doubtful, never abusive." },
];

/** What a new role-play's form starts with: a whole one, to change, never an empty page. */
const ROLE_PLAY_EXAMPLE = {
	title: "A customer who wants to cancel",
	situation:
		"Sam runs support at a company of 40 people that pays for your product. Last week an import failed twice and nobody answered Sam's ticket for three days. Sam has asked for a call.",
	userRole: "The account manager who looks after Sam's company",
	goal: "Understand what went wrong for Sam, and agree on one next step.",
	characterName: "Sam",
	character:
		"Head of support, direct and short of time. Annoyed about the silence more than about the failed import. Would stay if someone owned the problem and gave a date. Does not say so unless asked.",
	difficulty: "neutral",
	opening: "Thanks for calling. I'll be honest, I'm ready to cancel.",
	criteria: [
		"Asks what happened before offering anything",
		"Says sorry for the three days without an answer",
		"Offers one next step, with a date",
	].join("\n"),
	maxTurns: "10",
};

/** A role-play's settings from its form; what good looks like is one line each. */
export function rolePlaySettings(form: FormData): Record<string, unknown> {
	return {
		situation: text(form, "situation"),
		userRole: text(form, "userRole"),
		goal: text(form, "goal"),
		characterName: text(form, "characterName"),
		character: text(form, "character"),
		difficulty: text(form, "difficulty") || "neutral",
		opening: text(form, "opening"),
		criteria: text(form, "criteria")
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
		maxTurns: whole(form, "maxTurns"),
		backgroundCourseId: optional(form, "backgroundCourseId"),
	};
}

/**
 * The try on a role-play's own page: the same conversation a person has, with
 * the version last saved. Nothing of it is kept: the page carries it.
 */
async function tryOut(
	api: AdminApi,
	{ id, config }: ApiActivity,
	form: FormData,
): Promise<{
	latest: Parameters<typeof rolePlayTalk>[1];
	problem: { code: string; typed: string } | null;
}> {
	const maxTurns = typeof config.maxTurns === "number" ? config.maxTurns : 10;
	const turns: RolePlayTurn[] = JSON.parse(text(form, "turns") || "[]");
	const left = Number(text(form, "left"));
	const latest = { id: "try", status: "open" as const, turns, turnsLeft: left, feedback: null };
	const task = text(form, "do");
	if (task === "role-play-start") {
		return { latest: { ...latest, turns: [], turnsLeft: maxTurns }, problem: null };
	}
	const typed = text(form, "body");
	const message = task === "role-play-end" ? undefined : typed;
	if (message === "") return { latest, problem: { code: "NOTHING_SAID", typed } };
	try {
		const answer = await api.send<Pick<RolePlay, "turns" | "turnsLeft" | "feedback">>(
			"POST",
			`/activities/${id}/role-play-tries`,
			{ turns, message },
		);
		return {
			latest: { id: "try", status: message === undefined ? "finished" : "open", ...answer },
			problem: null,
		};
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return { latest, problem: { code: failure.code ?? "", typed } };
	}
}

/** What may be handed in, as the form's choice says it. */
export const HAND_IN_ALLOWS = [
	{ value: "both", label: "Text and files" },
	{ value: "text", label: "Text only" },
	{ value: "files", label: "Files only" },
];

/** Whether a hand-in's work is graded by the criteria of a scoring guide, not by points. */
export const byGuide = (config: Record<string, unknown> | undefined): boolean =>
	typeof config?.scoringGuideId === "string";

/** How a hand-in is graded, in a line: "Out of 10, 7 to pass", or "Passed or not passed". */
export function gradedText(config: Record<string, unknown>): string {
	if (byGuide(config)) return "By a scoring guide";
	return typeof config.maxScore === "number"
		? `Out of ${config.maxScore}, ${config.passMark ?? config.maxScore} to pass`
		: "Passed or not passed";
}

/**
 * A hand-in's settings from its form. Points and a pass mark go together, or
 * neither. One graded by a scoring guide keeps it: the form does not show it.
 */
export function handInSettings(
	form: FormData,
	before: Record<string, unknown> = {},
): Record<string, unknown> {
	const allows = text(form, "allows");
	const maxScore = whole(form, "maxScore");
	const passMark = text(form, "passMark") === "" ? undefined : Number(text(form, "passMark"));
	if ((maxScore === undefined) !== (passMark === undefined)) {
		throw new AdminRequestFailed(
			400,
			"Give both what it is graded out of and the pass mark, or leave both empty to grade it passed or not passed.",
		);
	}
	if (
		maxScore !== undefined &&
		passMark !== undefined &&
		!(passMark >= 0 && passMark <= maxScore)
	) {
		throw new AdminRequestFailed(400, `The pass mark has to be from 0 to ${maxScore}.`);
	}
	return {
		instructions: text(form, "instructions"),
		text: allows !== "files",
		files: allows !== "text",
		...(byGuide(before)
			? {
					scoringGuideId: before.scoringGuideId,
					// Set over the API until this page has them (#1454).
					...(before.purpose !== undefined && { purpose: before.purpose }),
					...(before.aiSuggestions !== undefined && { aiSuggestions: before.aiSuggestions }),
					...(before.grading !== undefined && { grading: before.grading }),
				}
			: maxScore !== undefined
				? { maxScore, passMark }
				: {}),
		reviewers: form
			.getAll("reviewers")
			.filter((id): id is string => typeof id === "string" && id !== ""),
	};
}

export const percentToFraction = (form: FormData): number => {
	const typed = text(form, "passPercent");
	const percent = typed === "" ? Number.NaN : Number(typed);
	return Number.isFinite(percent) && percent >= 0 && percent <= 100 ? percent / 100 : 0.7;
};

/**
 * How often a quiz may be taken, and the wait after a fail: left empty (or
 * 0 minutes), no limit. Anything else the quiz holds is kept as it was.
 */
const quizLimits = (form: FormData) => ({
	maxAttempts: whole(form, "maxAttempts"),
	cooldownMinutes: whole(form, "cooldownMinutes"),
});

/** An activity's settings as its form saves them. */
export function savedConfig(
	form: FormData,
	activity: Pick<ApiActivity, "type" | "config">,
): Record<string, unknown> {
	if (activity.type === "quiz") {
		return { ...activity.config, passingThreshold: percentToFraction(form), ...quizLimits(form) };
	}
	if (activity.type === "taught_session") return sessionSettings(form, activity.config);
	return isType(activity.type)
		? configFromForm(form, activity.type, activity.config)
		: activity.config;
}

const newQuestionId = () => `q_${crypto.randomUUID().slice(0, 8)}`;
const isType = (value: string): value is ActivityType =>
	ACTIVITY_TYPES.some((type) => type.value === value);

function activityValues(activity: ApiActivity): Record<string, string> {
	const config = activity.config ?? {};
	const seconds = typeof config.durationSeconds === "number" ? config.durationSeconds : 0;
	const threshold = typeof config.passingThreshold === "number" ? config.passingThreshold : 0.7;
	return {
		title: activity.title,
		content: stringOf(config.content),
		minutes: typeof config.estimatedMinutes === "number" ? String(config.estimatedMinutes) : "",
		url: stringOf(config.url),
		description: stringOf(config.description),
		// Rounded up, so chapters near the end stay inside the length once saved.
		durationMinutes: seconds ? String(Math.max(1, Math.ceil(seconds / 60))) : "",
		transcript: stringOf(config.transcript),
		captions: captionLines(config.captions),
		chapters: chapterLines(config.chapters),
		newTab: config.openInNewTab === false ? "" : "on",
		emails: config.emails === false ? "" : "on",
		instructions: stringOf(config.instructions),
		allows: config.text === false ? "files" : config.files === false ? "text" : "both",
		maxScore: typeof config.maxScore === "number" ? String(config.maxScore) : "",
		passMark: typeof config.passMark === "number" ? String(config.passMark) : "",
		buttonLabel: stringOf(config.buttonLabel),
		imageUrl: stringOf(config.imageUrl),
		situation: stringOf(config.situation),
		userRole: stringOf(config.userRole),
		goal: stringOf(config.goal),
		characterName: stringOf(config.characterName),
		character: stringOf(config.character),
		difficulty: stringOf(config.difficulty) || "neutral",
		opening: stringOf(config.opening),
		criteria: stringList(config.criteria).join("\n"),
		maxTurns: typeof config.maxTurns === "number" ? String(config.maxTurns) : "10",
		backgroundCourseId: stringOf(config.backgroundCourseId),
		subject: stringOf(config.subject),
		level: stringOf(config.level) || "beginner",
		sessionMinutes: String(config.minutes ?? 15),
		chosen: sourcesIn(config)
			.map(({ id }) => id)
			.join(" "),
		everyone: sourcesIn(config)
			.filter(({ forEveryone }) => forEveryone)
			.map(({ id }) => id)
			.join(" "),
		height: typeof config.height === "number" ? String(config.height) : "",
		passPercent: String(Math.round(threshold * 100)),
		maxAttempts: typeof config.maxAttempts === "number" ? String(config.maxAttempts) : "",
		cooldownMinutes:
			typeof config.cooldownMinutes === "number" && config.cooldownMinutes > 0
				? String(config.cooldownMinutes)
				: "",
	};
}

/**
 * The picture or PDF a reading's form sent, kept with Monopane as a file of
 * the lesson; null when none was chosen.
 */
async function readingFile(api: AdminApi, form: FormData, lessonId: string) {
	const file = chosenFile(form, "file");
	return file ? uploadFile(api, file, { purpose: "lesson", lessonId }) : null;
}

export function activityPage(context: PageContext): Promise<PageResult<ActivityData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const lessonId = context.params.lessonId ?? "";
		const activityId = context.params.activityId ?? "";
		const making = activityId === "new";
		const base = `/courses/${courseId}/lessons/${lessonId}/activities`;
		const lessonHref = lessonPath(courseId, lessonId);

		const readActivity = async () => {
			const activity = (await api.all<ApiActivity>(base)).find((item) => item.id === activityId);
			if (!activity) throw new AdminRequestFailed(404, "That activity is no longer there.");
			return activity;
		};

		let tried: Awaited<ReturnType<typeof tryOut>> | null = null;
		let triedSession: SessionTry | null = null;
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "video-address") return videoAddress(api, form, lessonId);
			if (isRolePlayForm(form)) {
				tried = await tryOut(api, await readActivity(), form);
				return {};
			}
			triedSession = await trySession(api, activityId, form);
			if (triedSession) return {};
			const outlined = await sectionsAction(context, api, `${base}/${activityId}`, form);
			if (outlined) return outlined;
			await takePdf(api, form, lessonId);
			await takeVideo(api, form);
			await takeCaptions(api, form, lessonId);
			if (action === "add-activity") {
				const type = text(form, "type");
				let config: Record<string, unknown>;
				if (type === "quiz") {
					const made = questionFromForm(form, newQuestionId(), text(form, "kind"));
					checkQuestion(made);
					const question = await questionPicture(api, form, lessonId, made);
					config = {
						passingThreshold: percentToFraction(form),
						...quizLimits(form),
						questions: [question],
					};
				} else {
					config = configFromForm(form, type);
				}
				const added = type === "reading" ? await readingFile(api, form, lessonId) : null;
				if (added) config = { ...config, content: withFile(String(config.content ?? ""), added) };
				const activity = await api.send<ApiActivity>("POST", base, {
					title: text(form, "title"),
					type,
					config,
				});
				if (added) {
					return go(
						context,
						activityPath(courseId, lessonId, activity.id),
						`Reading added as a draft, with the ${added.kind === "pdf" ? "PDF" : "picture"} at the end of its text`,
					);
				}
				// A quiz usually wants more questions, and a package its zip: stay with
				// it. Anything else is done.
				if (activity.type === "scorm") {
					return go(
						context,
						activityPath(courseId, lessonId, activity.id),
						"SCORM package added as a draft. Upload its zip below.",
					);
				}
				if (activity.type === "role_play") {
					return go(
						context,
						activityPath(courseId, lessonId, activity.id),
						"Role-play added as a draft. Try it below.",
						"try",
					);
				}
				if (activity.type === "taught_session") {
					// Without one (nothing to read in the sources, no AI now) the page offers to write it.
					const written = await writeOutline(api, activity.id).catch((failure: unknown) => {
						if (failure instanceof AdminRequestFailed) return null;
						throw failure;
					});
					return go(
						context,
						activityPath(courseId, lessonId, activity.id),
						written
							? "Taught session added as a draft. Check its outline, then try it."
							: "Taught session added as a draft. Write its outline below.",
						"outline",
					);
				}
				return activity.type === "quiz"
					? go(context, activityPath(courseId, lessonId, activity.id), "Quiz added as a draft")
					: go(context, lessonHref, `${TYPE_LABELS[activity.type]} added as a draft`, activity.id);
			}
			const pkg = await packageAction(
				context,
				api,
				`${base}/${activityId}`,
				form,
				activityPath(courseId, lessonId, activityId),
			);
			if (pkg) return pkg;
			const activity = await readActivity();
			if (action === "delete-question") {
				const questions = questionsOf(activity.config);
				if (questions.length <= 1) {
					throw new AdminRequestFailed(
						400,
						"A quiz needs at least one question. Delete the quiz instead.",
					);
				}
				await api.send("PATCH", `${base}/${activityId}`, {
					type: "quiz",
					config: {
						...activity.config,
						questions: questions.filter((question) => question.id !== text(form, "questionId")),
					},
				});
				return go(context, activityPath(courseId, lessonId, activityId), "Question deleted");
			}
			const config =
				activity.type === "taught_session"
					? await withOwnSources(api, savedConfig(form, activity))
					: savedConfig(form, activity);
			const added = activity.type === "reading" ? await readingFile(api, form, lessonId) : null;
			await api.send("PATCH", `${base}/${activityId}`, {
				expectedUpdatedAt: optional(form, "expectedUpdatedAt"),
				title: text(form, "title"),
				type: activity.type,
				config: added
					? { ...config, content: withFile(String(config.content ?? ""), added) }
					: config,
			});
			const shown =
				activity.status === "published" && (await lessonShown(context, api, courseId, lessonId));
			if (added) {
				return go(
					context,
					activityPath(courseId, lessonId, activityId),
					live(
						`Reading saved, with the ${added.kind === "pdf" ? "PDF" : "picture"} at the end of its text`,
						shown,
					),
				);
			}
			if (activity.type === "role_play") {
				return go(
					context,
					activityPath(courseId, lessonId, activityId),
					live("Role-play saved", shown),
					"try",
				);
			}
			if (activity.type === "taught_session") {
				return go(
					context,
					activityPath(courseId, lessonId, activityId),
					"Taught session saved",
					"outline",
				);
			}
			return activity.type === "quiz"
				? go(context, activityPath(courseId, lessonId, activityId), live("Quiz saved", shown))
				: go(context, lessonHref, live(`${TYPE_LABELS[activity.type]} saved`, shown), activityId);
		});
		if (result instanceof Response) return result;

		const read = await readLesson(context, api, courseId, lessonId);
		if (read instanceof Response) return read;
		const shared = {
			course: courseHead(read.course),
			lesson: read.head,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
		const backgroundsFor = async (type: string) =>
			type === "role_play" || type === "taught_session"
				? (await api.all<ApiCourse>("/courses")).map(({ id, title }) => ({
						value: id,
						label: title,
					}))
				: [];

		if (making) {
			const asked = context.url.searchParams.get("type") ?? result.typed?.type ?? "";
			if (!isType(asked)) return context.rewrite("/404");
			return {
				...shared,
				version: "",
				activityId: null,
				type: asked,
				typeLabel: TYPE_LABELS[asked],
				published: false,
				state: "draft",
				values: result.typed ?? {
					...(asked === "role_play" ? ROLE_PLAY_EXAMPLE : {}),
					newTab: "on",
					passPercent: "70",
					kind: "multiple_choice",
					emails: "on",
					allows: "both",
					level: "beginner",
					sessionMinutes: "15",
					...(asked === "taught_session" ? { chosen: courseId } : {}),
				},
				questions: [],
				addQuestionHref: null,
				package: null,
				packageProblem: null,
				sessions: [],
				scheduleHref: null,
				reviewers: asked === "hand_in" ? await reviewerChoices(api, []) : [],
				handInFacts: null,
				byGuide: false,
				backgrounds: await backgroundsFor(asked),
				rolePlay: null,
				session: null,
			};
		}

		const activity = (await api.all<ApiActivity>(base)).find((item) => item.id === activityId);
		if (!activity) return context.rewrite("/404");
		const here = activityPath(courseId, lessonId, activityId);
		const { facts: pkg, problem: packageProblem } =
			activity.type === "scorm"
				? await readPackage(api, `${base}/${activityId}`)
				: { facts: null, problem: null };
		const reviewers =
			activity.type === "hand_in"
				? await reviewerChoices(api, stringList(activity.config?.reviewers))
				: [];
		const sessions =
			activity.type === "live_session"
				? await api
						.get<{ data: LiveSession[] }>(`${base}/${activityId}/live-sessions`)
						.then((read) => read.data)
						.catch(() => [])
				: [];
		return {
			...shared,
			version: activity.updatedAt,
			activityId: activity.id,
			type: activity.type,
			typeLabel: TYPE_LABELS[activity.type] ?? activity.type,
			published: activity.status === "published",
			state: stateOf(activity.status),
			// A refused outline or try has none of the form's own values.
			values: valuesAfter(
				activityValues(activity),
				activity.type === "taught_session" && result.typed?.do !== "save-activity"
					? undefined
					: result.typed,
			),
			questions:
				activity.type === "quiz"
					? questionsOf(activity.config).map((question) => ({
							id: question.id,
							kindLabel: KIND_LABELS[question.type] ?? question.type,
							text: question.text,
							href: `${here}/questions/${question.id}`,
						}))
					: [],
			addQuestionHref: activity.type === "quiz" ? `${here}/questions/new` : null,
			package: pkg,
			packageProblem,
			sessions: sessions.map((item) => ({
				when: adminWhen(item),
				places: item.status === "cancelled" ? "Cancelled" : placesText(item),
				href: sessionHref(item.id),
			})),
			scheduleHref:
				activity.type === "live_session"
					? `/admin/live-sessions/new?course=${courseId}&activity=${activity.id}`
					: null,
			reviewers,
			byGuide: activity.type === "hand_in" && byGuide(activity.config),
			handInFacts:
				activity.type === "hand_in"
					? [
							{
								name: "What is handed in",
								value:
									HAND_IN_ALLOWS.find((choice) => choice.value === activityValues(activity).allows)
										?.label ?? "Text and files",
							},
							{ name: "Graded", value: gradedText(activity.config ?? {}) },
							{
								name: "Reviewers",
								value:
									reviewers
										.filter((choice) => choice.checked)
										.map((choice) =>
											choice.hint ? `${choice.label} (${choice.hint})` : choice.label,
										)
										.join(", ") || "Nobody named",
							},
						]
					: null,
			backgrounds: await backgroundsFor(activity.type),
			rolePlay:
				activity.type === "role_play" ? await rolePlayShown(context, api, activity, tried) : null,
			session:
				activity.type === "taught_session"
					? await sessionShown(context, api, activity, here, triedSession)
					: null,
		};
	});
}

/** A saved role-play as its page tries it, with how often people did it. */
async function rolePlayShown(
	context: PageContext,
	api: AdminApi,
	activity: ApiActivity,
	tried: Awaited<ReturnType<typeof tryOut>> | null,
): Promise<ActivityData["rolePlay"]> {
	const { t } = context.locals;
	const name = stringOf(activity.config.characterName);
	const problem = tried?.problem
		? { error: refusalText(tried.problem.code, name, t), typed: tried.problem.typed }
		: null;
	const use = await api
		.get<{ started: number; messages: number; finished: number }>(
			`/activities/${activity.id}/role-play-use`,
		)
		.catch(() => null);
	return {
		view: {
			id: activity.id,
			type: "role_play",
			title: activity.title,
			done: false,
			lang: null,
			html: renderText(stringOf(activity.config.situation), t),
			talk: rolePlayTalk(activity.config, tried?.latest ?? null, true, problem, t),
			problem: null,
		},
		carried: {
			turns: JSON.stringify(tried?.latest?.turns ?? []),
			left: String(tried?.latest?.turnsLeft ?? ""),
		},
		use:
			use &&
			`Started ${plural(use.started, "time", "times")} and finished ${plural(use.finished, "time", "times")}, with ${plural(use.messages, "message", "messages")}.`,
	};
}

/** Has Monopane write a taught session's outline from its sources, over the one it has. */
const writeOutline = (api: AdminApi, activityId: string) =>
	api.send<ApiActivity>("POST", `/activities/${activityId}/session-outline`);

/** A change to a taught session's outline from the session's own page; null for another form. */
async function sectionsAction(
	context: PageContext,
	api: AdminApi,
	address: string,
	form: FormData,
): Promise<Response | null> {
	const { courseId = "", lessonId = "", activityId = "" } = context.params;
	const back = (message: string) =>
		go(context, activityPath(courseId, lessonId, activityId), message, "outline");
	const task = text(form, "do");
	if (task === "write-outline") {
		await writeOutline(api, activityId);
		return back("Outline written. Check it, then try it.");
	}
	if (task !== "move-section" && task !== "delete-section") return null;
	const { config } = await api.get<ApiActivity>(address);
	const sections = sectionsOf(config);
	const id = text(form, "id");
	const order = moved(
		sections.map((section) => section.id),
		id,
		text(form, "direction"),
	);
	const outline =
		task === "delete-section"
			? sections.filter((section) => section.id !== id)
			: order.flatMap((one) => sections.find((section) => section.id === one) ?? []);
	await api.send("PATCH", address, { type: "taught_session", config: { ...config, outline } });
	return back(task === "delete-section" ? "Section deleted" : "Section moved");
}

/** A saved taught session: its outline with how often people got to each section, and its try. */
async function sessionShown(
	{ locals }: PageContext,
	api: AdminApi,
	{ id, config }: ApiActivity,
	here: string,
	tried: SessionTry | null,
): Promise<SessionFacts> {
	const [parts, review] = await Promise.all([
		partsOf(api, config),
		api.get<SessionReview>(`/activities/${id}/taught-session-review`).catch(() => null),
	]);
	const sections = sectionsOf(config);
	const { code, typed } = tried?.problem ?? {};
	const problem =
		code === undefined ? null : { error: sessionRefusal(code, locals.t), typed: typed ?? "" };
	return {
		files: parts
			.filter(({ of }) => of === "PDF")
			.map((file) => ({ value: file.id, label: file.title })),
		changes: review && changesText(review),
		tried: review?.tried ?? true,
		sections: sections.map((section) => ({
			id: section.id,
			title: section.title,
			facts: sectionFacts(section, parts, review),
			href: `${here}/sections/${section.id}`,
		})),
		addHref: `${here}/sections/new`,
		talk:
			sections.length > 0
				? sessionTalk(config, tried?.latest ?? null, true, problem, locals.t)
				: null,
		carried: tried?.carried ?? {},
	};
}

// --- One section of a taught session ------------------------------------------

export interface SectionData extends AdminPage {
	course: CourseHead;
	lesson: LessonHead;
	session: { title: string; href: string };
	making: boolean;
	values: Record<string, string>;
	/** What it may be taught from. */
	parts: { value: string; label: string; checked: boolean }[];
}

export function sectionPage(context: PageContext): Promise<PageResult<SectionData>> {
	return signedIn(context, async (api, session) => {
		const { courseId = "", lessonId = "", activityId = "", sectionId = "" } = context.params;
		const making = sectionId === "new";
		const address = `/courses/${courseId}/lessons/${lessonId}/activities/${activityId}`;
		const href = activityPath(courseId, lessonId, activityId);

		const result = await handle(context, async (form) => {
			form.set("chosen", form.getAll("sources").join(" "));
			const { config } = await api.get<ApiActivity>(address);
			const sections = sectionsOf(config);
			const made = sectionFromForm(
				form,
				making ? `s_${crypto.randomUUID().slice(0, 8)}` : sectionId,
			);
			if (!making && !sections.some(({ id }) => id === sectionId)) {
				throw new AdminRequestFailed(404, "That section is no longer there.");
			}
			const outline = making
				? [...sections, made]
				: sections.map((section) => (section.id === sectionId ? made : section));
			await api.send("PATCH", address, { type: "taught_session", config: { ...config, outline } });
			return go(context, href, making ? "Section added" : "Section saved", "outline");
		});
		if (result instanceof Response) return result;

		const read = await readLesson(context, api, courseId, lessonId);
		if (read instanceof Response) return read;
		const activity = await found(context, api.get<ApiActivity>(address));
		if (activity instanceof Response) return activity;
		const section = sectionsOf(activity.config).find(({ id }) => id === sectionId);
		if (activity.type !== "taught_session" || (!making && !section)) {
			return context.rewrite("/404");
		}
		const values = result.typed ?? {
			title: section?.title ?? "",
			goals: section?.goals.join("\n") ?? "",
			chosen: section?.sources.join(" ") ?? "",
		};
		const chosen = new Set(values.chosen?.split(" "));
		return {
			course: courseHead(read.course),
			lesson: read.head,
			session: { title: activity.title, href },
			making,
			values,
			parts: (await partsOf(api, activity.config)).map(({ id, title, of }) => ({
				value: id,
				label: `${title} (${of})`,
				checked: chosen.has(id),
			})),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One question of a quiz -------------------------------------------------

export interface QuestionData extends AdminPage {
	course: CourseHead;
	lesson: LessonHead;
	quiz: { title: string; href: string };
	/** Null for one that is being made. */
	questionId: string | null;
	/** Fixed once the question exists. */
	kind: QuestionKind | null;
	kindLabel: string | null;
	values: Record<string, string>;
}

/** A question's right answers as its form shows them, one per line. */
function answerLines(question: RawQuestion): string[] {
	if (question.type === "multiple_choice") return [stringOf(question.correctAnswer)];
	if (question.type === "multi_select") return stringList(question.correctAnswers);
	if (question.type === "fill_in_blank") return stringList(question.acceptedAnswers);
	if (question.type === "matching") {
		const pairs = Array.isArray(question.pairs)
			? (question.pairs as Record<string, unknown>[])
			: [];
		return pairs.map((pair) => `${stringOf(pair.prompt)} = ${stringOf(pair.match)}`);
	}
	if (question.type === "ordering") return stringList(question.items);
	if (question.type === "numeric") return [String(question.correctValue ?? "")];
	return stringList(question.acceptedPatterns);
}

function questionValues(question: RawQuestion): Record<string, string> {
	const extra = question.type === "matching" ? question.distractors : question.options;
	return {
		text: question.text,
		options: stringList(extra).join("\n"),
		answers: answerLines(question).join("\n"),
		tolerance: typeof question.tolerance === "number" ? String(question.tolerance) : "",
		unit: stringOf(question.unit),
		imageUrl: stringOf(question.imageUrl),
		imageAlt: stringOf(question.imageAlt),
		explanation: stringOf(question.explanation),
	};
}

export function questionPage(context: PageContext): Promise<PageResult<QuestionData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const lessonId = context.params.lessonId ?? "";
		const activityId = context.params.activityId ?? "";
		const questionId = context.params.questionId ?? "";
		const making = questionId === "new";
		const base = `/courses/${courseId}/lessons/${lessonId}/activities`;
		const quizHref = activityPath(courseId, lessonId, activityId);

		const readQuiz = async () => {
			const activity = (await api.all<ApiActivity>(base)).find((item) => item.id === activityId);
			if (!activity || activity.type !== "quiz") {
				throw new AdminRequestFailed(404, "That quiz is no longer there.");
			}
			return activity;
		};

		const result = await handle(context, async (form) => {
			const quiz = await readQuiz();
			let questions = questionsOf(quiz.config);
			if (making) {
				const made = questionFromForm(form, newQuestionId(), text(form, "kind"));
				checkQuestion(made);
				questions = [...questions, await questionPicture(api, form, lessonId, made)];
			} else {
				const existing = questions.find((question) => question.id === questionId);
				if (!existing) throw new AdminRequestFailed(404, "That question is no longer there.");
				const edited = editedQuestion(form, existing);
				checkQuestion(edited);
				const question = await questionPicture(api, form, lessonId, edited);
				questions = questions.map((item) => (item.id === questionId ? question : item));
			}
			await api.send("PATCH", `${base}/${activityId}`, {
				type: "quiz",
				config: { ...quiz.config, questions },
			});
			const shown =
				quiz.status === "published" && (await lessonShown(context, api, courseId, lessonId));
			return go(context, quizHref, live(making ? "Question added" : "Question saved", shown));
		});
		if (result instanceof Response) return result;

		const read = await readLesson(context, api, courseId, lessonId);
		if (read instanceof Response) return read;
		const quiz = (await api.all<ApiActivity>(base)).find((item) => item.id === activityId);
		if (!quiz || quiz.type !== "quiz") return context.rewrite("/404");
		const question = questionsOf(quiz.config).find((item) => item.id === questionId);
		if (!making && !question) return context.rewrite("/404");

		return {
			course: courseHead(read.course),
			lesson: read.head,
			quiz: { title: quiz.title, href: quizHref },
			questionId: question?.id ?? null,
			kind: question?.type ?? null,
			kindLabel: question ? (KIND_LABELS[question.type] ?? question.type) : null,
			values: valuesAfter(
				question ? questionValues(question) : { kind: "multiple_choice" },
				result.typed,
			),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
