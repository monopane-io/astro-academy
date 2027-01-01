/**
 * A course's Translations tab: the languages a course is translated into,
 * each language's parts with what is left to translate, and a part's words
 * in a language beside its own. The course keeps one set of lessons,
 * activities and records; a translation is only its words (and the
 * addresses that differ by language). A part left untranslated, or a field
 * left empty, is read in the course's own words.
 *
 * Nothing here translates by itself: people type the translation, or the
 * academy's own agent writes it through Monopane.
 */
import type { PageContext, PageResult } from "../pages";
import { sectionsOf } from "../taught-session";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { type AdminApi, AdminRequestFailed } from "./api";
import { type ApiCourse, type CourseHead, TYPE_LABELS, byPosition, courseHead } from "./content";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

type Row = Record<string, unknown>;

interface ApiPart {
	id: string;
	title: string;
	status: string;
	position: number;
	updatedAt: string;
}
interface ApiModule extends ApiPart {}
interface ApiLesson extends ApiPart {
	moduleId: string | null;
}
interface ApiActivity extends ApiPart {
	lessonId: string;
	type: string;
	config: Row;
}
interface ApiTranslation {
	itemId: string;
	fields: Row;
	published: boolean | null;
	updatedAt: string;
}
interface ApiCourseLanguage {
	language: string;
	published: boolean;
}

// --- Languages ---------------------------------------------------------------

/** A language's name in English: "French", "Portuguese (Brazil)". */
export function languageName(tag: string): string {
	try {
		return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
	} catch {
		return tag;
	}
}

/** A tag in its usual case (`pt-BR`), or null when it is not a language. */
export function languageTag(typed: string): string | null {
	try {
		return Intl.getCanonicalLocales(typed)[0] ?? null;
	} catch {
		return null;
	}
}

/** Languages to offer, beyond the academy's own: the most widely used in workplaces. */
const COMMON_LANGUAGES = [
	"ar",
	"cs",
	"da",
	"de",
	"el",
	"en",
	"es",
	"fi",
	"fr",
	"he",
	"hi",
	"hu",
	"id",
	"it",
	"ja",
	"ko",
	"ms",
	"nb",
	"nl",
	"pl",
	"pt",
	"pt-BR",
	"ro",
	"ru",
	"sk",
	"sv",
	"th",
	"tr",
	"uk",
	"vi",
	"zh-Hans",
	"zh-Hant",
];

export interface LanguageChoices {
	/** The academy's own languages (its settings), first. */
	academy: { value: string; label: string }[];
	others: { value: string; label: string }[];
}

/** Languages to choose from by name, without those left out (the course's own, those it has). */
function languageChoices(academy: string[], leaveOut: string[]): LanguageChoices {
	const out = new Set(leaveOut.map((tag) => tag.toLowerCase()));
	const choice = (tag: string) => ({ value: tag, label: languageName(tag) });
	const theirs = [...new Set(academy)].filter((tag) => !out.has(tag.toLowerCase()));
	const taken = new Set([...out, ...theirs.map((tag) => tag.toLowerCase())]);
	return {
		academy: theirs.map(choice),
		others: COMMON_LANGUAGES.filter((tag) => !taken.has(tag.toLowerCase()))
			.map(choice)
			.sort((a, b) => a.label.localeCompare(b.label)),
	};
}

// --- Addresses ---------------------------------------------------------------

const tabPath = (courseId: string) => `/admin/courses/${courseId}/translations`;
const languagePath = (courseId: string, language: string) =>
	`${tabPath(courseId)}/${encodeURIComponent(language)}`;
const previewPath = (courseId: string, language: string) =>
	`/admin/courses/${courseId}/preview?language=${encodeURIComponent(language)}`;

// --- A course's parts, in its outline's order ----------------------------------

type PartKind = "course" | "module" | "lesson" | "activity";

