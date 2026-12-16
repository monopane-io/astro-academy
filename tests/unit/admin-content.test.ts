import { describe, expect, it } from "vitest";
import { AdminRequestFailed } from "../../src/lib/admin/api";
import {
	achievementFromForm,
	achievementValues,
	captionLines,
	captionsFromForm,
	chapterLines,
	chaptersFromForm,
	editedQuestion,
	moved,
	percentToFraction,
	questionFromForm,
	releaseFromForm,
	releaseValues,
	savedConfig,
	scheduleFromForm,
	scheduleValues,
	slugFrom,
	valuesAfter,
} from "../../src/lib/admin/content";

describe("a video's chapters and captions, from the editor's form", () => {
	it("reads one per line, and writes them back the same way", () => {
		const chapters = chaptersFromForm(
			form({ chapters: "0:00 Opening\n\n 1:35  Setting up \n1:02:05 Late" }),
		);
		expect(chapters).toEqual([
			{ startSeconds: 0, title: "Opening" },
			{ startSeconds: 95, title: "Setting up" },
			{ startSeconds: 3725, title: "Late" },
		]);
		expect(chapterLines(chapters)).toBe("0:00 Opening\n1:35 Setting up\n1:02:05 Late");

		const captions = captionsFromForm(
			form({ captions: "en https://cdn.example.com/en.vtt\npt-BR https://cdn.example.com/pt.vtt" }),
		);
		expect(captions).toEqual([
			{ language: "en", url: "https://cdn.example.com/en.vtt" },
			{ language: "pt-BR", url: "https://cdn.example.com/pt.vtt" },
		]);
		expect(captionLines(captions)).toBe(
			"en https://cdn.example.com/en.vtt\npt-BR https://cdn.example.com/pt.vtt",
		);
		expect(chaptersFromForm(form({ chapters: "" }))).toEqual([]);
	});

	it("refuses a line it cannot read, saying how to write it", () => {
		expect(() => chaptersFromForm(form({ chapters: "Opening" }))).toThrow(AdminRequestFailed);
		expect(() => chaptersFromForm(form({ chapters: "1:35" }))).toThrow(/where it starts/);
		expect(() => captionsFromForm(form({ captions: "en http://cdn.example.com/en.vtt" }))).toThrow(
			/https address/,
		);
	});
});

const form = (fields: Record<string, string>) => {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.set(name, value);
	return data;
};

describe("a course's address, from its title", () => {
	it("is small letters, numbers and hyphens", () => {
		expect(slugFrom("Getting started!")).toBe("getting-started");
		expect(slugFrom("  Week 1: the  basics ")).toBe("week-1-the-basics");
		expect(slugFrom("Café & crème")).toBe("cafe-creme");
		expect(slugFrom("???")).toBe("");
		expect(slugFrom("x".repeat(200)).length).toBe(80);
	});
});

describe("moving something up or down a list", () => {
	it("swaps it with its neighbour, and leaves the ends alone", () => {
		expect(moved(["a", "b", "c"], "b", "up")).toEqual(["b", "a", "c"]);
		expect(moved(["a", "b", "c"], "b", "down")).toEqual(["a", "c", "b"]);
		expect(moved(["a", "b", "c"], "a", "up")).toEqual(["a", "b", "c"]);
		expect(moved(["a", "b", "c"], "c", "down")).toEqual(["a", "b", "c"]);
		expect(moved(["a", "b", "c"], "missing", "up")).toEqual(["a", "b", "c"]);
	});
});

