import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { labCheckHandler, verifyLabCheck } from "../../seed/lab-check-endpoint.mjs";
import { frameSourcePolicy } from "../../src/lib/frames";
import { pageLanguage } from "../../src/lib/i18n";
import {
	LAB_FRAME_ALLOW,
	LAB_FRAME_HEIGHT,
	LAB_FRAME_SANDBOX,
	checkProblemText,
	doneInRuns,
	isEmbeddedLab,
	isUnknownLab,
	labEmbed,
	labRunView,
	labSteps,
	stepLabel,
	stepMessage,
} from "../../src/lib/labs";
import type { LabPlace, LabRun } from "../../src/lib/monopane";
import { timeText } from "../../src/lib/time-left";

const { t } = pageLanguage("en");

it("knows a lab of a kind this site cannot show", () => {
	for (const mode of ["check", "embed", "lti"]) expect(isUnknownLab({ mode })).toBe(false);
	expect(isUnknownLab({ mode: "ai", kind: "find_and_fix" })).toBe(true);
	expect(isUnknownLab(undefined)).toBe(true);
});

describe("an embedded lab", () => {
	it("is framed from its https address, at the height it asks for within reason", () => {
		const config = {
			mode: "embed",
			embedUrl: "https://play.example.com/embed/abc?x=1",
			height: 640,
		};
		expect(isEmbeddedLab(config)).toBe(true);
		expect(labEmbed(config)).toEqual({
			url: "https://play.example.com/embed/abc?x=1",
			origin: "https://play.example.com",
			height: 640,
		});
		expect(labEmbed({ ...config, height: undefined })?.height).toBe(LAB_FRAME_HEIGHT);
		expect(labEmbed({ ...config, height: 99_999 })?.height).toBe(2000);
	});

	it("is not framed from anything but https", () => {
		for (const embedUrl of [
			"http://play.example.com/",
			"javascript:alert(1)",
			"not a url",
			42,
			"https://ann:secret@play.example.com/",
		]) {
			expect(labEmbed({ mode: "embed", embedUrl })).toBeNull();
		}
		expect(labEmbed({ mode: "check", embedUrl: "https://play.example.com/" })).toBeNull();
	});

	it("adds its origin, and only it, to the page's frame sources", () => {
		const embed = labEmbed({ mode: "embed", embedUrl: "https://play.example.com/embed/abc" });
		const policy = frameSourcePolicy([embed?.origin ?? ""]);
		expect(policy).toContain(" https://play.example.com");
		expect(policy).not.toContain("/embed/abc");
	});

	it("gets a sandbox that keeps it from moving the page, and no camera or microphone", () => {
		expect(LAB_FRAME_SANDBOX.split(" ")).toContain("allow-scripts");
		expect(LAB_FRAME_SANDBOX).not.toContain("allow-top-navigation");
		expect(LAB_FRAME_ALLOW).not.toMatch(/camera|microphone|geolocation/);
	});
});

