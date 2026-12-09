import { describe, expect, it } from "vitest";
import { unplainWords } from "../../src/lib/admin/plain-words";
import { type ApiQuestion, duration, questionView } from "../../src/lib/admin/results";

/**
 * A quiz question's results as the admin area shows them
 * (src/lib/admin/results.ts): its notes in plain words, and times.
 */

const question = (over: Partial<ApiQuestion>): ApiQuestion => ({
	inQuiz: true,
	type: "multiple_choice",
	text: "Which planet is largest?",
	answered: 20,
	correct: 20,
	firstAnswered: 20,
	firstCorrect: 20,
	discrimination: 0,
	options: [
		{ text: "Jupiter", right: true, chosen: 20 },
		{ text: "Mars", right: false, chosen: 0 },
	],
	other: 0,
	commonWrongAnswers: null,
	...over,
});

describe("a question's notes", () => {
	it("says an easy question is easy, and nothing about telling people apart", () => {
		expect(questionView(question({}), 0).notes).toEqual(["Almost everyone gets this right."]);
	});

	it("says most get a hard one wrong", () => {
		const view = questionView(question({ firstCorrect: 2, discrimination: 0 }), 0);
		expect(view.notes).toEqual(["Most people get this wrong."]);
	});

	it("asks to check a question that does not tell who knows", () => {
		const view = questionView(question({ firstCorrect: 12, discrimination: 0.05 }), 2);
		expect(view.title).toBe("Question 3: Which planet is largest?");
		expect(view.notes).toEqual([
			"People who did well overall got this wrong about as often as those who did not: check the question and its answer.",
		]);
		expect(questionView(question({ firstCorrect: 12, discrimination: 0.4 }), 0).notes).toEqual([]);
		expect(questionView(question({ firstCorrect: 12, discrimination: null }), 0).notes).toEqual([]);
	});

	it("is in plain words", () => {
		const view = questionView(question({ firstCorrect: 12, discrimination: 0.05, other: 3 }), 0);
		const shown = [view.title, view.kind, view.firstRight.label, view.allRight, view.other ?? ""]
			.concat(
				view.notes,
				view.options.map((o) => o.label),
			)
			.join("\n");
		expect(unplainWords(shown)).toEqual([]);
	});
});

describe("a time", () => {
	it("reads as people say it", () => {
		expect(duration(null)).toBe("None recorded");
		expect(duration(45)).toBe("45 s");
		expect(duration(90)).toBe("2 min");
		expect(duration(3900)).toBe("1 h 5 min");
	});
});
