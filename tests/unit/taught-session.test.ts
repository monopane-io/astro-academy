import { beforeEach, describe, expect, it, vi } from "vitest";

const monopane = vi.hoisted(() => ({
	startTaughtSession: vi.fn(),
	sendTaughtSessionMessage: vi.fn(),
	finishTaughtSession: vi.fn(),
}));
vi.mock("../../src/lib/monopane", () => monopane);
import type { AdminApi } from "../../src/lib/admin/api";
import { AdminRequestFailed } from "../../src/lib/admin/api";
import {
	changesText,
	sectionFacts,
	sessionSettings,
	trySession,
} from "../../src/lib/admin/session-outline";
import { pageLanguage } from "../../src/lib/i18n";
import { sessionAction, sessionTalk } from "../../src/lib/taught-session";

const { t } = pageLanguage("en");
const outline = [
	{ id: "s1", title: "Who may refund", goals: ["Know the limit"], sources: ["lsn_1"] },
	{ id: "s2", title: "How", goals: ["Give one"], sources: [] },
];
const turn = (section: string, more = {}) => ({
	section,
	message: "",
	answer: "Up to $100 [1].",
	sources: [{ title: "Limits", courseTitle: "Refunds", courseSlug: "refunds", lessonId: "lsn_1" }],
	...more,
});
const session = {
	id: "tse_1",
	status: "open" as "open" | "finished",
	turns: [turn("s1")],
	covered: [] as string[],
	section: "s1" as string | null,
};
const form = (fields: Record<string, string>) => {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.set(name, value);
	return data;
};

describe("a taught session on its page", () => {
	const talk = (latest: typeof session | null, available = true) =>
		sessionTalk({ outline }, latest, available, null, t);

	it("says what comes next: the first question, the section, the one after it, or that it is over", () => {
		expect(talk(null)).toMatchObject({ stage: "start", at: -1, next: null });
		expect(talk(session)).toMatchObject({ stage: "talk", at: 0, next: { id: "s1" } });
		const covered = { ...session, covered: ["s1"], section: "s2" };
		expect(talk(covered)).toMatchObject({ stage: "next", at: 0, next: { title: "How" } });
		// Started, and the tutor did not answer: the first section can still be opened.
		expect(talk({ ...session, turns: [] })).toMatchObject({ stage: "next", at: -1 });
		expect(talk({ ...session, status: "finished", section: null }, false).stage).toBe("done");
		expect(talk(session, false).stage).toBe("closed");
	});

	it("links a source only where the person can read it, and says our own words in their language", () => {
		const turns = [
			turn("s1"),
			turn("s1", { kind: "open_quiz", sources: [] }),
			turn("s2", { sources: [{ title: "Plan.pdf", courseSlug: null, lessonId: null }] }),
		];
		const german = pageLanguage("de").t;
		const { sections } = sessionTalk({ outline }, { ...session, turns }, true, null, german);
		expect(sections[0]?.turns[0]?.sources).toEqual([
			{ title: "Limits", href: "/courses/refunds/lsn_1" },
		]);
		expect(sections[0]?.turns[1]?.answer).toBe(german("session.openQuiz"));
		expect(sections[1]?.turns[0]?.sources).toEqual([{ title: "Plan.pdf", href: null }]);
	});
});