describe("a lab checked step by step", () => {
	it("lists its steps in order, leaving out any it cannot read", () => {
		expect(
			labSteps({
				mode: "check",
				steps: [
					{ id: "a", title: "A", instructions: "Do *a*." },
					{ id: 7, title: "Bad" },
					{ id: "b", title: "B" },
				],
			}),
		).toEqual([
			{ id: "a", title: "A", instructions: "Do *a*.", hintCount: 0 },
			{ id: "b", title: "B", instructions: "", hintCount: 0 },
		]);
		expect(labSteps({})).toEqual([]);
	});

	it("says what the check said, or that it could not run", () => {
		const standing = {
			stepId: "a",
			title: "A",
			attempts: 1,
			locked: false,
		};
		expect(stepMessage({ ...standing, status: "failed", message: "Not yet" }, t)).toBe("Not yet");
		expect(stepMessage({ ...standing, status: "error", message: null }, t)).toMatch(
			/could not be checked/,
		);
		expect(stepMessage(undefined, t)).toBeNull();
		const broken = { ...standing, status: "error" as const, error: "broken", message: null };
		expect(stepMessage(broken, t, true)).toBe(
			"Your place is in a state this step cannot be checked in. Start over to put it back as it was.",
		);
		expect(stepMessage({ ...broken, message: "No database." }, t)).toBe("No database.");
		const label = (status: "failed" | "passed" | "error", lang = "en") =>
			stepLabel({ ...standing, status, message: null }, pageLanguage(lang).t);
		expect(label("failed")).toBe("Not passed yet");
		expect(label("error")).toBe("Could not check");
		expect(stepLabel(broken, t)).toBe("Place not as it should be");
		expect(label("passed", "de")).toBe("Bestanden");
	});

	it("says why a check did not run, counting the seconds in the page's language", () => {
		expect(checkProblemText({ ran: false, problem: "wait", retryAfter: 12 }, t)).toBe(
			"That step was checked a lot just now. Try again in 12 seconds.",
		);
		expect(checkProblemText({ ran: false, problem: "wait", retryAfter: 1 }, t)).toBe(
			"That step was checked a lot just now. Try again in 1 second.",
		);
		expect(
			checkProblemText({ ran: false, problem: "wait", retryAfter: 1 }, pageLanguage("fr").t),
		).toMatch(/dans 1 seconde\.$/);
		expect(checkProblemText({ ran: false, problem: "locked", retryAfter: null }, t)).toMatch(
			/before/,
		);
		expect(checkProblemText({ ran: false, problem: "unavailable", retryAfter: null }, t)).toMatch(
			/cannot be checked/,
		);
	});
});

describe("a lab done in runs", () => {
	const now = Date.parse("2027-01-05T10:00:00Z");
	const words = pageLanguage("en");
	const run = (over: Partial<LabRun>): LabRun => ({
		id: "lbr_1",
		state: "ready",
		endReason: null,
		error: null,
		mode: "practice",
		attemptBack: null,
		result: null,
		hasEnvironment: true,
		endsAt: null,
		url: null,
		values: [],
		steps: [],
		...over,
	});
	const exam: NonNullable<LabPlace["exam"]> = {
		minutes: 60,
		maxAttempts: 2,
		attemptsUsed: 0,
		retryAt: null,
		passed: false,
	};
	const view = (place: LabPlace, closed = false) =>
		labRunView({ mode: "check" }, place, words, { closed }, now);

	it("is one with a place, hints or an exam", () => {
		const steps = [{ id: "a", title: "A" }];
		expect(doneInRuns({ mode: "check", steps }, null)).toBe(false);
		expect(doneInRuns({ steps: [{ id: "a", title: "A", hintCount: 1 }] }, null)).toBe(true);
		expect(doneInRuns({ steps, exam: { timeLimitMinutes: 5 } }, null)).toBe(true);
		expect(doneInRuns({ steps }, { hasEnvironment: true, run: null, exam: null })).toBe(true);
	});

	it("shows practice: start, the time left, and why it ended", () => {
		const practice = (of: LabRun | null) => view({ hasEnvironment: true, run: of, exam: null });
		expect(practice(null)).toMatchObject({ phase: "start", start: "Start the lab", exam: false });
		expect(practice(run({ endsAt: "2027-01-05T10:10:00Z" }))).toMatchObject({
			phase: "ready",
			runId: "lbr_1",
			secondsLeft: 600,
			canReset: true,
			problem: null,
		});
		expect(practice(run({ error: "timeout" })).problem).toMatch(/put back to the start/);
		expect(practice(run({ state: "ended", endReason: "time_up" }))).toMatchObject({
			start: "Start again",
			outcome: { tone: "info", text: expect.stringMatching(/ran out/) },
		});
		expect(practice(run({ state: "could_not_start" })).outcome?.tone).toBe("error");
		expect(view({ hasEnvironment: true, run: null, exam: null }, true).start).toBeNull();
	});

	it("shows an exam: what to know before it, passed or not, and what is left", () => {
		const taken = (of: Partial<LabRun> | null, standing: Partial<typeof exam> = {}) =>
			view({
				hasEnvironment: true,
				run: of && run({ mode: "exam", state: "ended", ...of }),
				exam: { ...exam, ...standing },
			});
		const first = taken(null);
		expect(first.start).toBe("Start the exam");
		expect(first.facts[0]).toBe("You have 60 minutes. The clock starts when your place is ready.");
		expect(first.facts.at(-1)).toBe("This is attempt 1 of 2.");
		// Under way: nothing to put back.
		expect(taken({ state: "ready" }, { attemptsUsed: 1 })).toMatchObject({
			phase: "ready",
			canReset: false,
		});
		const failed = taken(
			{ result: { passed: false, areas: ["Access keys"] } },
			{ attemptsUsed: 1, retryAt: "2027-01-06T10:00:00Z" },
		);
		expect(failed.outcome).toMatchObject({ tone: "info", areas: ["Access keys"] });
		expect(failed).toMatchObject({
			start: null,
			facts: ["You can take the exam again in 24 hours."],
		});
		expect(taken({ result: { passed: false, areas: [] } }, { attemptsUsed: 2 }).facts).toEqual([
			"You have used all 2 attempts.",
		]);
		expect(taken({ attemptBack: "could_not_check" }, {})).toMatchObject({
			start: "Start the exam",
			outcome: { text: expect.stringMatching(/does not count/) },
		});
		expect(
			taken({ result: { passed: true, areas: [] } }, { attemptsUsed: 1, passed: true }),
		).toMatchObject({ start: null, facts: [], outcome: { tone: "success" } });
		// Practice from before the lab became an exam.
		expect(taken({ mode: "practice", endReason: "time_up" }).outcome).toBeNull();
	});

	it("says how long in the page's language", () => {
		expect([1, 60, 61, 5400, 4 * 3600, 72 * 3600].map((s) => timeText(s, "en"))).toEqual([
			"1 second",
			"60 seconds",
			"2 minutes",
			"90 minutes",
			"4 hours",
			"3 days",
		]);
		expect(timeText(120, "fr")).toBe("2 minutes");
		expect(timeText(120, "de")).toBe("2 Minuten");
	});
});

