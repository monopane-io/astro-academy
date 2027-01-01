import { client } from "@monopane/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refresherPage } from "../../src/lib/admin/refresher";
import { pageLanguage } from "../../src/lib/i18n";
import { configure, forgetContent } from "../../src/lib/monopane";
import { refreshersLine, refreshersPage } from "../../src/lib/refreshers";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/** A refresher, as its author makes it and as a person answers it, against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => {
	vi.unstubAllGlobals();
	forgetContent();
});

const CARD = {
	lessonId: "lsn_1",
	question: "What first?",
	options: ["Call", "Stop"],
	correctOption: "Stop",
	answer: "Stop the line.",
};
const READ = "2026-12-31T09:00:00.000Z";

describe("a course's Refresher tab", () => {
	const PATH = "/courses/crs_1/refresher";
	const REFRESHER = {
		enabled: true,
		delayDays: 14,
		cards: [{ ...CARD, id: "a", answered: 4, missed: 3 }],
		courseChanged: false,
		approvedAt: READ,
		sent: 6,
		opened: 5,
		updatedAt: READ,
	};
	const visit = async (answers: Record<string, unknown> = {}, form?: Record<string, string>) => {
		const calls = monopane(
			{
				"GET /courses/crs_1": { id: "crs_1", title: "Safety", slug: "safety", status: "published" },
				"GET /courses/crs_1/lessons": list([{ id: "lsn_1", title: "The line", position: 0 }]),
				[`GET ${PATH}`]: REFRESHER,
				[`PATCH ${PATH}`]: REFRESHER,
				...answers,
			},
			["project.content.write"],
		);
		const result = await refresherPage(
			adminPage("/admin/courses/crs_1/refresher", { params: { courseId: "crs_1" }, form }),
		);
		return { result, data: result.data, sent: calls.filter(({ method }) => method !== "GET") };
	};
	const typed = {
		do: "approve",
		updatedAt: READ,
		question0: CARD.question,
		options0: "Stop\n Call \n",
		answer0: CARD.answer,
		lessonId0: "lsn_1",
	};

	it("says what people get and what they miss, and that it waits once the course changed", async () => {
		const { data } = await visit();
		expect(data?.state).toBe("People get the questions approved on 31 December 2026.");
		expect(data?.cards).toHaveLength(5);
		expect(data?.cards[0]?.options).toBe("Stop\nCall");
		expect(data?.approved).toMatchObject([{ result: "Missed by 3 of 4", missedMost: true }]);
		const changed = await visit({ [`GET ${PATH}`]: { ...REFRESHER, courseChanged: true } });
		expect(changed.data?.state).toContain("until you have looked at the questions again");
	});

	it("approves the questions of the form, the right one not always first", async () => {
		const { result, sent } = await visit({}, typed);
		expect(location(result)).toContain("done=Approved");
		expect(sent).toMatchObject([{ body: { cards: [CARD], expectedUpdatedAt: READ } }]);
	});

	it("keeps what was typed when a question is not complete, and sends nothing", async () => {
		const { data, sent } = await visit({}, { ...typed, lessonId0: "", question1: "And then?" });
		expect(data?.errors).toEqual({ lessonId0: "Choose the lesson that teaches it." });
		expect(data?.cards[1]?.question).toBe("And then?");
		expect(sent).toEqual([]);
	});

	it("fills the form with a draft, and saves none of it", async () => {
		const draft = {
			cards: [{ ...CARD, question: "Who is told?", options: [], correctOption: null }],
		};
		const { data, sent } = await visit({ [`POST ${PATH}/draft`]: draft }, { do: "draft" });
		expect(data?.drafted).toBe(true);
		expect(data?.cards[0]).toMatchObject({ question: "Who is told?", options: "" });
		expect(sent.map(({ method }) => method)).toEqual(["POST"]);
		const spent = await visit(
			{ [`POST ${PATH}/draft`]: refusal(409, "No budget", "AI_BUDGET_REACHED") },
			{ do: "draft" },
		);
		expect(spent.data?.error).toContain("You can write the questions yourself.");
	});

	it("saves the days and the switch without approving the questions", async () => {
		const { sent } = await visit({}, { do: "setting", enabled: "on", delayDays: "30" });
		expect(sent).toMatchObject([{ body: { enabled: true, delayDays: 30 } }]);
		expect(sent[0]?.body).not.toHaveProperty("cards");
		const refused = await visit({}, { do: "setting", delayDays: "3" });
		expect(refused.data).toMatchObject({ enabled: false, delayDays: "3" });
		expect(refused.sent).toEqual([]);
	});
});

describe("a person's refreshers", () => {
	const ONE = {
		id: "rfr_1",
		course: { id: "crs_1", title: "Safety", slug: "safety" },
		courseChanged: false,
		done: false,
		cards: [
			{
				id: "a",
				question: CARD.question,
				options: CARD.options,
				lesson: { id: "lsn_1", title: "The line" },
				chosen: null,
				correctOption: null,
				answer: null,
			},
		],
	};
	const at = "/users/usr_ann/refreshers";
	const visit = async (form?: Record<string, string>, headers?: Record<string, string>) => {
		const calls = monopane({
			"GET /courses": list([
				{ id: "crs_1", title: "Safety", slug: "safety", status: "published", tags: [] },
			]),
			[`GET ${at}`]: { data: [ONE], off: false },
			[`POST ${at}/open`]: { data: [ONE], off: false },
			[`PUT ${at}/rfr_1/cards/a`]: { data: [ONE], off: false },
			"PUT /users/usr_ann/refresher-choice": { off: true },
		});
		const context = adminPage("/refreshers", { form });
		const locals = context.locals as unknown as Record<string, unknown>;
		locals.user = { userId: "usr_ann", email: "ann@acme.com", name: "Ann" };
		for (const [name, value] of Object.entries(headers ?? {})) {
			context.request.headers.set(name, value);
		}
		configure(context.locals.config);
		// The site's own client sends a Request; the harness reads a URL.
		client.setConfig({
			fetch: async (request) => {
				const { url, method } = request as Request;
				return fetch(url, { method, body: (await (request as Request).text()) || undefined });
			},
		});
		return { result: await refreshersPage(context), calls };
	};

	it("are opened by the page, and not by one fetched ahead", async () => {
		const opened = await visit();
		expect(opened.calls.map(({ path }) => path)).toContain(`${at}/open`);
		expect(opened.result.data?.refreshers[0]?.cards[0]?.lesson).toEqual({
			title: "The line",
			href: "/courses/safety/lsn_1",
		});
		forgetContent();
		const ahead = await visit(undefined, { "Sec-Purpose": "prefetch" });
		expect(ahead.calls.map(({ path }) => path)).not.toContain(`${at}/open`);
	});

	it("are answered with one press, and turned off with one choice", async () => {
		const { result, calls } = await visit({ refresher: "rfr_1", card: "a", option: "Call" });
		expect(location(result)).toBe("/refreshers");
		expect(calls).toMatchObject([{ path: `${at}/rfr_1/cards/a`, body: { option: "Call" } }]);
		const off = await visit({ do: "choice" });
		expect(off.calls).toMatchObject([{ body: { off: true } }]);
	});

	it("are one line on My learning, and none for someone sent none", () => {
		const en = pageLanguage("en");
		expect(refreshersLine({ data: [ONE], off: false }, en)).toBe(
			"1 course has questions for you: Safety. About two minutes, not graded.",
		);
		expect(refreshersLine({ data: [{ ...ONE, done: true }], off: false }, en)).toContain("30 days");
		expect(refreshersLine({ data: [], off: true }, en)).toContain("sent none");
		expect(refreshersLine({ data: [], off: false }, en)).toBeNull();
	});
});
