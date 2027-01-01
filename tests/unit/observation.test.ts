import { beforeEach, describe, expect, it, vi } from "vitest";
import { pageLanguage } from "../../src/lib/i18n";
import type { Observation, SignOffRequest } from "../../src/lib/monopane";
import {
	type SignOffForm,
	observationEntry,
	observationFromForm,
	observationStanding,
	signOffBody,
	signOffPage,
} from "../../src/lib/observation";

const calls = vi.hoisted(() => ({
	askAssessor: vi.fn(),
	withdrawObservation: vi.fn(),
	readSignOff: vi.fn(),
	sendSignOff: vi.fn(),
}));
vi.mock("cloudflare:workers", () => ({ env: {} }));
vi.mock("../../src/lib/monopane", async (original) => ({
	...(await original<typeof import("../../src/lib/monopane")>()),
	...calls,
}));

const ENGLISH = pageLanguage("en");
const GUIDE = {
	criteria: [
		{ id: "greets", label: "Greets", graderNote: "By name" },
		{ id: "explains", label: "Explains", levels: [{ label: "No" }, { label: "Partly" }] },
	],
};

const asked: Observation = {
	id: "obs_1",
	status: "asked",
	assessor: { name: "Sam" },
	scoringGuide: GUIDE,
	signOff: null,
	result: null,
	createdAt: "2027-01-01T09:00:00Z",
	expiresAt: "2027-01-15T09:00:00Z",
};
const signed = (passed: boolean): Observation => ({
	...asked,
	status: "signed",
	signOff: { observedOn: "2027-01-02", place: "Desk 4", signedName: "Sam Reyes" },
	result: {
		passed,
		note: "Say <b>who</b>.",
		dimensions: [
			{ id: "greets", level: 1, rationale: null },
			{ id: "explains", level: 0, rationale: "Not said" },
		],
	},
});

describe("watched work on the lesson", () => {
	it("says who was asked and until when, and after signing each level in words", () => {
		expect(observationEntry(asked, ENGLISH).line).toBe(
			"You asked Sam on 1 January 2027. Their link works until 15 January 2027.",
		);
		const entry = observationEntry(signed(false), ENGLISH);
		expect(entry.state).toBe("Signed: not passed yet");
		expect(entry.result).toEqual({
			passed: false,
			criteria: [
				{ label: "Greets", level: "Met", reason: null },
				{ label: "Explains", level: "No", reason: "Not said" },
			],
			note: "Say <b>who</b>.",
			signed: "Signed by Sam Reyes, who watched on 2 January 2027: Desk 4.",
		});
	});

	it("offers asking when nobody is asked and the work has not passed", () => {
		const assessors = [{ id: "sam", name: "Sam" }];
		const standing = (data: Observation[], done = false) =>
			observationStanding({ data, assessors }, ENGLISH, done);
		expect(standing([]).open).toBe(true);
		expect(standing([asked])).toMatchObject({ open: false, assessors: [] });
		expect(standing([{ ...asked, status: "ended" }, asked])).toMatchObject({
			open: true,
			assessors,
			earlier: [{ id: "obs_1" }],
		});
		expect(standing([signed(false)]).open).toBe(true);
		expect(standing([signed(true)], true)).toMatchObject({ open: false, latest: { id: "obs_1" } });
		// Due again since: the pass is an earlier one, and someone can be asked.
		expect(standing([signed(true)])).toMatchObject({
			open: true,
			latest: null,
			assessors,
			earlier: [{ id: "obs_1" }],
		});
		expect(observationStanding(undefined, ENGLISH, false).open).toBe(false);
	});

	it("asks, takes back, and says a refusal in words", async () => {
		const form = new FormData();
		expect(await observationFromForm("enr_1", "act_1", form, ENGLISH)).toMatchObject({
			text: "Choose someone from the list, other than yourself.",
		});
		form.set("assessor", "sam");
		calls.askAssessor.mockResolvedValueOnce(null);
		expect(await observationFromForm("enr_1", "act_1", form, ENGLISH)).toBeNull();
		expect(calls.askAssessor).toHaveBeenCalledWith("enr_1", "act_1", "sam");
		calls.askAssessor.mockResolvedValueOnce("EMAIL_UNAVAILABLE");
		expect((await observationFromForm("enr_1", "act_1", form, ENGLISH))?.text).toContain(
			"could not be sent right now",
		);
		form.set("withdraw", "obs_1");
		calls.withdrawObservation.mockResolvedValueOnce(null);
		expect(await observationFromForm("enr_1", "act_1", form, ENGLISH)).toBeNull();
		expect(calls.withdrawObservation).toHaveBeenCalledWith("enr_1", "obs_1");
	});
});

