import { afterEach, describe, expect, it, vi } from "vitest";
import { WHO_SETS_AI_BUDGET, aiBudgetLink, aiBudgetPage } from "../../src/lib/admin/ai-budget";
import { approvalPage } from "../../src/lib/admin/approval";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/** Settings, AI budget and Approval (src/lib/admin/ai-budget.ts and approval.ts). */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const BUDGET = "/admin/settings/ai-budget";
const APPROVAL = "/admin/settings/approval";
const answers = {
	"GET /ai/budget": {
		monthlyLimit: 25,
		month: "2026-12",
		spent: 1.5,
		tutor: { monthlyLimit: 5, spent: 0.004 },
	},
	"GET /ai/usage": {
		lines: [
			{ feature: "drafting", model: "a", cost: 1 },
			{ feature: "drafting", model: "b", cost: 0.5 },
			{ feature: "tutor", model: "b", cost: 0.004 },
		],
	},
	"PUT /ai/budget": {},
};
const MAY_SET = ["project.ai.manage"];
const setBudget = (monthlyLimit: string, tutorMonthlyLimit = "5") =>
	aiBudgetPage(adminPage(BUDGET, { form: { monthlyLimit, tutorMonthlyLimit } }));

describe("the AI budget page", () => {
	it("shows the budget and what each feature spent, its models added up", async () => {
		monopane(answers, MAY_SET);
		const { data } = await aiBudgetPage(adminPage(BUDGET));
		expect(data).toMatchObject({
			canChange: true,
			value: "25.00",
			budget: "$25.00 a month",
			tutorValue: "5.00",
			tutorBudget: "$5.00 a month",
			shared: false,
			spent:
				"Spent in December 2026: $1.50 by your team's features, less than $0.01 by the tutor and role-plays",
			includedColumn: false,
			features: [
				{ name: "Drafting courses", included: "", cost: "$1.50" },
				{ name: "Tutor", included: "", cost: "Less than $0.01" },
			],
		});
	});

	it("says what is left of the included AI, and keeps it out of what the budget paid", async () => {
		const included = { amount: 10, left: 4 };
		const lines = [
			{ feature: "drafting", model: "a", cost: 6, included: true },
			{ feature: "tutor", model: "a", cost: 1, included: false },
		];
		monopane(
			{
				...answers,
				"GET /ai/budget": { monthlyLimit: 0, month: "2026-12", spent: 1, included },
				"GET /ai/usage": { lines },
			},
			MAY_SET,
		);
		const { data } = await aiBudgetPage(adminPage(BUDGET));
		expect(data).toMatchObject({
			budget: "None",
			included: expect.stringContaining("$4.00 of the $10.00 of AI included"),
			includedColumn: true,
			features: [
				{ name: "Drafting courses", included: "$6.00", cost: "" },
				{ name: "Tutor", included: "", cost: "$1.00" },
			],
		});
	});

	it("adds up apart what included AI and the budget paid for one feature", async () => {
		const lines = [
			{ feature: "drafting", model: "a", cost: 2, included: true },
			{ feature: "drafting", model: "b", cost: 3, included: true },
			{ feature: "drafting", model: "a", cost: 0.25, included: false },
		];
		// No included AI left on the plan, but a line of the month was paid by it.
		monopane({ ...answers, "GET /ai/usage": { lines } }, MAY_SET);
		expect((await aiBudgetPage(adminPage(BUDGET))).data).toMatchObject({
			includedColumn: true,
			features: [{ name: "Drafting courses", included: "$5.00", cost: "$0.25" }],
		});
	});

	it("saves an amount, and never takes an empty box for $0", async () => {
		const calls = monopane(answers, MAY_SET);
		expect(location(await setBudget("12.50"))).toContain(BUDGET);
		const empty = await setBudget(" ");
		expect(empty.data?.errors.monthlyLimit).toContain("Type an amount");
		const sent = calls.filter((call) => call.method === "PUT").map((call) => call.body);
		expect(sent).toEqual([{ monthlyLimit: 12.5, tutorMonthlyLimit: 5 }]);
		expect((await setBudget("5", " ")).data?.errors.tutorMonthlyLimit).toContain("Type an amount");
	});

	it("leaves a tutor that uses the team's budget so, until one is typed", async () => {
		const shared = { monthlyLimit: 25, month: "2026-12", spent: 2, tutor: null };
		const calls = monopane({ ...answers, "GET /ai/budget": shared }, MAY_SET);
		expect((await aiBudgetPage(adminPage(BUDGET))).data).toMatchObject({
			tutorValue: "",
			shared: true,
			spent: "$2.00 spent in December 2026",
		});
		expect(location(await setBudget("30", ""))).toContain(BUDGET);
		const sent = calls.filter((call) => call.method === "PUT").map((call) => call.body);
		expect(sent).toEqual([{ monthlyLimit: 30 }]);
	});

	it("says why Monopane refused, with what was typed", async () => {
		const plan = "AI features need the Pro plan or higher; this organization is on Starter.";
		monopane({ ...answers, "PUT /ai/budget": refusal(402, plan) }, MAY_SET);
		expect((await setBudget("5")).data).toMatchObject({ error: plan, value: "5" });
	});

	it("sends nothing for someone who may not change it, who reads it", async () => {
		const calls = monopane(answers);
		const { data } = await setBudget("5");
		expect(data).toMatchObject({ canChange: false, budget: "$25.00 a month" });
		expect(calls.some((call) => call.method === "PUT")).toBe(false);
	});

	it("is linked from a sentence that says who sets it, and no other", () => {
		expect(aiBudgetLink(`AI is off. ${WHO_SETS_AI_BUDGET}`)?.href).toBe(BUDGET);
		expect(aiBudgetLink("That is too large.")).toBeUndefined();
		expect(aiBudgetLink(undefined)).toBeUndefined();
	});
});

