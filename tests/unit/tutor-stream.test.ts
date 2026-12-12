import { beforeEach, describe, expect, it, vi } from "vitest";

const askTutor = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/monopane", () => ({ askTutor, tutorConversations: vi.fn() }));
import { pageLanguage } from "../../src/lib/i18n";
import { tutorAction } from "../../src/lib/tutor";

const { t } = pageLanguage("en");
const here = new URL("https://academy.test/?q=sky&tutor=new&notice=x");
const form = () => {
	const form = new FormData();
	form.set("do", "tutor-ask");
	form.set("body", "Why is the sky blue?");
	return form;
};
const asked = (accept?: string) =>
	new Request(here, { method: "POST", headers: accept ? { Accept: accept } : {} });

describe("a question to the tutor", () => {
	beforeEach(() => askTutor.mockReset());

	it("without the script, waits for the answer and sends the page on", async () => {
		askTutor.mockResolvedValue(null);
		const done = await tutorAction("usr_1", form(), here, {}, t, asked());
		expect(done).toEqual({ redirect: "/?q=sky#tutor" });
		expect(askTutor).toHaveBeenCalledWith("usr_1", { message: "Why is the sky blue?" }, false);
	});

	it("from the script, passes Monopane's stream on, with where to go once answered", async () => {
		const events = 'event: text\ndata: {"text":"Light"}\n\n';
		askTutor.mockResolvedValue(new Response(events).body);
		const done = await tutorAction("usr_1", form(), here, {}, t, asked("text/event-stream"));
		expect(askTutor).toHaveBeenCalledWith("usr_1", { message: "Why is the sky blue?" }, true);
		if (!("response" in done)) throw new Error("no stream");
		expect(done.response.headers.get("Content-Type")).toBe("text/event-stream; charset=utf-8");
		expect(done.response.headers.get("X-Tutor-Next")).toBe("/?q=sky#tutor");
		expect(await done.response.text()).toBe(events);
	});

	it("from the script, a refusal is the page's, with the words kept", async () => {
		askTutor.mockResolvedValue("AI_BUDGET_REACHED");
		const done = await tutorAction("usr_1", form(), here, {}, t, asked("text/event-stream"));
		expect(done).toEqual({ error: t("tutor.budgetReached"), typed: "Why is the sky blue?" });
	});
});