interface Part {
	kind: PartKind;
	id: string;
	title: string;
	/** "Course", "Module", "Lesson", "Reading", "Quiz". */
	kindLabel: string;
	updatedAt: string;
	/** Below the course's own address at Monopane and in this area: "", "/lessons/…". */
	path: string;
}

const shown = (item: { status: string }) => item.status !== "archived";

/** The course, then its lessons outside a module, then each module with its lessons, each lesson followed by its activities. */
async function partsOf(api: AdminApi, course: ApiCourse & { updatedAt: string }): Promise<Part[]> {
	const [modules, lessons, activities] = await Promise.all([
		api.all<ApiModule>(`/courses/${course.id}/modules`),
		api.all<ApiLesson>(`/courses/${course.id}/lessons`),
		api.all<ApiActivity>("/activities", { courseId: course.id }),
	]);
	const parts: Part[] = [
		{
			kind: "course",
			id: course.id,
			title: course.title,
			kindLabel: "Course",
			updatedAt: course.updatedAt,
			path: "",
		},
	];
	const lessonAndActivities = (lesson: ApiLesson) => {
		const path = `/lessons/${lesson.id}`;
		parts.push({ kind: "lesson", ...partOf(lesson), kindLabel: "Lesson", path });
		for (const activity of activities
			.filter((item) => item.lessonId === lesson.id && shown(item))
			.sort(byPosition)) {
			parts.push({
				kind: "activity",
				...partOf(activity),
				kindLabel: TYPE_LABELS[activity.type as keyof typeof TYPE_LABELS] ?? "Activity",
				path: `${path}/activities/${activity.id}`,
			});
		}
	};
	const live = lessons.filter(shown).sort(byPosition);
	for (const lesson of live.filter((item) => !item.moduleId)) lessonAndActivities(lesson);
	for (const module of modules.filter(shown).sort(byPosition)) {
		parts.push({
			kind: "module",
			...partOf(module),
			kindLabel: "Module",
			path: `/modules/${module.id}`,
		});
		for (const lesson of live.filter((item) => item.moduleId === module.id)) {
			lessonAndActivities(lesson);
		}
	}
	return parts;
}

const partOf = (item: ApiPart) => ({ id: item.id, title: item.title, updatedAt: item.updatedAt });

export type PartState = "translated" | "untranslated" | "changed";

export const STATE_LABELS: Record<PartState, string> = {
	translated: "Translated",
	untranslated: "Not translated",
	changed: "Changed since translated",
};

/**
 * Whether a part is translated: not when it has no words in the language;
 * changed when the part was saved after its translation was (any change to
 * it, its order or status too).
 */
export function partState(updatedAt: string, translation: ApiTranslation | undefined): PartState {
	if (!translation || Object.keys(translation.fields).length === 0) return "untranslated";
	return Date.parse(updatedAt) > Date.parse(translation.updatedAt) ? "changed" : "translated";
}

async function readCourse(context: PageContext, api: AdminApi, courseId: string) {
	return found(context, api.get<ApiCourse & { updatedAt: string }>(`/courses/${courseId}`));
}

/** One part's translation at its address; undefined when it has none. */
function translationOf(api: AdminApi, address: string): Promise<ApiTranslation | undefined> {
	return api.get<ApiTranslation>(address).catch((failure) => {
		if (failure instanceof AdminRequestFailed && failure.status === 404) return undefined;
		throw failure;
	});
}

/** Every translation of the course into a language, by the part it translates. */
async function translationsIn(api: AdminApi, courseId: string, language: string) {
	const read = await api.get<{ data: ApiTranslation[] }>(
		`/courses/${courseId}/languages/${encodeURIComponent(language)}`,
	);
	return new Map(read.data.map((translation) => [translation.itemId, translation]));
}

// --- The tab: a course's languages ---------------------------------------------

export interface CourseLanguageRow {
	language: string;
	name: string;
	published: boolean;
	/** "31 of 40 parts translated". */
	progress: string;
	href: string;
	previewHref: string;
}

