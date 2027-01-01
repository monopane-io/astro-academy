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
	isEmbeddedLab,
	isUnknownLab,
	labEmbed,
	labSteps,
	stepLabel,
	stepMessage,
} from "../../src/lib/labs";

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
			{ id: "a", title: "A", instructions: "Do *a*." },
			{ id: "b", title: "B", instructions: "" },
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
		expect(stepLabel("failed", t)).toBe("Not passed yet");
		expect(stepLabel("passed", pageLanguage("de").t)).toBe("Bestanden");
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
