import { afterEach, describe, expect, it, vi } from "vitest";
import { agentLearningPage } from "../../src/lib/admin/agent-learning";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/** A course's "Learn with your agent" tab, against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const PATH = "/courses/crs_1/agent-learning";
const READ = "2026-12-31T09:00:00.000Z";
const EXERCISE = {
	id: "aex_1",
	objective: "Design a flow",
	lessonId: "lsn_1",
	fits: true,
	why: "Admins do this",
	kind: "catch_mistake",
	task: "What is wrong?",
	workedCase: "Step 1, with no stand-in",
	goodAnswer: ["Every step needs one", "And a limit"],
	mistake: "no stand-in",
	correction: "Name one",
	lessonVersion: "abc",
	lessonChanged: false,
};
const LEARNING = {
	enabled: false,
	stoppedBy: null,
	live: false,
	draft: { advice: null, exercises: [EXERCISE, { ...EXERCISE, id: "aex_2" }] },
	approvedAt: null,
	changed: true,
	playbook: true,
	playbookLimits: null,
	trialUserId: null,
	use: { connected: 0, exercisesDone: 0, playbooks: 0 },
	updatedAt: READ,
};
const ANSWERS = {
	"GET /courses/crs_1": {
		id: "crs_1",
		title: "Flows",
		slug: "flows",
		status: "draft",
		objectives: ["Design a flow"],
	},
	"GET /courses/crs_1/lessons": list([{ id: "lsn_1", title: "Steps", position: 0 }]),
	[`GET ${PATH}`]: LEARNING,
	[`PATCH ${PATH}`]: LEARNING,
};

const visit = async (answers: Record<string, unknown> = {}, form?: Record<string, string>) => {
	const calls = monopane({ ...ANSWERS, ...answers }, ["project.content.write"]);
	const result = await agentLearningPage(
		adminPage("/admin/courses/crs_1/agent", { params: { courseId: "crs_1" }, form }),
	);
	return { result, data: result.data, sent: calls.filter(({ method }) => method !== "GET") };
};

describe("the Learn with your agent tab", () => {
	it("says what people have, and marks an exercise whose lesson changed", async () => {
		const { data } = await visit();
		expect(data?.state).toBe("Nobody has any exercises yet.");
		expect(data?.toApprove).toBe(true);
		const none = await visit({
			[`GET ${PATH}`]: {
				...LEARNING,
				draft: { advice: null, exercises: [{ ...EXERCISE, fits: false }] },
			},
		});
		expect(none.data?.approval).toBe("There is nothing to approve: none of these exercises fits.");
		expect(data?.exercises[0]).toMatchObject({
			about: "Catch the mistake",
			values: { goodAnswer: "Every step needs one\nAnd a limit" },
		});
		const live = await visit({
			[`GET ${PATH}`]: {
				...LEARNING,
				live: true,
				enabled: true,
				approvedAt: READ,
				draft: { advice: null, exercises: [{ ...EXERCISE, lessonChanged: true }] },
			},
		});
		expect(live.data?.state).toContain("approved on 31 December 2026. A lesson changed since");
		const stopped = await visit({
			[`GET ${PATH}`]: { ...LEARNING, stoppedBy: "required_training" },
		});
		expect(stopped.data?.stopped).toContain("tutor");
	});

	it("saves one exercise beside the others, as they were read", async () => {
		const { result, sent } = await visit(
			{},
			{
				do: "save-exercise",
				id: "aex_1",
				updatedAt: READ,
				objective: "Design a flow",
				fits: "yes",
				kind: "explain",
				lessonId: "lsn_1",
				task: "Explain it",
				workedCase: "left over",
				mistake: "left over",
				goodAnswer: "One\n\n Two ",
			},
		);
		expect(location(result)).toContain("done=Exercise%20saved");
		const { lessonChanged: _, ...other } = EXERCISE;
		expect(sent.map(({ body }) => body)).toEqual([
			{
				expectedUpdatedAt: READ,
				exercises: [
					{
						id: "aex_1",
						objective: "Design a flow",
						lessonId: "lsn_1",
						fits: true,
						why: "",
						kind: "explain",
						task: "Explain it",
						// What its kind has not is dropped.
						workedCase: null,
						goodAnswer: ["One", "Two"],
						mistake: null,
						correction: null,
					},
					{ ...other, id: "aex_2" },
				],
			},
		]);
		const removed = await visit({}, { do: "remove-exercise", id: "aex_1", updatedAt: READ });
		expect(removed.sent[0]?.body).toMatchObject({ exercises: [{ id: "aex_2" }] });
	});

	it("keeps what was typed when it is refused", async () => {
		const { data } = await visit(
			{ [`PATCH ${PATH}`]: refusal(409, "Someone else saved this", "EDIT_CONFLICT") },
			{ do: "save-exercise", id: "aex_2", updatedAt: READ, objective: "Mine", kind: "explain" },
		);
		expect(data?.error).toContain("Someone else saved this");
		expect(data?.exercises.map(({ open }) => open)).toEqual([false, true]);
		expect(data?.exercises[1]?.values).toMatchObject({ objective: "Mine", fits: false });
	});

	it("suggests objectives to change before they are saved", async () => {
		const { data, sent } = await visit(
			{ "POST /courses/crs_1/suggested-objectives": { objectives: ["Write one", "Fix one"] } },
			{ do: "suggest-objectives" },
		);
		expect(data?.suggested).toBe("Write one\nFix one");
		expect(sent).toHaveLength(1);
		const saved = await visit(
			{ "PATCH /courses/crs_1": {} },
			{ do: "save-objectives", objectives: "Write one\n\nFix two" },
		);
		expect(saved.sent[0]?.body).toEqual({ objectives: ["Write one", "Fix two"] });
	});

	it("approves the draft that was read, and says who can turn AI on", async () => {
		const { result, sent } = await visit(
			{ [`POST ${PATH}/approve`]: LEARNING },
			{ do: "approve", updatedAt: READ },
		);
		expect(location(result)).toContain("Approved");
		expect(sent[0]?.body).toEqual({ updatedAt: READ });
		const none = await visit(
			{ [`POST ${PATH}/draft`]: refusal(409, "No AI", "AI_BUDGET_REACHED") },
			{ do: "draft" },
		);
		expect(none.data?.error).toMatch(/monthly AI budget in Settings\.$/);
	});

	it("gives the draft to one person, found by their address", async () => {
		const users = {
			"GET /users": list([
				{ id: "usr_1", externalId: "email:ada@acme.com", email: "ada@acme.com" },
			]),
		};
		const { sent } = await visit(users, { do: "try", person: "ada@acme.com", updatedAt: READ });
		expect(sent[0]?.body).toEqual({ trialUserId: "usr_1", expectedUpdatedAt: READ });
		const nobody = await visit(users, { do: "try", person: "bo@acme.com", updatedAt: READ });
		expect(nobody.data?.errors?.person).toContain("No user has");
		const ended = await visit(users, { do: "try", person: "", updatedAt: READ });
		expect(ended.sent[0]?.body).toMatchObject({ trialUserId: null });
	});
});
