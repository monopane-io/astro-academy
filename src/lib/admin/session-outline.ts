/**
 * A taught session in the admin area: its settings from the form, its outline
 * and sources as its pages show them, and the try, which Monopane asks for
 * before it can be published. The pages are in ./content.ts.
 */
import type { TaughtSession, TaughtSessionTurn } from "../monopane";
import {
	isSessionForm,
	knownFrom,
	saidFrom,
	sectionsOf,
	type sessionTalk,
} from "../taught-session";
import { type AdminApi, AdminRequestFailed } from "./api";
import { text } from "./pages";
import { type ApiUpload, chosenFile, declaredType, uploadFile } from "./upload";

type Config = Record<string, unknown>;
type Section = ReturnType<typeof sectionsOf>[number];

export const SESSION_LEVELS = [
	{ value: "beginner", label: "Beginner", hint: "New to the subject." },
	{ value: "intermediate", label: "Intermediate", hint: "Knows the basics." },
	{ value: "advanced", label: "Advanced", hint: "Works with it already." },
];

const isFile = (id: string) => id.startsWith("upl_");

/** What a saved session is taught from: courses, and PDFs kept with its lesson. */
export const sourcesIn = (config: Config) =>
	(Array.isArray(config.sources) ? config.sources : []) as { id: string; forEveryone?: boolean }[];

/** The PDF a session's form sent, kept with the lesson and ticked among its sources. */
export async function takePdf(api: AdminApi, form: FormData, lessonId: string): Promise<void> {
	const file = chosenFile(form, "pdf");
	if (file) {
		if (declaredType(file) !== "application/pdf") {
			throw new AdminRequestFailed(400, "Choose a PDF. Save other documents as a PDF first.");
		}
		form.append("sources", (await uploadFile(api, file, { purpose: "lesson", lessonId })).id);
	}
	// Ticked boxes share a name: kept as one value each, for the page drawn again after a refusal.
	form.set("chosen", form.getAll("sources").join(" "));
	form.set("everyone", form.getAll("forEveryone").join(" "));
}

/** A session's settings from its form, with the outline it has. */
export function sessionSettings(form: FormData, config: Config): Config {
	const everyone = new Set(form.getAll("forEveryone"));
	return {
		subject: text(form, "subject"),
		level: text(form, "level") || "beginner",
		minutes: Number(text(form, "minutes")),
		sources: form.getAll("sources").map((id) => ({ id, forEveryone: everyone.has(id) })),
		outline: config.outline ?? [],
	};
}

/** What a section may be taught from, by ID: the lessons of the session's courses, and its PDFs. */
export async function partsOf(api: AdminApi, config: Config) {
	const parts = await Promise.all(
		sourcesIn(config).map(async ({ id }): Promise<{ id: string; title: string; of: string }[]> => {
			try {
				if (isFile(id)) {
					const { name } = await api.get<ApiUpload>(`/uploads/${id}`);
					return [{ id, title: name, of: "PDF" }];
				}
				const [course, lessons] = await Promise.all([
					api.get<{ title: string }>(`/courses/${id}`),
					api.all<{ id: string; title: string }>(`/courses/${id}/lessons`),
				]);
				return lessons.map((lesson) => ({ id: lesson.id, title: lesson.title, of: course.title }));
			} catch (failure) {
				// Deleted since: the session goes on without it.
				if (failure instanceof AdminRequestFailed && failure.status === 404) return [];
				throw failure;
			}
		}),
	);
	return parts.flat();
}

/** The outline without what is no longer among the session's sources, which Monopane would refuse. */
export async function withOwnSources(api: AdminApi, config: Config): Promise<Config> {
	const sections = sectionsOf(config);
	if (sections.length === 0) return config;
	const parts = new Set((await partsOf(api, config)).map(({ id }) => id));
	const outline = sections.map((section) => ({
		...section,
		sources: section.sources.filter((id) => parts.has(id)),
	}));
	return { ...config, outline };
}

/** A section from its form. */
export function sectionFromForm(form: FormData, id: string): Section {
	return {
		id,
		title: text(form, "title"),
		goals: text(form, "goals")
			.split("\n")
			.map((line) => line.trim())
			.filter(Boolean),
		sources: form.getAll("sources").map(String),
	};
}

export interface SessionTry {
	latest: Parameters<typeof sessionTalk>[1];
	/** What the page carries to the next step: nothing of a try is kept. */
	carried: Record<string, string>;
	problem: { code: string; typed: string } | null;
}

/** One step of the try, with the version last saved; null for another form. */
export async function trySession(
	api: AdminApi,
	activityId: string,
	form: FormData,
): Promise<SessionTry | null> {
	if (!isSessionForm(form)) return null;
	const starting = text(form, "do") === "session-start";
	const known = knownFrom(form);
	const turns: TaughtSessionTurn[] = starting ? [] : JSON.parse(text(form, "turns") || "[]");
	const covered: string[] = starting ? [] : JSON.parse(text(form, "covered") || "[]");
	const message = saidFrom(form) || undefined;
	const shown = (now: Pick<TaughtSession, "turns" | "covered" | "section">) => ({
		latest: {
			id: "try",
			status: now.section === null ? ("finished" as const) : ("open" as const),
			...now,
		},
		carried: {
			known,
			turns: JSON.stringify(now.turns),
			covered: JSON.stringify(now.covered),
			section: now.section ?? "",
		},
	});
	const refused = (code: string): SessionTry => ({
		...(starting
			? { latest: null, carried: {} }
			: // Where it was: in the section of the last answer, or before the next one.
				shown({ turns, covered, section: text(form, "section") })),
		problem: { code, typed: text(form, "body") },
	});
	if (text(form, "do") === "session-say" && !message) return refused("NOTHING_SAID");
	try {
		const now = await api.send<Pick<TaughtSession, "turns" | "covered" | "section">>(
			"POST",
			`/activities/${activityId}/taught-session-tries`,
			{ known, turns, covered, message },
		);
		return { ...shown(now), problem: null };
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return refused(failure.code ?? "");
	}
}

/** What Monopane says its author needs to know. */
export interface SessionReview {
	tried: boolean;
	triedAt: string | null;
	changes: { title: string; change: "added" | "changed" | "removed" }[];
	sections: { id: string; open: boolean; reached: number; covered: number }[];
}

/** Why the outline may be out of date, in a sentence; null when nothing changed since the last try. */
export function changesText({ changes }: SessionReview): string | null {
	if (changes.length === 0) return null;
	const words = { added: "is new", changed: "has changed", removed: "is gone" };
	const shown = changes.slice(0, 5).map(({ title, change }) => `“${title}” ${words[change]}`);
	if (changes.length > 5) shown.push(`and ${changes.length - 5} more`);
	return `What it teaches from is different since you last tried it: ${shown.join(", ")}. Check the outline, then try it again.`;
}

/** A section's line in the outline: what it is taught from, and how often people reached and covered it. */
export function sectionFacts(
	section: Section,
	parts: { id: string; title: string }[],
	review: SessionReview | null,
): string {
	const names = section.sources.map((id) => parts.find((part) => part.id === id)?.title);
	const from = names.filter(Boolean).join(", ");
	const use = review?.sections.find(({ id }) => id === section.id);
	return [
		from ? `From ${from}` : "Nothing to teach from yet",
		use && !use.open && from ? "passed over until it and its course are published" : "",
		use?.reached ? `reached ${use.reached} times, covered ${use.covered}` : "",
	]
		.filter(Boolean)
		.join(", ");
}
