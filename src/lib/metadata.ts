/**
 * What a course, lesson or video says about itself beyond its title: a
 * course's level, language, audience and objectives; a lesson's objectives
 * and length; a video's transcript, captions and chapters. Every one is
 * optional, and an older Monopane or SDK has none of them, so each is read
 * here with a check of its type rather than trusted.
 */

import { andList } from "./format";
import type { Translate } from "./i18n";
import { httpsOrLocal } from "./video";

const LEVELS = {
	beginner: "level.beginner",
	intermediate: "level.intermediate",
	advanced: "level.advanced",
} as const;

type Fields = Record<string, unknown>;

const text = (value: unknown) =>
	typeof value === "string" && value.trim() !== "" ? value.trim() : null;

function list(value: unknown): string[] {
	return Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : [];
}

/** "Beginner", in the page's language, or null. */
export function levelLabel(item: object, t: Translate): string | null {
	const level = (item as Fields).level;
	return typeof level === "string" && Object.hasOwn(LEVELS, level)
		? t(LEVELS[level as keyof typeof LEVELS])
		: null;
}

/** The language a BCP 47 tag names, in the page's language `lang` ("Brazilian Portuguese", "portugais (Brésil)"), or the tag itself. */
export function languageName(tag: string, lang: string): string {
	try {
		return new Intl.DisplayNames([lang], { type: "language" }).of(tag) ?? tag;
	} catch {
		return tag;
	}
}

/**
 * The BCP 47 tag of the language of a course's words as read, or null: its
 * text's `lang`. That is its `contentLanguage` (a translation, or its own
 * words), else the language it is written in.
 */
export function courseLang(course: object): string | null {
	return text((course as Fields).contentLanguage) ?? text((course as Fields).language);
}

/**
 * The language of a module's, lesson's or activity's words as read: its
 * `contentLanguage`, else `fallback` (its course's). A course partly
 * translated has some items in its own words.
 */
export function itemLang(item: object, fallback: string | null): string | null {
	return text((item as Fields).contentLanguage) ?? fallback;
}

/** The languages a course can be read in: its own first, then each published translation. */
export function courseLanguages(course: object): string[] {
	const languages = list((course as Fields).languages);
	if (languages.length > 0) return languages;
	const own = text((course as Fields).language);
	return own ? [own] : [];
}

/** The languages a course can be read in, by name in the page's language `lang` ("English and French"), or null. */
export function courseLanguage(course: object, lang: string): string | null {
	const tags = courseLanguages(course);
	return tags.length > 0
		? andList(
				tags.map((tag) => languageName(tag, lang)),
				lang,
			)
		: null;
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
	/** The one the player turns on by itself. */
	default?: true;
}

export interface Chapter {
	seconds: number;
	/** "1:35", "1:02:05". */
	time: string;
	title: string;
}

/**
 * A video's caption files: https addresses only, one per language, each named
 * in the page's language `lang`. The one to turn on is that language's, else
 * one that differs only in region (en, en-GB), else the first.
 */
export function captionsOf(config: Fields, lang: string): Caption[] {
	if (!Array.isArray(config.captions)) return [];
	const seen = new Set<string>();
	const captions = config.captions.flatMap((entry): Caption[] => {
		const language = text((entry as Fields)?.language);
		const src = text((entry as Fields)?.url);
		if (!language || !src || !httpsOrLocal(src) || seen.has(language.toLowerCase())) return [];
		seen.add(language.toLowerCase());
		return [{ language, label: languageName(language, lang), src }];
	});
	const base = (tag: string) => tag.toLowerCase().split("-")[0];
	const chosen =
		captions.find((c) => c.language.toLowerCase() === lang.toLowerCase()) ??
		captions.find((c) => base(c.language) === base(lang)) ??
		captions[0];
	if (chosen) chosen.default = true;
	return captions;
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