export interface TranslationsData extends AdminPage {
	course: CourseHead;
	/** The course's own language, by name; null while it states none. */
	ownLanguage: string | null;
	languages: CourseLanguageRow[];
	/** To add a language, or to say which the course is written in. */
	choices: LanguageChoices;
}

async function translationsAction(
	context: PageContext,
	api: AdminApi,
	course: ApiCourse,
	form: FormData,
): Promise<Response> {
	const base = `/courses/${course.id}`;
	const here = tabPath(course.id);
	const language = languageTag(text(form, "language"));
	if (!language) throw new AdminRequestFailed(400, "Choose a language.");
	const name = languageName(language);
	const own = `${base}/translations/${encodeURIComponent(language)}`;
	switch (text(form, "do")) {
		case "set-language": {
			await api.send("PATCH", base, { language });
			return go(context, here, `The course is written in ${name}`);
		}
		case "add-language": {
			const { data } = await api.get<{ data: ApiCourseLanguage[] }>(`${base}/translations`);
			// Added already (twice in two tabs, say): its words stay as they are.
			if (!data.some((item) => item.language === language)) await api.send("PUT", own, {});
			return go(context, languagePath(course.id, language), `${name} added, as a draft`);
		}
		case "publish-language":
		case "unpublish-language": {
			// Writing the course's own translation replaces its words: send them back with it.
			const published = text(form, "do") === "publish-language";
			const current = await translationOf(api, own);
			await api.send("PUT", own, { ...current?.fields, published });
			return go(context, here, published ? `${name} published` : `${name} unpublished`);
		}
		case "translate-language": {
			// A job translates each part with no translation yet; the language stays a draft (#951).
			try {
				await api.send("POST", `${base}/languages/${encodeURIComponent(language)}/translate`);
			} catch (failure) {
				if (failure instanceof AdminRequestFailed && failure.code === "AI_BUDGET_REACHED") {
					throw new AdminRequestFailed(
						409,
						`Translating uses AI, which is off for this site or has used this month's budget. ${WHO_SETS_AI_BUDGET}`,
					);
				}
				throw failure;
			}
			return go(
				context,
				here,
				`Translating into ${name} with AI. In a few minutes its parts show here as translated: read each before you publish it`,
			);
		}
		case "delete-language": {
			await api.send("DELETE", `${base}/languages/${encodeURIComponent(language)}`);
			return go(context, here, `${name} deleted`);
		}
		default:
			throw new AdminRequestFailed(400, "That form is not one this page knows.");
	}
}