describe("a quiz question, from the editor's form", () => {
	it("is stored in the shape of its kind", () => {
		const fields = { text: " Which? ", options: "One\n\n Two \r\nThree", answers: "Two\nThree" };
		expect(questionFromForm(form(fields), "q1", "multiple_choice")).toEqual({
			id: "q1",
			type: "multiple_choice",
			text: "Which?",
			options: ["One", "Two", "Three"],
			correctAnswer: "Two",
		});
		expect(questionFromForm(form(fields), "q1", "multi_select")).toMatchObject({
			type: "multi_select",
			correctAnswers: ["Two", "Three"],
		});
		expect(questionFromForm(form(fields), "q1", "fill_in_blank")).toEqual({
			id: "q1",
			type: "fill_in_blank",
			text: "Which?",
			acceptedAnswers: ["Two", "Three"],
		});
		expect(questionFromForm(form(fields), "q1", "short_answer")).toMatchObject({
			acceptedPatterns: ["Two", "Three"],
		});
	});

	it("refuses a kind it does not know", () => {
		expect(() => questionFromForm(form({ text: "x" }), "q1", "essay")).toThrow(AdminRequestFailed);
	});

	it("makes true or false a question with one right answer, True and False its choices", () => {
		expect(questionFromForm(form({ text: "Wet?", answers: "True" }), "q1", "true_false")).toEqual({
			id: "q1",
			type: "multiple_choice",
			text: "Wet?",
			options: ["True", "False"],
			correctAnswer: "True",
		});
		// Its choices are the author's, in another language say.
		const french = form({ text: "Mouillé ?", options: "Vrai\nFaux", answers: "Vrai" });
		expect(questionFromForm(french, "q1", "true_false")).toMatchObject({
			options: ["Vrai", "Faux"],
			correctAnswer: "Vrai",
		});
	});

	it("reads matching pairs, an ordering's items and a number, with a picture's description", () => {
		const matching = form({
			text: "Match",
			answers: "404 = Not found\na=b = c\n500=Server error",
			options: "Teapot",
			imageAlt: "A table",
		});
		expect(questionFromForm(matching, "q1", "matching")).toEqual({
			id: "q1",
			type: "matching",
			text: "Match",
			imageAlt: "A table",
			pairs: [
				{ prompt: "404", match: "Not found" },
				{ prompt: "a=b", match: "c" },
				{ prompt: "500", match: "Server error" },
			],
			distractors: ["Teapot"],
		});
		expect(
			questionFromForm(form({ text: "Order", answers: "One\nTwo" }), "q1", "ordering"),
		).toMatchObject({
			type: "ordering",
			items: ["One", "Two"],
		});
		const numeric = form({ text: "How much?", answers: " 1,5 ", tolerance: "0,1", unit: "kg" });
		expect(questionFromForm(numeric, "q1", "numeric")).toMatchObject({
			type: "numeric",
			correctValue: 1.5,
			tolerance: 0.1,
			unit: "kg",
		});
		expect(questionFromForm(form({ text: "?", answers: "3" }), "q1", "numeric")).not.toHaveProperty(
			"tolerance",
		);
	});

	it("refuses a pair without =, and a number that is not one", () => {
		expect(() =>
			questionFromForm(form({ text: "M", answers: "404 Not found" }), "q1", "matching"),
		).toThrow(/is not a pair/);
		expect(() =>
			questionFromForm(form({ text: "N", answers: "1,500.5" }), "q1", "numeric"),
		).toThrow(/has to be a number/);
		expect(() =>
			questionFromForm(form({ text: "N", answers: "2", tolerance: "-1" }), "q1", "numeric"),
		).toThrow(/0 or more/);
	});
});

describe("a badge, from the editor's form", () => {
	it("keeps what was filled in and leaves the rest out", () => {
		expect(
			achievementFromForm(
				form({ badgeDescription: " ", badgeCriteria: " Finish it. ", badgeImageUrl: "" }),
			),
		).toEqual({ criteria: "Finish it." });
		expect(
			achievementFromForm(
				form({
					badgeDescription: "A",
					badgeCriteria: "B",
					badgeImageUrl: "https://x.example/b.png",
				}),
			),
		).toEqual({ description: "A", criteria: "B", imageUrl: "https://x.example/b.png" });
	});

	it("clears the setting when every field is empty", () => {
		expect(achievementFromForm(form({ badgeDescription: "", badgeCriteria: " " }))).toBeNull();
	});

	it("shows what is set, and nothing for what is not", () => {
		expect(achievementValues(null)).toEqual({
			badgeDescription: "",
			badgeCriteria: "",
			badgeImageUrl: "",
		});
		expect(achievementValues({ criteria: "B" })).toMatchObject({ badgeCriteria: "B" });
	});
});

describe("a page with a details form and a badge form", () => {
	const stored = { title: "Stored", sequential: "on", badgeCriteria: "Stored criteria" };

	it("shows what is stored when nothing was refused", () => {
		expect(valuesAfter(stored, undefined)).toEqual(stored);
	});

	it("keeps what was typed in the refused badge form, and the details as stored", () => {
		expect(valuesAfter(stored, { do: "save-badge", badgeCriteria: "Typed" })).toMatchObject({
			title: "Stored",
			sequential: "on",
			badgeCriteria: "Typed",
		});
	});

	it("keeps what was typed in the refused details form, and the badge as stored", () => {
		const values = valuesAfter(stored, { do: "save-path", title: "Typed" });
		expect(values).toMatchObject({ title: "Typed", badgeCriteria: "Stored criteria" });
		// An unticked box is not sent: it stays unticked.
		expect(values.sequential).toBeUndefined();
	});
});

