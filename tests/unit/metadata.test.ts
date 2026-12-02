import { describe, expect, it } from "vitest";
import {
	captionsOf,
	chaptersOf,
	clockTime,
	courseLanguage,
	languageName,
	lessonMinutes,
	levelLabel,
	objectivesOf,
	transcriptOf,
} from "../../src/lib/metadata";

describe("a course's and a lesson's metadata", () => {
	it("is read when set, and is nothing when missing or of the wrong kind", () => {
		expect(levelLabel({ level: "beginner" })).toBe("Beginner");
		expect(levelLabel({ level: "expert" })).toBeNull();
		expect(levelLabel({})).toBeNull();
		expect(courseLanguage({ language: "en" })).toBe("English");
		expect(courseLanguage({ language: null })).toBeNull();
		expect(objectivesOf({ objectives: ["One", " ", 3, "Two"] })).toEqual(["One", "Two"]);
		expect(objectivesOf({})).toEqual([]);
		expect(lessonMinutes({ estimatedMinutes: 12 })).toBe(12);
		expect(lessonMinutes({ estimatedMinutes: "12" })).toBeNull();
	});

	it("names a language, or keeps the tag it cannot name", () => {
		expect(languageName("pt-BR")).toBe("Brazilian Portuguese");
		expect(languageName("not a tag")).toBe("not a tag");
	});
});

describe("a video's text", () => {
	it("keeps https caption files, one per language", () => {
		expect(
			captionsOf({
				captions: [
					{ language: "en", url: "https://cdn.example.com/en.vtt" },
					{ language: "EN", url: "https://cdn.example.com/again.vtt" },
					{ language: "fr", url: "http://cdn.example.com/fr.vtt" },
					{ language: "de" },
				],
			}),
		).toEqual([{ language: "en", label: "English", src: "https://cdn.example.com/en.vtt" }]);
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