export function translationsPage(context: PageContext): Promise<PageResult<TranslationsData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const course = await readCourse(context, api, courseId);
		if (course instanceof Response) return course;
		const result = await handle(context, (form) => translationsAction(context, api, course, form));
		if (result instanceof Response) return result;

		const [{ data: languages }, parts] = await Promise.all([
			api.get<{ data: ApiCourseLanguage[] }>(`/courses/${course.id}/translations`),
			partsOf(api, course),
		]);
		const rows = await Promise.all(
			languages.map(async ({ language, published }) => {
				const translations = await translationsIn(api, course.id, language);
				const done = parts.filter(
					(part) => partState(part.updatedAt, translations.get(part.id)) !== "untranslated",
				).length;
				return {
					language,
					name: languageName(language),
					published,
					progress: `${done} of ${parts.length} parts translated`,
					href: languagePath(course.id, language),
					previewHref: previewPath(course.id, language),
				};
			}),
		);
		return {
			course: courseHead(course),
			ownLanguage: course.language ? languageName(course.language) : null,
			languages: rows,
			choices: languageChoices(context.locals.settings.languages, [
				...(course.language ? [course.language] : []),
				...languages.map((item) => item.language),
			]),
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A language: the course's parts and what is left ----------------------------

export interface LanguagePartRow {
	title: string;
	kindLabel: string;
	state: PartState;
	stateLabel: string;
	href: string;
}

export interface LanguageData extends AdminPage {
	course: CourseHead;
	language: string;
	name: string;
	ownLanguage: string;
	published: boolean;
	parts: LanguagePartRow[];
	previewHref: string;
	tabHref: string;
}

/** The language's tag from the address, or null when it is not one. */
function languageParam(context: PageContext): string | null {
	return languageTag(context.params.language ?? "");
}

export function languagePage(context: PageContext): Promise<PageResult<LanguageData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const language = languageParam(context);
		if (!language) return context.rewrite("/404");
		const course = await readCourse(context, api, courseId);
		if (course instanceof Response) return course;
		const [translations, parts] = await Promise.all([
			translationsIn(api, course.id, language),
			partsOf(api, course),
		]);
		// A language the course has no translation into is not one of its languages.
		if (translations.size === 0 || !course.language) return context.rewrite("/404");
		return {
			course: courseHead(course),
			language,
			name: languageName(language),
			ownLanguage: languageName(course.language),
			published: translations.get(course.id)?.published === true,
			parts: parts.map((part) => {
				const state = partState(part.updatedAt, translations.get(part.id));
				return {
					title: part.title,
					kindLabel: part.kindLabel,
					state,
					stateLabel: STATE_LABELS[state],
					href: `${languagePath(course.id, language)}/${part.path ? part.path.slice(1) : "course"}`,
				};
			}),
			previewHref: previewPath(course.id, language),
			tabHref: tabPath(course.id),
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A part's words in a language, beside its own --------------------------------

/** One field: its words in the course's own language and in the translation. */
export interface PairField {
	name: string;
	label: string;
	original: string;
	value: string;
	/** A text box, the visual editor, an address, or one item per line. */
	as: "input" | "textarea" | "rich" | "url" | "lines";
}

/** A quiz's question: its own words, the right answers marked, and the fields to translate them. */
export interface QuestionPair {
	id: string;
	number: number;
	fields: PairField[];
	/** Each option in order, the right ones marked; they cannot be changed here. */
	options: { field: PairField; right: boolean }[];
	/** Why Monopane refused this question's translation, in plain words. */
	error: string | null;
}

export interface PartData extends AdminPage {
	course: CourseHead;
	languageHref: string;
	name: string;
	ownLanguage: string;
	title: string;
	kindLabel: string;
	state: PartState;
	stateLabel: string;
	fields: PairField[];
	questions: QuestionPair[];
	/** The same form with each empty field filled with the original's words. */
	fromOriginalHref: string;
}

type FieldSpec = Omit<PairField, "original" | "value"> & { config?: boolean };

const TITLE: FieldSpec = { name: "title", label: "Title", as: "input" };
const DESCRIPTION: FieldSpec = { name: "description", label: "Description", as: "textarea" };
const OBJECTIVES: FieldSpec = {
	name: "objectives",
	label: "What people will learn",
	as: "lines",
};
const ABOUT: FieldSpec = {
	name: "description",
	label: "A line about it",
	as: "input",
	config: true,
};

/** What of each part a translation carries, as the editor names it. */
function fieldsOf(kind: PartKind, type: string | null, own: Row): FieldSpec[] {
	if (kind === "course") {
		return [
			TITLE,
			DESCRIPTION,
			OBJECTIVES,
			{ name: "audience", label: "Who it is for", as: "textarea" },
		];
	}
	if (kind === "module") return [TITLE, DESCRIPTION];
	if (kind === "lesson") return [TITLE, DESCRIPTION, OBJECTIVES];
	const config = (name: string, label: string, as: PairField["as"]): FieldSpec => ({
		name,
		label,
		as,
		config: true,
	});
	const byType: Record<string, FieldSpec[]> = {
		reading: [config("content", "Text", "rich")],
		video: [
			config("url", "Address of the video", "url"),
			ABOUT,
			config("transcript", "Transcript", "rich"),
		],
		external_link: [
			config("url", "Address of the link", "url"),
			ABOUT,
			config("buttonLabel", "Button text", "input"),
		],
		embed: [config("url", "Address of the page", "url"), ABOUT],
		acknowledgement: [
			config("description", "Text above the statement", "textarea"),
			config("statement", "Statement", "textarea"),
			config("confirmLabel", "Button text", "input"),
		],
		lab: [config("description", "What to do", "textarea")],
		observation: [config("instructions", "What to do", "rich")],
		role_play: [
			config("situation", "Situation", "rich"),
			config("userRole", "Who the person is", "textarea"),
			config("goal", "Their goal", "textarea"),
			config("characterName", "The character's name", "input"),
			config("opening", "What the character says first", "textarea"),
			config("criteria", "What good looks like", "lines"),
		],
		practice: [config("description", "What to do", "textarea")],
		taught_session: [
			config("subject", "What the tutor teaches", "textarea"),
			...sectionsOf(own).flatMap(({ id }, index) => [
				config(`outline.${id}.title`, `Section ${index + 1}`, "input"),
				config(`outline.${id}.goals`, `Goals of section ${index + 1}`, "lines"),
			]),
		],
	};
	return [TITLE, ...(byType[type ?? ""] ?? [])];
}

const words = (value: unknown): string =>
	Array.isArray(value)
		? value.filter((item) => typeof item === "string").join("\n")
		: typeof value === "string"
			? value
			: "";

const isRow = (value: unknown): value is Row =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** `row` without `keys`. */
const without = (row: Row, keys: string[]): Row =>
	Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));

