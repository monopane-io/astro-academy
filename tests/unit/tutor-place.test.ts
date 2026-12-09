import { beforeEach, describe, expect, it, vi } from "vitest";

const conversations = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/monopane", () => ({
	askTutor: vi.fn(),
	tutorConversations: conversations,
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
	beforeEach(() => conversations.mockReset());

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