describe("the assessor's page", () => {
	const request: SignOffRequest = {
		person: "Ada",
		activity: "A handover",
		course: "Support",
		language: "en",
		instructions: "Hand over <script>x</script>",
		scoringGuide: GUIDE,
		knownBy: "link",
	};
	const filled = {
		"level-0": "1",
		"reason-0": "",
		"level-1": "cannot",
		"reason-1": "Not seen",
		note: "Good",
		observedOn: "2027-01-02",
		place: "Desk 4",
		signedName: "Sam Reyes",
	};
	const answer = (fields?: Record<string, string>, accept = "text/html") =>
		signOffPage({
			params: { token: "tok" },
			locals: { ...ENGLISH, config: { siteName: "Acme" } },
			request: new Request("https://site.example/sign-off/tok", {
				method: fields ? "POST" : "GET",
				headers: { Accept: accept },
				body: fields ? new URLSearchParams(fields) : undefined,
			}),
		} as unknown as Parameters<typeof signOffPage>[0]);

	const open = async (fields?: Record<string, string>) => {
		const page = await answer(fields);
		if (page.response) throw new Error("answered without a page");
		return page;
	};

	beforeEach(() => {
		calls.sendSignOff.mockReset();
		calls.readSignOff.mockReset().mockResolvedValue(request);
	});

	it("is a form that signs nothing by being opened, and says how they are known", async () => {
		const page = await open();
		const data = page.data as SignOffForm;
		expect(page.status).toBe(200);
		expect(data.title).toBe("Watch Ada and sign");
		expect(data.html).not.toContain("<script>");
		expect(data.record).toContain("by a link sent to your address");
		expect(data.criteria[0]?.hint).toBe("By name");
		expect(data.criteria[1]?.options.map(({ value }) => value)).toEqual(["0", "1", "cannot"]);
		expect(calls.sendSignOff).not.toHaveBeenCalled();
	});

	it("sends each criterion as Monopane takes it, and nothing with an answer missing", () => {
		const body = (fields: Record<string, string>) => {
			const form = new FormData();
			for (const [name, value] of Object.entries(fields)) form.set(name, value);
			return signOffBody(request, form);
		};
		expect(body(filled)?.criteria).toEqual([
			{ id: "greets", level: 1 },
			{ id: "explains", cannotJudge: true, reason: "Not seen" },
		]);
		for (const missing of ["level-0", "note", "observedOn", "place", "signedName"]) {
			expect(body({ ...filled, [missing]: "" }), missing).toBeNull();
		}
	});

	it("keeps what was typed when it is not signed, and thanks once it is", async () => {
		calls.sendSignOff.mockResolvedValueOnce("CANNOT_JUDGE");
		const refused = await open(filled);
		expect(refused.status).toBe(422);
		expect(refused.data).toMatchObject({ state: "open", typed: { note: "Good" } });
		calls.sendSignOff.mockResolvedValueOnce(null);
		expect((await open(filled)).data).toMatchObject({ state: "signed" });
	});

	it("tells the page's script apart: signed, refused, and not received", async () => {
		const sent = async (refusal: string | null) => {
			calls.sendSignOff.mockResolvedValueOnce(refusal);
			const { response } = await answer(filled, "application/json");
			return [response?.status, ((await response?.json()) as { state: string }).state];
		};
		expect(await sent(null)).toEqual([200, "signed"]);
		expect(await sent("CANNOT_JUDGE")).toEqual([422, "refused"]);
		expect(await sent("SIGN_OFF_ENDED")).toEqual([410, "ended"]);
		expect(await sent("SIGN_OFF_UNAVAILABLE")).toEqual([503, "unavailable"]);
	});

	it("says when the link has ended, was used, or is the person's own", async () => {
		for (const [code, state, status] of [
			["ALREADY_SIGNED", "signed", 200],
			["SIGN_OFF_ENDED", "ended", 410],
			["OWN_WORK", "own", 403],
			["0", "unavailable", 503],
		] as const) {
			calls.readSignOff.mockResolvedValueOnce(code);
			expect(await open()).toMatchObject({ status, data: { state } });
		}
	});
});
