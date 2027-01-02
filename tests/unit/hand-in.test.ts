import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handInSettings as settingsFromForm } from "../../src/lib/admin/content";
import { ordinal, pointsText } from "../../src/lib/admin/grading";
import {
	handInAllows,
	handInEntry,
	handInFormTooLarge,
	handInFromForm,
} from "../../src/lib/hand-in";
import { pageLanguage } from "../../src/lib/i18n";
import { type HandIn, HandInRefused } from "../../src/lib/monopane";

const handIn = vi.hoisted(() => vi.fn());
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../../src/lib/monopane", async (original) => ({
	...(await original<typeof import("../../src/lib/monopane")>()),
	handIn,
}));

const ENGLISH = pageLanguage("en");

const graded: HandIn = {
	id: "hin_1",
	enrollmentId: "enr_1",
	activityId: "act_1",
	userId: "usr_1",
	number: 2,
	status: "not_passed",
	text: "<b>My plan</b>",
	files: [{ id: "hif_1", name: "plan.pdf", contentType: "application/pdf", size: 10 }],
	result: { passed: false, score: 0.5, headline: null, note: "Say <em>when</em>." },
	gradedAt: "2026-12-06T10:00:00Z",
	handedInAt: "2026-12-06T09:00:00Z",
};

describe("a hand-in on the lesson", () => {
	it("says when, the points out of the most, and the feedback as it was written", () => {
		const entry = handInEntry(graded, 10, "/courses/a/lsn_1", ENGLISH);
		expect(entry.handedIn).toBe("Handed in on 6 December 2026");
		expect(entry.state).toBe("Not passed yet");
		expect(entry.text).toBe("<b>My plan</b>");
		expect(entry.files).toEqual([
			{ name: "plan.pdf", href: "/courses/a/lsn_1/hand-in/hin_1/hif_1" },
		]);
		expect(entry.grade).toEqual({
			passed: false,
			headline: "Not passed yet",
			points: "5 of 10 points",
			note: "Say <em>when</em>.",
		});
	});

	it("says that AI suggested scores once it read graded work, and not before", () => {
		const noteOf = (ai: HandIn["ai"], over: Partial<HandIn> = {}) =>
			handInEntry({ ...graded, ...over, ai }, 10, "/courses/a/lsn_1", ENGLISH).aiNote;
		const read = { use: "counts", readAt: "2026-12-06T09:30:00Z" } as const;
		expect(noteOf(read)).toBe(
			"AI read this work and suggested scores. A person decided the result.",
		);
		expect(noteOf({ use: "counts", readAt: null })).toBeNull();
		expect(noteOf(read, { status: "waiting", result: null })).toBeNull();
		expect(noteOf(undefined)).toBeNull();
	});

	it("says what passes when the work did not", () => {
		const entry = handInEntry(graded, 10, "/courses/a/lsn_1", ENGLISH, 7);
		expect(entry.grade?.points).toBe("5 of 10 points, 7 to pass");
	});

	it("has no points when graded passed or not", () => {
		const entry = handInEntry(
			{
				...graded,
				status: "passed",
				result: { passed: true, score: 1, headline: null, note: "Good" },
			},
			null,
			"/courses/a/lsn_1",
			ENGLISH,
		);
		expect(entry.grade?.points).toBeNull();
		expect(entry.grade?.headline).toBe("Passed");
	});

	it("allows text and files unless one is off", () => {
		expect(handInAllows({})).toEqual({ text: true, files: true });
		expect(handInAllows({ files: false })).toEqual({ text: true, files: false });
	});
});

describe("handing in from the form", () => {
	const activity = { id: "act_1", config: {} };
	const form = (text: string, files: File[] = []) => {
		const data = new FormData();
		data.set("activityId", "act_1");
		data.set("text", text);
		for (const file of files) data.append("files", file);
		return data;
	};
	beforeEach(() => handIn.mockReset());

	it("sends the text and each file with its type", async () => {
		handIn.mockResolvedValue(graded);
		const pdf = new File(["%PDF-1.7"], "plan.pdf", { type: "application/pdf" });
		expect(await handInFromForm("enr_1", activity, form(" My plan ", [pdf]), ENGLISH)).toBeNull();
		expect(handIn).toHaveBeenCalledWith("enr_1", "act_1", " My plan ", [
			{ file: pdf, type: "application/pdf" },
		]);
	});

	it("refuses an SVG in words and hands in nothing, keeping what was typed", async () => {
		const svg = new File(["<svg/>"], "drawing.svg", { type: "image/svg+xml" });
		const problem = await handInFromForm("enr_1", activity, form("My plan", [svg]), ENGLISH);
		expect(problem?.text).toContain("drawing.svg cannot be handed in");
		expect(problem?.typed).toBe("My plan");
		expect(handIn).not.toHaveBeenCalled();
	});

	it("refuses nothing at all, and more than five files", async () => {
		expect((await handInFromForm("enr_1", activity, form(""), ENGLISH))?.text).toBe(
			"Write your answer or add a file before handing in.",
		);
		const six = Array.from({ length: 6 }, (_, i) => new File(["x"], `${i}.png`));
		expect((await handInFromForm("enr_1", activity, form("", six), ENGLISH))?.text).toBe(
			"Hand in up to 5 files at a time.",
		);
	});

	it("refuses files over 50 MB together, before reading a form that large", async () => {
		const big = (name: string) => new File([new Uint8Array(26 * 1024 * 1024)], name);
		const problem = await handInFromForm(
			"enr_1",
			activity,
			form("", [big("a.pdf"), big("b.pdf")]),
			ENGLISH,
		);
		expect(problem?.text).toBe(
			"Your files are more than 50 MB together, so nothing was handed in. Hand in fewer or smaller files.",
		);
		expect(handIn).not.toHaveBeenCalled();
		const sized = (bytes: number) =>
			new Request("https://academy.example.com/courses/a/lsn_1", {
				method: "POST",
				headers: { "Content-Length": String(bytes) },
			});
		expect(handInFormTooLarge(sized(52 * 1024 * 1024))).toBe(true);
		expect(handInFormTooLarge(sized(50 * 1024 * 1024))).toBe(false);
	});

	it("says in words what Monopane refused", async () => {
		handIn.mockRejectedValueOnce(new HandInRefused("FILE_NOT_ACCEPTED"));
		const fake = new File(["MZ"], "plan.pdf", { type: "application/pdf" });
		const problem = await handInFromForm("enr_1", activity, form("", [fake]), ENGLISH);
		expect(problem?.text).toMatch(/^A file is not a picture or a PDF/);
	});
});