/** A field's words as typed: lines become a list; empty is left out (the original stands). */
function typedValue(form: FormData, field: { name: string; as: PairField["as"] }) {
	const value = text(form, field.name);
	if (!value) return undefined;
	return field.as === "lines"
		? value
				.split("\n")
				.map((line) => line.trim())
				.filter(Boolean)
		: value;
}

/** The places of a question's right answers among its options, as Monopane compares them. */
function rightPlaces(question: Row): number[] {
	const plain = (value: unknown) => (typeof value === "string" ? value.trim().toLowerCase() : "");
	const options = Array.isArray(question.options) ? question.options.map(plain) : [];
	const right =
		question.type === "multiple_choice"
			? [question.correctAnswer]
			: question.type === "multi_select" && Array.isArray(question.correctAnswers)
				? question.correctAnswers
				: [];
	return right.map((answer) => options.indexOf(plain(answer))).filter((place) => place >= 0);
}

/** A typed question's accepted answers, under the name its kind keeps them. */
const ANSWERS: Record<string, string> = {
	fill_in_blank: "acceptedAnswers",
	short_answer: "acceptedPatterns",
};

const questionsOf = (config: Row): Row[] =>
	Array.isArray(config.questions) ? config.questions.filter(isRow) : [];

/** What a question's form carries: the rest of its saved translation (a picture's words, a unit) is kept. */
function questionKeys(question: Row): string[] {
	return [
		"text",
		"options",
		"correctAnswer",
		"correctAnswers",
		ANSWERS[String(question.type)] ?? "",
		// Shown only while the question has one; without, a translated one is dropped.
		"explanation",
	];
}

/** What the form sends for a quiz: each question's words, the right answers at the quiz's own places. */
function questionWords(form: FormData, questions: Row[], saved: Map<unknown, Row>): Row[] {
	return questions.flatMap((question) => {
		const id = String(question.id);
		const out: Row = { ...without(saved.get(id) ?? {}, questionKeys(question)), id };
		for (const name of ["text", "explanation"]) {
			const value = text(form, `q.${id}.${name}`);
			if (value) out[name] = value;
		}
		const options = Array.isArray(question.options) ? (question.options as unknown[]) : [];
		const typed = options.map((_, place) => text(form, `q.${id}.option.${place}`));
		if (typed.some(Boolean)) {
			// An option left empty keeps its own words; the right ones stay where they are.
			const translated = options.map((own, place) => typed[place] || words(own));
			out.options = translated;
			const places = rightPlaces(question);
			if (question.type === "multiple_choice") out.correctAnswer = translated[places[0] ?? -1];
			if (question.type === "multi_select") {
				out.correctAnswers = places.map((place) => translated[place]);
			}
		}
		const answers = ANSWERS[String(question.type)];
		const typedAnswers = typedValue(form, { name: `q.${id}.answers`, as: "lines" });
		if (answers && typedAnswers) out[answers] = typedAnswers;
		return Object.keys(out).length > 1 ? [out] : [];
	});
}