describe("the sample check endpoint", () => {
	const secret = "cksec_test";
	const sign = (body: string, t: number, ...secrets: string[]) =>
		[
			`t=${t}`,
			...secrets.map((s) => `v1=${createHmac("sha256", s).update(`${t}.${body}`).digest("hex")}`),
		].join(",");
	const now = 1_800_000_000_000;
	const t = now / 1000;

	it("accepts Monopane's signature, with either secret while one is rotated", () => {
		const body = JSON.stringify({ stepId: "a" });
		expect(verifyLabCheck(sign(body, t, secret), body, [secret], now)).toBe(true);
		expect(verifyLabCheck(sign(body, t, "new", secret), body, [secret], now)).toBe(true);
		expect(verifyLabCheck(sign(body, t, "other"), body, [secret], now)).toBe(false);
		expect(verifyLabCheck(sign(body, t, secret), `${body} `, [secret], now)).toBe(false);
		// Too old: a copy of a request cannot be sent again later.
		expect(verifyLabCheck(sign(body, t - 600, secret), body, [secret], now)).toBe(false);
		expect(verifyLabCheck(null, body, [secret], now)).toBe(false);
	});

	it("answers with what the product's own check found, and refuses an unsigned request", async () => {
		const handler = labCheckHandler({
			secrets: [secret],
			hasDone: async ({ stepId }: { stepId: string }) => ({
				passed: stepId === "a",
				message: `Checked ${stepId}`,
			}),
		});
		const body = JSON.stringify({ externalId: "u1", stepId: "a" });
		const signed = await handler(
			new Request("http://localhost/check", {
				method: "POST",
				headers: { "Monopane-Signature": sign(body, Math.floor(Date.now() / 1000), secret) },
				body,
			}),
		);
		expect(signed.status).toBe(200);
		expect(await signed.json()).toEqual({ passed: true, message: "Checked a" });
		const unsigned = await handler(new Request("http://localhost/check", { method: "POST", body }));
		expect(unsigned.status).toBe(401);
	});
});
