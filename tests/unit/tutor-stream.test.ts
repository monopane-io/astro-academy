import { beforeEach, describe, expect, it, vi } from "vitest";

const askTutor = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/monopane", () => ({
	askTutor,
	suggestTutorQuestions: vi.fn(),
	tutorConversations: vi.fn(),
}));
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
		expect(done).toEqual({
			error: t("tutor.budgetReached"),
			typed: "Why is the sky blue?",
			words: "",
		});
	});

	describe("beside a lesson", () => {
		const place = { courseId: "crs_a", lessonId: "lsn_1" };
		const lesson = new URL("https://academy.test/courses/a/lsn_1");
		const send = (fields: Record<string, string>) => {
			const body = new FormData();
			for (const [name, value] of Object.entries(fields)) body.set(name, value);
			askTutor.mockResolvedValue(null);
			return tutorAction("usr_1", body, lesson, place, t, asked());
		};
		const about = { courseId: "crs_a", lessonId: "lsn_1" };

		it("asks about the lesson, or the courses once the pill is off", async () => {
			expect(await send({ body: "Why?", about: "lesson" })).toEqual({
				redirect: "/courses/a/lsn_1?tutor=last#tutor",
			});
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", { message: "Why?", ...about }, false);
			await send({ body: "Why?" });
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", { message: "Why?" }, false);
		});

		it("sends what was tapped, not what is still being written", async () => {
			const writing = { body: "Half a", selection: "words" };
			await send({ ...writing, help: "quiz" });
			const quiz = { message: "Quiz me", help: "quiz", ...about };
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", quiz, false);
			// The pill off changes nothing: the choices are this lesson's quiz.
			await send({ ...writing, say: "A) Blue" });
			const choice = { message: "A) Blue", ...about };
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", choice, false);
		});

		it("sends the words of the lesson to explain or to ask about, and asks for them", async () => {
			await send({ help: "explain", selection: " a join " });
			const explain = { message: "Explain this", help: "explain", selection: "a join", ...about };
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", explain, false);
			await send({ body: "Why?", selection: "a join" });
			const question = { message: "Why?", selection: "a join", ...about };
			expect(askTutor).toHaveBeenLastCalledWith("usr_1", question, false);
			askTutor.mockClear();
			expect(await send({ help: "explain" })).toMatchObject({ error: t("tutor.chooseWords") });
			expect(askTutor).not.toHaveBeenCalled();
		});
	});
});