describe("its forms", () => {
	beforeEach(() => {
		for (const call of Object.values(monopane)) call.mockReset();
	});
	const send = (fields: Record<string, string>, accept = "text/html") => {
		const request = new Request("https://site.test/", {
			method: "POST",
			headers: { Accept: accept },
		});
		return sessionAction("enr_1", "act_1", form(fields), "/s", t, request);
	};

	it("starts with what the person knows, and opens the first section", async () => {
		monopane.startTaughtSession.mockResolvedValue({ ...session, turns: [] });
		monopane.sendTaughtSessionMessage.mockResolvedValue(null);
		expect(await send({ do: "session-start", known: "some" })).toEqual({ redirect: "/s" });
		expect(monopane.startTaughtSession).toHaveBeenCalledWith("enr_1", "act_1", "some");
		const said = { message: undefined, language: undefined };
		expect(monopane.sendTaughtSessionMessage).toHaveBeenCalledWith("enr_1", "tse_1", said, false);
		// One under way in another window is shown where it is.
		monopane.startTaughtSession.mockResolvedValue(session);
		expect(await send({ do: "session-start" })).toEqual({ redirect: "/s" });
		expect(monopane.sendTaughtSessionMessage).toHaveBeenCalledTimes(1);
	});

	it("sends what was tapped over what is in the box, and streams to the script", async () => {
		monopane.sendTaughtSessionMessage.mockResolvedValue(new Response("x").body);
		const fields = { do: "session-say", sessionId: "tse_1", say: "An example", body: "half a" };
		const done = await send(fields, "text/event-stream");
		if (!("response" in done)) throw new Error("no stream");
		expect(done.response.headers.get("X-Next")).toBe("/s");
		expect(monopane.sendTaughtSessionMessage.mock.calls[0]?.[2].message).toBe("An example");
	});

	it("keeps the words of a refused message, and sends no empty one", async () => {
		monopane.sendTaughtSessionMessage.mockResolvedValue("AI_BUDGET_REACHED");
		const said = { do: "session-say", sessionId: "tse_1", body: "Why?" };
		expect(await send(said)).toEqual({ error: t("session.budget"), typed: "Why?" });
		expect(await send({ ...said, body: " " })).toMatchObject({ error: t("rolePlay.writeFirst") });
		expect(monopane.sendTaughtSessionMessage).toHaveBeenCalledTimes(1);
	});

	it("finishes without the tutor", async () => {
		monopane.startTaughtSession.mockResolvedValue({ ...session, turns: [] });
		monopane.finishTaughtSession.mockResolvedValue(null);
		expect(await send({ do: "session-skip" })).toEqual({ redirect: "/s" });
		expect(monopane.finishTaughtSession).toHaveBeenCalledWith("enr_1", "tse_1");
	});
});

describe("its author's pages", () => {
	it("saves the sources ticked, and who may be quoted them, with the outline as it was", () => {
		const data = form({ subject: "Refunds", level: "advanced", minutes: "20", sources: "crs_1" });
		data.append("sources", "crs_2");
		data.append("forEveryone", "crs_2");
		// Left ticked under a course that is no longer one.
		data.append("forEveryone", "crs_3");
		expect(sessionSettings(data, { outline })).toEqual({
			subject: "Refunds",
			level: "advanced",
			minutes: 20,
			sources: [
				{ id: "crs_1", forEveryone: false },
				{ id: "crs_2", forEveryone: true },
			],
			outline,
		});
	});

	it("carries a try from step to step, and keeps the place of a refused one", async () => {
		const answer = { turns: [turn("s1")], covered: [], section: "s1" };
		const post = vi.fn().mockResolvedValue(answer);
		const api = { send: post } as unknown as AdminApi;
		const first = await trySession(api, "act_1", form({ do: "session-start", known: "well" }));
		expect(first?.latest).toMatchObject({ status: "open", section: "s1" });
		post.mockRejectedValue(new AdminRequestFailed(502, "No", [], "MODEL_UNAVAILABLE"));
		const again = form({ do: "session-say", body: "Hm", ...first?.carried });
		const second = await trySession(api, "act_1", again);
		expect(post.mock.calls[1]?.[2]).toMatchObject({ known: "well", turns: answer.turns });
		expect(second).toMatchObject({
			latest: { turns: answer.turns, section: "s1" },
			problem: { code: "MODEL_UNAVAILABLE", typed: "Hm" },
		});
		expect(await trySession(api, "act_1", form({ do: "save-activity" }))).toBeNull();
	});

	it("says what changed, and where people stop", () => {
		const review = {
			tried: true,
			triedAt: null,
			changes: [
				{ title: "Limits", change: "changed" as const },
				{ title: "Old", change: "removed" as const },
			],
			sections: [{ id: "s1", open: true, reached: 12, covered: 5 }],
		};
		expect(changesText(review)).toContain("“Limits” has changed, “Old” is gone");
		expect(changesText({ ...review, changes: [] })).toBeNull();
		const parts = [{ id: "lsn_1", title: "Limits" }];
		const [first, second] = outline as [(typeof outline)[0], (typeof outline)[0]];
		expect(sectionFacts(first, parts, review)).toBe("From Limits, reached 12 times, covered 5");
		expect(sectionFacts(second, parts, review)).toBe("Nothing to teach from yet");
		const draft = { ...review, sections: [{ id: "s1", open: false, reached: 0, covered: 0 }] };
		expect(sectionFacts(first, parts, draft)).toBe(
			"From Limits, passed over until it and its course are published",
		);
	});
});