/** A taught session's settings with each section's words as fields of their own: `outline.<id>.title`. */
const withOutlineWords = (config: Row): Row => ({
	...config,
	...Object.fromEntries(
		sectionsOf(config).flatMap(({ id, title, goals }) => [
			[`outline.${id}.title`, title],
			[`outline.${id}.goals`, goals],
		]),
	),
});

/** Those fields back as the outline, one entry for each section with words of its own. */
function gatherOutline(config: Row, own: Row) {
	const outline = sectionsOf(own).flatMap(({ id }) => {
		const title = config[`outline.${id}.title`];
		const goals = config[`outline.${id}.goals`];
		return title || goals ? [{ id, ...(title ? { title } : {}), ...(goals ? { goals } : {}) }] : [];
	});
	for (const key of Object.keys(config)) if (key.startsWith("outline")) delete config[key];
	if (outline.length > 0) config.outline = outline;
}

/** The address below the course that `part` (in this area's address) names, and its kind. */
function partFrom(part: string): { kind: PartKind; path: string } | null {
	if (part === "course") return { kind: "course", path: "" };
	const match = /^(?:modules\/([^/]+)|lessons\/([^/]+)(\/activities\/([^/]+))?)$/.exec(part);
	if (!match) return null;
	const kind: PartKind = match[1] ? "module" : match[4] ? "activity" : "lesson";
	return { kind, path: `/${part}` };
}

