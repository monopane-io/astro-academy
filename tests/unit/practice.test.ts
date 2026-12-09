import { afterEach, describe, expect, it, vi } from "vitest";
import { gradeTriage, reportResult } from "../../seed/practice-grader.mjs";
import { pageLanguage } from "../../src/lib/i18n";
import type { AssessmentResult } from "../../src/lib/monopane";
import { practiceStartHref, resultView } from "../../src/lib/practice";

const ENGLISH = pageLanguage("en");

const ids = {
	enrollmentId: "enr_1",
	activityId: "act_1",
	returnUrl: "https://academy.example.com/courses/a/lsn_1#act_1",
};

describe("a practice task's start link", () => {
	it("is the task's https address with where to report added", () => {
		const href = practiceStartHref(
			{ url: "https://academy.example.com/tasks/triage?level=2" },
			ids,
		);
		const url = new URL(href ?? "");
		expect(url.origin + url.pathname).toBe("https://academy.example.com/tasks/triage");
		expect(url.searchParams.get("level")).toBe("2");
		expect(url.searchParams.get("monopane_enrollment")).toBe("enr_1");
		expect(url.searchParams.get("monopane_activity")).toBe("act_1");
		expect(url.searchParams.get("monopane_return")).toBe(ids.returnUrl);
	});

	it("is null for anything but an https address", () => {
		for (const url of [
			undefined,
			42,
			"http://academy.example.com/task",
			"javascript:alert(1)",
			"https://u:p@academy.example.com/task",
			"not a url",
		]) {
			expect(practiceStartHref({ url }, ids), String(url)).toBeNull();
		}
		expect(practiceStartHref(undefined, ids)).toBeNull();
	});
});

const result = (extra: Partial<AssessmentResult> = {}): AssessmentResult => ({
	id: "asr_1",
	attempt: 2,
	passed: true,
	score: 0.8,
	headline: null,
	fields: [],
	didWell: [],
	revisit: [],
	dimensions: [],
	generatedBy: null,
	reportedAt: "2026-12-02T10:00:00Z",
	...extra,
});

describe("a reported result, as the page shows it", () => {
	it("says the verdicts, the score, the levels and who wrote it in words", () => {
		const view = resultView(
			result({
				fields: [
					{ id: "a", label: "A", state: "right", given: "x" },
					{ id: "b", label: "B", state: "wrong", note: "No." },
					{ id: "c", label: "C", state: "blank" },
					{ id: "d", label: "D", state: "unclear" },
				],
				dimensions: [{ id: "d", label: "Delegation", level: 3, maxLevel: 5 }],
				generatedBy: "ai",
			}),
			ENGLISH,
		);
		expect(view.score).toBe("80%");
		expect(view.headline).toBe("You passed.");
		expect(view.fields.map((f) => f.verdict)).toEqual([
			"Right",
			"Wrong",
			"Left blank",
			"Could not tell",
		]);
		expect(view.fields[0]).toMatchObject({ given: "x", note: null });
		expect(view.levels).toEqual([
			{ id: "d", label: "Delegation", level: "Level 3 of 5", rationale: null },
		]);
		expect(view.writtenBy).toBe("Written by AI and can be wrong.");
		expect(view.byAi).toBe(true);
	});

	it("says it in the page's language, the backend's own words as written", () => {
		const view = resultView(
			result({ fields: [{ id: "a", label: "A", state: "wrong" }], headline: null }),
			pageLanguage("fr"),
		);
		expect(view.score).toBe("80\u00a0%");
		expect(view.headline).toBe("Vous avez réussi.");
		expect(view.fields[0]).toMatchObject({ label: "A", verdict: "Faux" });
	});

	it("keeps the backend's headline, and says nothing about who wrote it when the result does not", () => {
		const view = resultView(result({ passed: false, score: null, headline: "Close." }), ENGLISH);
		expect(view).toMatchObject({ headline: "Close.", score: null, writtenBy: null, byAi: false });
		expect(resultView(result({ passed: false, headline: null }), ENGLISH).headline).toBe(
			"Not passed yet.",
		);
	});
});

describe("the sample grader", () => {
	it("marks each answer and passes only when all are right", () => {
		const right = gradeTriage({ owner: "Priya", date: "Tuesday at 10" });
		expect(right).toMatchObject({ passed: true, score: 1, generatedBy: "rules" });
		const partly = gradeTriage({ owner: "Sam" });
		expect(partly.passed).toBe(false);
		expect(partly.fields.map((f: { state: string }) => f.state)).toEqual(["wrong", "blank"]);
		expect(partly.revisit).toHaveLength(1);
	});
});

describe("the sample's report", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("says the status when the answer is not JSON", async () => {
		vi.stubGlobal("fetch", async () => new Response("<html>Bad gateway</html>", { status: 502 }));
		const report = reportResult({
			apiUrl: "https://api.example.com",
			apiKey: "key",
			projectId: "prj_1",
			enrollmentId: "enr_1",
			activityId: "act_1",
			result: gradeTriage({}),
		});
		await expect(report).rejects.toThrow("Reporting the result failed: 502");
	});
});