describe("grading in the admin area", () => {
	it("counts tries in words", () => {
		expect([1, 2, 3, 4, 11, 12, 13, 21, 22].map(ordinal)).toEqual([
			"1st",
			"2nd",
			"3rd",
			"4th",
			"11th",
			"12th",
			"13th",
			"21st",
			"22nd",
		]);
	});

	it("gives points out of the most, or none", () => {
		const result = { passed: true, score: 0.75, headline: null, note: "Good" };
		expect(pointsText(result, 8)).toBe("6 of 8 points");
		expect(pointsText(result, null)).toBeNull();
	});
});

describe("a hand-in's settings in the course editor", () => {
	const form = (values: Record<string, string>, reviewers: string[] = []) => {
		const data = new FormData();
		for (const [name, value] of Object.entries(values)) data.set(name, value);
		for (const id of reviewers) data.append("reviewers", id);
		return data;
	};

	it("saves what may be handed in, the points and the reviewers", () => {
		expect(
			settingsFromForm(
				form({ instructions: "Plan", allows: "files", maxScore: "10", passMark: "7" }, ["usr_1"]),
			),
		).toEqual({
			instructions: "Plan",
			text: false,
			files: true,
			maxScore: 10,
			passMark: 7,
			reviewers: ["usr_1"],
		});
		expect(settingsFromForm(form({ instructions: "Plan", allows: "both" }))).toEqual({
			instructions: "Plan",
			text: true,
			files: true,
			reviewers: [],
		});
	});

	it("keeps the scoring guide it is graded by, and takes no points beside it", () => {
		expect(
			settingsFromForm(
				form({ instructions: "Plan", allows: "both", maxScore: "10", passMark: "7" }),
				{
					instructions: "Old",
					scoringGuideId: "sgd_1",
					purpose: "practice",
					aiSuggestions: true,
				},
			),
		).toEqual({
			instructions: "Plan",
			text: true,
			files: true,
			scoringGuideId: "sgd_1",
			purpose: "practice",
			aiSuggestions: true,
			reviewers: [],
		});
	});

	it("refuses points without a pass mark, and a pass mark above them", () => {
		expect(() => settingsFromForm(form({ instructions: "Plan", maxScore: "10" }))).toThrow(
			/pass mark/,
		);
		expect(() =>
			settingsFromForm(form({ instructions: "Plan", maxScore: "10", passMark: "11" })),
		).toThrow("The pass mark has to be from 0 to 10.");
	});
});

describe("a user's hand-ins past one page (#1132)", () => {
	it("follows nextCursor, so a later passed attempt is not left out", async () => {
		const { configure, listUserHandIns } =
			await vi.importActual<typeof import("../../src/lib/monopane")>("../../src/lib/monopane");
		configure({
			projectId: "prj_test",
			apiKey: "mpk_test",
			apiUrl: "https://api.example.test",
		} as Parameters<typeof configure>[0]);
		const cursors: (string | null)[] = [];
		vi.stubGlobal("fetch", async (input: Request | string) => {
			const url = new URL(typeof input === "string" ? input : input.url);
			if (url.searchParams.get("status") !== "passed") {
				return Response.json({ data: [], nextCursor: null, hasMore: false });
			}
			const cursor = url.searchParams.get("cursor");
			cursors.push(cursor);
			return Response.json(
				cursor
					? { data: [{ ...graded, id: "hin_2" }], nextCursor: null, hasMore: false }
					: { data: [{ ...graded, id: "hin_1" }], nextCursor: "c2", hasMore: true },
			);
		});
		const read = await listUserHandIns("usr_1");
		expect(read.map((h) => h.id)).toEqual(["hin_1", "hin_2"]);
		expect(cursors).toEqual([null, "c2"]);
	});

	afterEach(() => vi.unstubAllGlobals());
});
