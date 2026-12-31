import { beforeEach, describe, expect, it, vi } from "vitest";

const [conversations, suggest] = vi.hoisted(() => [vi.fn(), vi.fn()]);
vi.mock("../../src/lib/monopane", () => ({
	askTutor: vi.fn(),
	tutorConversations: conversations,
	suggestTutorQuestions: suggest,
}));
import { pageLanguage } from "../../src/lib/i18n";
import { tutorView } from "../../src/lib/tutor";

const { t } = pageLanguage("en");

const talk = (courseId: string | null, lessonId: string | null) => [
	{
		id: "tuc_1",
		messages: [{ id: "tum_1", message: "Q", answer: "A", sources: [], courseId, lessonId }],
	},
];
const here = new URL("https://academy.test/courses/a/lsn_1");
const lesson = { courseId: "crs_a", lessonId: "lsn_1" };

describe("the conversation of the place", () => {
	beforeEach(() => {
		conversations.mockReset();
		suggest.mockReset();
	});

	it("continues one last asked from the same lesson", async () => {
		conversations.mockResolvedValue(talk("crs_a", "lsn_1"));
		const view = await tutorView("usr_1", here, null, lesson, t);
		expect(view?.conversationId).toBe("tuc_1");
		expect(view?.exchanges).toHaveLength(1);
	});

	it("starts a new one on a lesson when the last was asked elsewhere", async () => {
		for (const other of [talk(null, null), talk("crs_b", "lsn_9")]) {
			conversations.mockResolvedValue(other);
			const view = await tutorView("usr_1", here, null, lesson, t);
			expect(view?.conversationId).toBeNull();
			expect(view?.exchanges).toEqual([]);
		}
	});

	it("goes on with the one just had, wherever it was asked, and `new` starts over", async () => {
		conversations.mockResolvedValue(talk(null, null));
		const at = (tutor: string) =>
			tutorView("usr_1", new URL(`${here}?tutor=${tutor}`), null, lesson, t);
		expect((await at("last"))?.conversationId).toBe("tuc_1");
		suggest.mockResolvedValue({ suggestions: ["Why?"], hasText: true });
		expect(await at("new")).toMatchObject({
			conversationId: null,
			panel: { open: true, offers: { suggestions: ["Why?"], hasText: true, error: null } },
		});
	});

	it("is open only when asked for, and never has the lesson wait for suggestions", async () => {
		conversations.mockResolvedValue([]);
		const shown = await tutorView("usr_1", here, null, lesson, t);
		expect(shown?.panel).toEqual({
			open: false,
			openHref: "/courses/a/lsn_1?tutor=open#tutor",
			closeHref: "/courses/a/lsn_1",
			offers: null,
		});
		expect(suggest).not.toHaveBeenCalled();
	});

	it("still offers its questions beside a refusal, which no script asks for again", async () => {
		conversations.mockResolvedValue([]);
		suggest.mockResolvedValue({ suggestions: ["Why?"], hasText: true });
		const problem = { error: "No words", typed: "", words: "" };
		const view = await tutorView("usr_1", here, problem, lesson, t);
		expect(view).toMatchObject({ error: "No words", panel: { offers: { suggestions: ["Why?"] } } });
	});

	it("says so when its budget is spent", async () => {
		conversations.mockResolvedValue([]);
		suggest.mockResolvedValue("AI_BUDGET_REACHED");
		const view = await tutorView("usr_1", new URL(`${here}?tutor=open`), null, lesson, t);
		expect(view?.error).toBe(t("tutor.budgetReached"));
	});

	it("shows on the catalogue only one asked from no lesson", async () => {
		conversations.mockResolvedValue(talk(null, null));
		expect((await tutorView("usr_1", here, null, {}, t))?.conversationId).toBe("tuc_1");
		// A cited answer on the catalogue carries the course of its first source, no lesson.
		conversations.mockResolvedValue(talk("crs_a", null));
		expect((await tutorView("usr_1", here, null, {}, t))?.conversationId).toBe("tuc_1");
		conversations.mockResolvedValue(talk("crs_a", "lsn_1"));
		expect((await tutorView("usr_1", here, null, {}, t))?.conversationId).toBeNull();
	});
});
