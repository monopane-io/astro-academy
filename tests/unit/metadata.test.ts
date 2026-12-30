import { describe, expect, it } from "vitest";
import { pageLanguage } from "../../src/lib/i18n";
import {
	captionsOf,
	chaptersOf,
	clockTime,
	courseLang,
	courseLanguage,
	itemLang,
	languageName,
	lessonMinutes,
	levelLabel,
	objectivesOf,
	transcriptOf,
} from "../../src/lib/metadata";

const { t } = pageLanguage("en");

describe("a course's and a lesson's metadata", () => {
	it("is read when set, and is nothing when missing or of the wrong kind", () => {
		expect(levelLabel({ level: "beginner" }, t)).toBe("Beginner");
		expect(levelLabel({ level: "beginner" }, pageLanguage("fr").t)).toBe("Débutant");
		expect(levelLabel({ level: "expert" }, t)).toBeNull();
		expect(levelLabel({ level: "constructor" }, t)).toBeNull();
		expect(levelLabel({}, t)).toBeNull();
		expect(courseLanguage({ language: "en" }, "en")).toBe("English");
		expect(courseLanguage({ language: null }, "en")).toBeNull();
		// A course translated: each language it can be read in, in the page's language.
		expect(courseLanguage({ language: "en", languages: ["en", "fr"] }, "fr")).toBe(
			"anglais et français",
		);
		// Its words as read: a translation's, else its own; an item falls back to its course's.
		expect(courseLang({ language: "en", contentLanguage: "fr" })).toBe("fr");
		expect(courseLang({ language: "en" })).toBe("en");
		expect(itemLang({ contentLanguage: "en" }, "fr")).toBe("en");
		expect(itemLang({}, "fr")).toBe("fr");
		expect(objectivesOf({ objectives: ["One", " ", 3, "Two"] })).toEqual(["One", "Two"]);
		expect(objectivesOf({})).toEqual([]);
		expect(lessonMinutes({ estimatedMinutes: 12 })).toBe(12);
		expect(lessonMinutes({ estimatedMinutes: "12" })).toBeNull();
	});

	it("names a language in the page's language, or keeps the tag it cannot name", () => {
		expect(languageName("pt-BR", "en")).toBe("Brazilian Portuguese");
		expect(languageName("es", "fr")).toBe("espagnol");
		expect(languageName("not a tag", "en")).toBe("not a tag");
	});
});

describe("a video's text", () => {
	it("keeps https caption files, one per language", () => {
		expect(
			captionsOf(
				{
					captions: [
						{ language: "en", url: "https://cdn.example.com/en.vtt" },
						{ language: "EN", url: "https://cdn.example.com/again.vtt" },
						{ language: "fr", url: "http://cdn.example.com/fr.vtt" },
						{ language: "de" },
					],
				},
				"en",
			),
		).toEqual([
			{ language: "en", label: "English", src: "https://cdn.example.com/en.vtt", default: true },
		]);
	});

	it("turns on the caption file in the page's language, or else the first", () => {
		const on = (lang: string, ...languages: string[]) =>
			captionsOf(
				{ captions: languages.map((language) => ({ language, url: "https://c.example/a.vtt" })) },
				lang,
			)
				.filter((caption) => caption.default)
				.map((caption) => caption.language);
		expect(on("en-GB", "fr", "en", "en-gb")).toEqual(["en-gb"]);
		expect(on("en", "fr", "en-GB")).toEqual(["en-GB"]);
		expect(on("en-GB", "fr", "en")).toEqual(["en"]);
		expect(on("de", "fr", "en")).toEqual(["fr"]);
	});

	it("puts chapters in order, with their times", () => {
		expect(
			chaptersOf({
				chapters: [
					{ startSeconds: 3725, title: "Late" },
					{ startSeconds: 0, title: "Start" },
					{ startSeconds: 95, title: "" },
				],
			}),
		).toEqual([
			{ seconds: 0, time: "0:00", title: "Start" },
			{ seconds: 3725, time: "1:02:05", title: "Late" },
		]);
		expect(clockTime(95)).toBe("1:35");
	});

	it("has a transcript only when there is text", () => {
		expect(transcriptOf({ transcript: "Hello" })).toBe("Hello");
		expect(transcriptOf({ transcript: "  " })).toBeNull();
		expect(transcriptOf({ transcript: null })).toBeNull();
	});
});
