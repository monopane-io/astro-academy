import { beforeEach, describe, expect, it, vi } from "vitest";

const monopane = vi.hoisted(() => ({
	startRolePlay: vi.fn(),
	sendRolePlayMessage: vi.fn(),
	finishRolePlay: vi.fn(),
}));
vi.mock("../../src/lib/monopane", () => monopane);
import { readEvents } from "../../src/lib/event-stream";
import { pageLanguage } from "../../src/lib/i18n";
import { latestOf, rolePlayAction, rolePlayTalk } from "../../src/lib/role-play";

const { t } = pageLanguage("en");
const config = { userRole: "You", goal: "Agree", characterName: "Sam", opening: "Hello." };
const play = {
	id: "rpl_1",
	number: 1,
	status: "open" as const,
	turns: [{ message: "Hi", reply: "What do you want?" }],
	turnsLeft: 3,
	feedback: null,
};

describe("a role-play on the lesson", () => {
	const stage = (latest: Parameters<typeof rolePlayTalk>[1], available = true) =>
		rolePlayTalk(config, latest, available, null, t).stage;

	it("says whose turn it is, and that a finished one stays finished without AI", () => {
		expect(stage(null)).toBe("start");
		expect(stage(play)).toBe("talk");
		expect(stage({ ...play, turnsLeft: 0 })).toBe("over");
		expect(stage(null, false)).toBe("closed");
		expect(stage(play, false)).toBe("closed");
		expect(stage({ ...play, status: "finished" }, false)).toBe("done");
	});

	it("says in the page's own language what the character did not answer", () => {
		const german = pageLanguage("de").t;
		const turns = [
			{ message: "", reply: "Let's leave the role-play here.", kind: "care" as const },
		];
		const talk = rolePlayTalk(config, { ...play, turns }, true, null, german);
		expect(talk.turns[0]?.reply).toBe(german("rolePlay.care"));
	});

	it("shows the open conversation before a later finished one", () => {
		const done = { ...play, id: "rpl_2", status: "finished" as const };
		expect(latestOf({ data: [done, play], available: true })?.id).toBe("rpl_1");
		expect(latestOf({ data: [done], available: true })?.id).toBe("rpl_2");
	});
});

describe("a role-play's forms", () => {
	beforeEach(() => {
		for (const call of Object.values(monopane)) call.mockReset();
	});
	const send = (fields: Record<string, string>, accept = "text/html") => {
		const form = new FormData();
		for (const [name, value] of Object.entries(fields)) form.set(name, value);
		const request = new Request("https://site.test/", {
			method: "POST",
			headers: { Accept: accept },
		});
		return rolePlayAction("enr_1", { id: "act_1", config }, form, "/l#act_1", t, request);
	};

	it("without the script, waits for the answer and sends the page on", async () => {
		monopane.sendRolePlayMessage.mockResolvedValue(null);
		const said = { do: "role-play-say", rolePlayId: "rpl_1", body: " Hi ", language: "de" };
		expect(await send(said)).toEqual({ redirect: "/l#act_1" });
		expect(monopane.sendRolePlayMessage).toHaveBeenCalledWith(
			"enr_1",
			"rpl_1",
			{ message: "Hi", language: "de" },
			false,
		);
	});

	it("from the script, passes the answer on as it is written", async () => {
		const events = 'event: text\ndata: {"text":"Hm"}\n\nevent: message\ndata: {}\n\n';
		monopane.sendRolePlayMessage.mockResolvedValue(new Response(events).body);
		const done = await send(
			{ do: "role-play-say", rolePlayId: "rpl_1", body: "Hi" },
			"text/event-stream",
		);
		if (!("response" in done)) throw new Error("no stream");
		expect(done.response.headers.get("X-Next")).toBe("/l#act_1");
		const seen: unknown[] = [];
		await readEvents(done.response.body as ReadableStream<Uint8Array>, (name, data) =>
			seen.push([name, data]),
		);
		expect(seen).toEqual([
			["text", { text: "Hm" }],
			["message", {}],
		]);
	});

	it("keeps the words of a message that was refused", async () => {
		monopane.sendRolePlayMessage.mockResolvedValue("AI_BUDGET_REACHED");
		expect(await send({ do: "role-play-say", rolePlayId: "rpl_1", body: "Hi" })).toEqual({
			activityId: "act_1",
			error: t("rolePlay.budget"),
			typed: "Hi",
		});
	});

	it("ends it when the feedback cannot be written, and finishes without a conversation", async () => {
		monopane.finishRolePlay.mockResolvedValueOnce("MODEL_UNAVAILABLE").mockResolvedValueOnce(null);
		expect(await send({ do: "role-play-end", rolePlayId: "rpl_1" })).toEqual({
			redirect: "/l#act_1",
		});
		monopane.startRolePlay.mockResolvedValue({ ...play, turns: [] });
		expect(await send({ do: "role-play-skip" })).toEqual({ redirect: "/l#act_1" });
		expect(monopane.finishRolePlay).toHaveBeenLastCalledWith("enr_1", "rpl_1", undefined);
	});
});