describe("the approval page", () => {
	const project = (permissions: string[]) => ({
		"GET ": { id: "prj_test", contentApproval: true, permissions },
		"PATCH ": {},
	});

	it("turns approval on and off, sending that field alone", async () => {
		const calls = monopane(project(["project.content_approval.manage"]));
		expect((await approvalPage(adminPage(APPROVAL))).data).toMatchObject({
			canChange: true,
			enabled: true,
		});
		await approvalPage(adminPage(APPROVAL, { form: { enabled: "on" } }));
		await approvalPage(adminPage(APPROVAL, { form: {} }));
		const sent = calls.filter((call) => call.method === "PATCH").map((call) => call.body);
		expect(sent).toEqual([{ contentApproval: true }, { contentApproval: false }]);
	});

	it.each([
		["how many parts wait while it is off", false, "in_review", 2],
		["nothing while nothing waits", false, "published", 0],
		["nothing while it is on", true, "in_review", 0],
	])("says %s", async (_, contentApproval, status, waiting) => {
		const part = { id: "x_1", courseId: "crs_1", title: "Alarms", status, updatedAt: "" };
		const items = status === "in_review" ? [part] : [];
		monopane({
			"GET ": { id: "prj_test", contentApproval, permissions: [] },
			"GET /courses": list([{ ...part, id: "crs_1" }]),
			"GET /modules": list([]),
			"GET /lessons": list(items),
			"GET /activities": list([]),
			"GET /paths": list([]),
		});
		expect((await approvalPage(adminPage(APPROVAL))).data?.waiting).toBe(waiting);
	});

	it("still shows the switch when a list of what waits fails", async () => {
		monopane({
			"GET ": { id: "prj_test", contentApproval: false, permissions: [] },
			"GET /lessons": refusal(500, "Down"),
		});
		expect((await approvalPage(adminPage(APPROVAL))).data).toMatchObject({ waiting: 0 });
	});

	it("sends nothing for someone who may approve and not change the setting", async () => {
		const calls = monopane(project(["project.content.publish"]));
		const { data } = await approvalPage(adminPage(APPROVAL, { form: {} }));
		expect(data).toMatchObject({ canChange: false, enabled: true });
		expect(calls.some((call) => call.method === "PATCH")).toBe(false);
	});
});