export function partPage(context: PageContext): Promise<PageResult<PartData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const language = languageParam(context);
		const target = partFrom(context.params.part ?? "");
		if (!language || !target) return context.rewrite("/404");
		const course = await readCourse(context, api, courseId);
		if (course instanceof Response) return course;
		const address = `/courses/${course.id}${target.path}`;
		const [item, { data: languages }] = await Promise.all([
			found(context, api.get<ApiPart & Row>(address)),
			api.get<{ data: ApiCourseLanguage[] }>(`/courses/${course.id}/translations`),
		]);
		if (item instanceof Response) return item;
		// Only a language the course has (added on its Translations tab), never its own.
		if (!course.language || !languages.some((one) => one.language === language)) {
			return context.rewrite("/404");
		}
		const where = `${address}/translations/${encodeURIComponent(language)}`;
		const translation = await translationOf(api, where);
		const saved = translation?.fields ?? {};
		const savedConfig = withOutlineWords(isRow(saved.config) ? saved.config : {});
		const savedQuestions = new Map(questionsOf(savedConfig).map((q) => [q.id, q]));

		const type = target.kind === "activity" ? String(item.type) : null;
		const ownConfig = withOutlineWords(isRow(item.config) ? item.config : {});
		const specs = fieldsOf(target.kind, type, ownConfig);
		const questions = type === "quiz" ? questionsOf(ownConfig) : [];
		const here = `${languagePath(course.id, language)}/${context.params.part}`;

		// The question Monopane refused, and why, to show beside it.
		const refused = { id: "", why: "" };
		const result = await handle(context, async (form) => {
			if (text(form, "do") !== "save-translation") {
				throw new AdminRequestFailed(400, "That form is not one this page knows.");
			}
			// A write replaces every word of the translation: what this form does not
			// show (a course's achievement, a lab's steps) is sent back as it was.
			const shown = (inConfig: boolean) =>
				specs.filter((spec) => Boolean(spec.config) === inConfig).map((spec) => spec.name);
			const body: Row = without(saved, ["config", ...shown(false)]);
			const config: Row = without(savedConfig, ["questions", ...shown(true)]);
			for (const spec of specs) {
				const value = typedValue(form, spec);
				if (value !== undefined) (spec.config ? config : body)[spec.name] = value;
			}
			const translated = questionWords(form, questions, savedQuestions);
			if (translated.length > 0) config.questions = translated;
			if (type === "taught_session") gatherOutline(config, ownConfig);
			if (Object.keys(config).length > 0) body.config = config;
			try {
				// The course's own translation keeps whether the language is published.
				await api.send("PUT", where, body);
			} catch (failure) {
				const id =
					failure instanceof AdminRequestFailed
						? (failure.details as { questionId?: unknown } | null)?.questionId
						: undefined;
				if (!(failure instanceof AdminRequestFailed) || typeof id !== "string") throw failure;
				// Monopane names the question by its ID ("Question q_1a2b: why"): say why, by its number.
				const why =
					/^Question \S+: (.+)$/.exec(failure.message)?.[1] ??
					"its choices are the quiz's own: as many, the right ones in their places, no two alike.";
				refused.id = id;
				refused.why = why.charAt(0).toUpperCase() + why.slice(1);
				const number = questions.findIndex((question) => question.id === id) + 1;
				throw new AdminRequestFailed(
					failure.status,
					`Question ${number} was not saved. ${refused.why}`,
				);
			}
			return go(
				context,
				languagePath(course.id, language),
				`${item.title} saved in ${languageName(language)}`,
			);
		});
		if (result instanceof Response) return result;

		const typed = result.typed;
		const fromOriginal = context.url.searchParams.has("original");
		const pair = (
			name: string,
			label: string,
			as: PairField["as"],
			own: unknown,
			saved: unknown,
		) => {
			const original = words(own);
			const value = typed ? (typed[name] ?? "") : words(saved);
			return { name, label, as, original, value: value || (fromOriginal ? original : "") };
		};
		const state = partState(item.updatedAt, translation);
		return {
			course: courseHead(course),
			languageHref: languagePath(course.id, language),
			name: languageName(language),
			ownLanguage: languageName(course.language),
			title: item.title,
			kindLabel:
				target.kind === "activity"
					? (TYPE_LABELS[type as keyof typeof TYPE_LABELS] ?? "Activity")
					: target.kind.charAt(0).toUpperCase() + target.kind.slice(1),
			state,
			stateLabel: STATE_LABELS[state],
			fields: specs.map((spec) =>
				pair(
					spec.name,
					spec.label,
					spec.as,
					spec.config ? ownConfig[spec.name] : item[spec.name],
					spec.config ? savedConfig[spec.name] : saved[spec.name],
				),
			),
			questions: questions.map((question, index) => {
				const id = String(question.id);
				const saved = savedQuestions.get(id) ?? {};
				const right = new Set(rightPlaces(question));
				const answers = ANSWERS[String(question.type)];
				const savedOptions = Array.isArray(saved.options) ? saved.options : [];
				return {
					id,
					number: index + 1,
					fields: [
						pair(`q.${id}.text`, "Question", "textarea", question.text, saved.text),
						...(answers
							? [
									pair(
										`q.${id}.answers`,
										"Answers accepted",
										"lines",
										question[answers],
										saved[answers],
									),
								]
							: []),
						...(question.explanation
							? [
									pair(
										`q.${id}.explanation`,
										"Explanation",
										"rich",
										question.explanation,
										saved.explanation,
									),
								]
							: []),
					],
					options: (Array.isArray(question.options) ? question.options : []).map(
						(option: unknown, place: number) => ({
							field: pair(
								`q.${id}.option.${place}`,
								`Choice ${place + 1}${right.has(place) ? " (right)" : ""}`,
								"input",
								option,
								savedOptions[place],
							),
							right: right.has(place),
						}),
					),
					error: refused.id === id ? refused.why : null,
				};
			}),
			fromOriginalHref: `${here}?original`,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
