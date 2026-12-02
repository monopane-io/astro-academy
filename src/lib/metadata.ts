/**
 * What a course, lesson or video says about itself beyond its title: a
 * course's level, language, audience and objectives; a lesson's objectives
 * and length; a video's transcript, captions and chapters. Every one is
 * optional, and an older Monopane or SDK has none of them, so each is read
 * here with a check of its type rather than trusted.
 */

const LEVELS: Record<string, string> = {
	beginner: "Beginner",
	intermediate: "Intermediate",
	advanced: "Advanced",
};

type Fields = Record<string, unknown>;

const text = (value: unknown) =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : null;

function list(value: unknown): string[] {
	return Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : [];
}

/** "Beginner", or null. */
export function levelLabel(item: object): string | null {
	const level = (item as Fields).level;
	return typeof level === "string" ? (LEVELS[level] ?? null) : null;
}

/** The language a BCP 47 tag names, in English ("Brazilian Portuguese"), or the tag itself. */
export function languageName(tag: string): string {
	try {
		return new Intl.DisplayNames(["en"], { type: "language" }).of(tag) ?? tag;
	} catch {
		return tag;
	}
}

/** The language a course is written in, by name, or null. */
export function courseLanguage(course: object): string | null {
	const tag = text((course as Fields).language);
	return tag ? languageName(tag) : null;
}

/** Who a course is for, or null. */
export function courseAudience(course: object): string | null {
	return text((course as Fields).audience);
}

/** What a course or lesson teaches: its objectives, in order. */
export function objectivesOf(item: object): string[] {
	return list((item as Fields).objectives);
}

/** How long a lesson takes, in minutes, or null. */
export function lessonMinutes(lesson: object): number | null {
	const minutes = (lesson as Fields).estimatedMinutes;
	return typeof minutes === "number" && minutes > 0 ? minutes : null;
}

export interface Caption {
	/** A BCP 47 tag, for `srclang`. */
	language: string;
	/** The language by name, for the player's menu. */
	label: string;
	src: string;
}

export interface Chapter {
	seconds: number;
	/** "1:35", "1:02:05". */
	time: string;
	title: string;
}

/** A video's caption files: https addresses only, one per language. */
export function captionsOf(config: Fields): Caption[] {
	if (!Array.isArray(config.captions)) return [];
	const seen = new Set<string>();
	return config.captions.flatMap((entry) => {
		const language = text((entry as Fields)?.language);
		const src = text((entry as Fields)?.url);
		if (!language || !src?.startsWith("https://") || seen.has(language.toLowerCase())) return [];
		seen.add(language.toLowerCase());
		return [{ language, label: languageName(language), src }];
	});
}

/** "1:35" for 95 seconds, "1:02:05" past the hour. */
export function clockTime(seconds: number): string {
	const s = Math.floor(seconds % 60);
	const m = Math.floor(seconds / 60) % 60;
	const h = Math.floor(seconds / 3600);
	const pad = (n: number) => String(n).padStart(2, "0");
	return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** A video's chapters, earliest first. */
export function chaptersOf(config: Fields): Chapter[] {
	if (!Array.isArray(config.chapters)) return [];
	return config.chapters
		.flatMap((entry) => {
			const seconds = (entry as Fields)?.startSeconds;
			const title = text((entry as Fields)?.title);
			if (typeof seconds !== "number" || seconds < 0 || !title) return [];
			return [{ seconds, time: clockTime(seconds), title }];
		})
		.sort((a, b) => a.seconds - b.seconds);
}

/** A video's transcript, or null. */
export function transcriptOf(config: Fields): string | null {
	return text(config.transcript);
}