describe("a delete that was refused", () => {
	const stored = { title: "Stored", badgeCriteria: "Stored criteria" };

	it("shows the details as stored, not the delete dialog's fields", () => {
		expect(valuesAfter(stored, { do: "delete-course", confirm: "yes" })).toEqual(stored);
		expect(valuesAfter(stored, { do: "delete-lesson", confirm: "yes" })).toEqual(stored);
	});
});

describe("an activity saved from its page", () => {
	it("keeps the settings of a kind the page does not make", () => {
		for (const type of ["practice", "acknowledgement", "lab", "provider"] as const) {
			const config = { kept: type };
			expect(savedConfig(form({ title: "Renamed" }), { type, config })).toBe(config);
		}
	});

	it("builds the settings of a kind the page makes from the form", () => {
		expect(
			savedConfig(form({ title: "Link", url: "https://example.com" }), {
				type: "external_link",
				config: {},
			}),
		).toMatchObject({ url: "https://example.com" });
	});

	it("leaves an empty pass mark at the usual 70%", () => {
		expect(percentToFraction(form({ passPercent: "" }))).toBe(0.7);
		expect(percentToFraction(form({ passPercent: "0" }))).toBe(0);
		expect(percentToFraction(form({ passPercent: "85" }))).toBe(0.85);
	});
});

describe("a question edited on its page", () => {
	it("keeps how a short answer is matched, which the form does not show", () => {
		const existing = {
			id: "q_1",
			type: "short_answer" as const,
			text: "2 + 2?",
			acceptedPatterns: ["4"],
			match: "exact",
		};
		const edited = editedQuestion(form({ text: "Two plus two?", answers: "4" }), existing);
		expect(edited).toMatchObject({
			text: "Two plus two?",
			acceptedPatterns: ["4"],
			match: "exact",
		});
	});

	it("drops an explanation that was cleared", () => {
		const existing = {
			id: "q_1",
			type: "fill_in_blank" as const,
			text: "Old",
			acceptedAnswers: ["a"],
			explanation: "Old explanation",
		};
		const edited = editedQuestion(form({ text: "New", answers: "a" }), existing);
		expect(edited.explanation).toBeUndefined();
	});

	it("keeps its picture, unless it is removed", () => {
		const existing = {
			id: "q_1",
			type: "ordering" as const,
			text: "Old",
			items: ["a", "b"],
			imageUrl: "https://example.com/p.png",
			imageAlt: "A picture",
		};
		const fields = { text: "New", answers: "a\nb", imageAlt: "A picture" };
		expect(editedQuestion(form(fields), existing)).toMatchObject({
			imageUrl: "https://example.com/p.png",
			imageAlt: "A picture",
		});
		const removed = editedQuestion(form({ ...fields, removeImage: "on" }), existing);
		expect(removed.imageUrl).toBeUndefined();
		// Kept for a new picture sent with the same form; saved without one, it goes.
		expect(removed.imageAlt).toBe("A picture");
	});
});

describe("when a lesson or module opens, from its form", () => {
	it("sends the rule chosen, and keeps a time set elsewhere while the day is the same", () => {
		const held = releaseValues({ releaseAfterDays: null, releaseDate: "2027-01-12T15:00:00.000Z" });
		expect(held).toMatchObject({ opens: "date", releaseDate: "2027-01-12" });
		// Saved again with the same day: the time stays as Monopane has it.
		expect(releaseFromForm(form(held))).toEqual({});
		expect(releaseFromForm(form({ ...held, releaseDate: "2027-01-13" }))).toEqual({
			releaseDate: "2027-01-13",
		});
		expect(releaseFromForm(form({ opens: "days", releaseAfterDays: "7" }))).toEqual({
			releaseAfterDays: 7,
		});
		expect(releaseFromForm(form({ opens: "now" }))).toEqual({
			releaseAfterDays: null,
			releaseDate: null,
		});
		expect(() => releaseFromForm(form({ opens: "days", releaseAfterDays: "0" }))).toThrow(
			AdminRequestFailed,
		);
	});
});

describe("when an item is published and taken back, from its form", () => {
	it("sends only a time that changed, and null for one emptied", () => {
		const held = scheduleValues({ publishAt: "2027-01-12T09:00:00.000Z", unpublishAt: null });
		expect(held).toMatchObject({ publishAt: "2027-01-12T09:00", unpublishAt: "" });
		expect(scheduleFromForm(form(held))).toEqual({});
		expect(
			scheduleFromForm(form({ ...held, publishAt: "", unpublishAt: "2027-02-01T10:30" })),
		).toEqual({ publishAt: null, unpublishAt: "2027-02-01T10:30:00Z" });
		expect(() => scheduleFromForm(form({ ...held, unpublishAt: "soon" }))).toThrow(
			AdminRequestFailed,
		);
	});
});
