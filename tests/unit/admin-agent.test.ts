import { afterEach, describe, expect, it, vi } from "vitest";
import { agentPage, answerHtml, linksHere } from "../../src/lib/admin/agent";
import { localTime } from "../../src/lib/local-time";
import { adminPage, location, monopane, refusal } from "./admin-harness";

/** The agent in the admin area (src/lib/admin/agent.ts). */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const MAY = ["project.assistant.ask", "project.assistant_plans.decide"];
const message = {
	id: "asm_1",
	conversationId: "asc_1",
	text: "Who is overdue?",
	answer: "**Kai** is.",
	links: [{ label: "Users", href: "/app/users" }],
	progress: ["Looking at required training"],
	charts: [
		{
			kind: "category",
			title: "Finished, by course",
			label: "Course",
			value: "Finished",
			format: "percent",
			rows: [{ label: "Welcome", value: 0.456 }],
		},
	],
	plan: {
		id: "asp_1",
		state: "proposed",
		steps: [{ line: "Enrol Kai in Welcome", notes: [], state: "pending", error: null }],
		expiresAt: "2026-12-31T09:00:00Z",
	},
	limitReached: false,
};
const answers = {
	"GET /assistant/messages": { conversationId: "asc_1", messages: [message] },
	"GET /assistant/conversations": {
		data: [{ id: "asc_1", title: "Who is overdue?", updatedAt: "2026-12-30T09:00:00Z" }],
	},
	"GET /ai/budget": { monthlyLimit: 5, spent: 1 },
};
const PATH = "/admin/agent";

describe("the agent's page", () => {
	it("is no page for someone Monopane does not let ask", async () => {
		monopane(answers, []);
		expect((await agentPage(adminPage(PATH))).response?.status).toBe(404);
	});

	it("shows the chat as the academy has it", async () => {
		monopane(answers, MAY);
		const { data } = await agentPage(adminPage(`${PATH}?page=/admin/courses/crs_1`));
		expect(data).toMatchObject({ chat: "asc_1", page: "/admin/courses/crs_1", mayDecide: true });
		expect(data).toMatchObject({ off: null, allowance: null });
		expect(data?.exchanges[0]).toMatchObject({
			answer: "<p><strong>Kai</strong> is.</p>",
			links: [{ label: "People", href: "/admin/users" }],
			charts: [{ value: "Finished (%)", rows: [{ label: "Welcome", value: 45.6 }] }],
			plan: { waits: true, state: "Waits for you", until: expect.stringMatching(/Z$/) },
		});
	});

	it("gives when a plan stops waiting in the reader's own time", () => {
		const iso = "2026-12-31T06:31:00Z";
		expect(localTime(iso, "America/Toronto")).toBe("31 December 2026 at 01:31");
		expect(localTime(iso, "Asia/Tokyo")).toBe("31 December 2026 at 15:31");
	});

	it("asks in the chat, from the page they are on, and goes to the answer", async () => {
		const calls = monopane({ ...answers, "POST /assistant/messages": message }, MAY);
		const form = { do: "ask", question: "Who?", chat: "asc_1", page: "/admin/users" };
		const asked = await agentPage(adminPage(PATH, { form }));
		expect(location(asked)).toBe(`${PATH}?chat=asc_1&page=%2Fadmin%2Fusers#agent-latest`);
		expect(calls.find((call) => call.method === "POST")?.body).toEqual({
			text: "Who?",
			conversationId: "asc_1",
			page: "/admin/users",
		});
	});

	it("keeps the question when it is refused, and says who can change that", async () => {
		monopane(
			{
				...answers,
				"GET /ai/budget": { monthlyLimit: 0, spent: 0 },
				"POST /assistant/messages": refusal(409, "AI_BUDGET_REACHED", "No budget"),
			},
			MAY,
		);
		const { data } = await agentPage(adminPage(PATH, { form: { do: "ask", question: "Who?" } }));
		expect(data).toMatchObject({ typed: "Who?", chat: null });
		expect(data?.error).toBeTruthy();
		expect(data?.off).toContain("An owner or admin sets the monthly AI budget");
		expect(data?.off).toContain("AI is off for this site.");
	});

	it("says none is left this month, not that AI is off, once a budget is spent", async () => {
		monopane({ ...answers, "GET /ai/budget": { monthlyLimit: 5, spent: 5 } }, MAY);
		const { data } = await agentPage(adminPage(PATH));
		expect(data?.off).toContain("There is no AI left to answer this month.");
	});

	it("approves and cancels the plan it is given", async () => {
		const calls = monopane(
			{
				...answers,
				"POST /assistant/plans/asp_1/approve": { ...message.plan, state: "done" },
				"DELETE /assistant/plans/asp_1": undefined,
			},
			MAY,
		);
		for (const task of ["approve-plan", "cancel-plan"]) {
			const form = { do: task, plan: "asp_1", chat: "asc_1", version: "2" };
			const done = await agentPage(adminPage(PATH, { form }));
			expect(location(done)).toContain(`${PATH}?chat=asc_1`);
		}
		const [approved, cancelled, ...rest] = calls.filter(({ method }) => method !== "GET");
		// The plan as this page showed it: one changed since in the console is refused.
		expect(approved?.body).toEqual({ version: 2 });
		expect([cancelled?.method, rest]).toEqual(["DELETE", []]);
	});

	it("says which step was written before someone changed the same thing, whatever its title", async () => {
		const said =
			'Step 1 was written before someone changed the course "API tokens". Cancel the plan and ask again';
		const refused = refusal(409, said, "STEP_OUTDATED");
		monopane({ ...answers, "POST /assistant/plans/asp_1/approve": refused }, MAY);
		const form = { do: "approve-plan", plan: "asp_1", chat: "asc_1", version: "0" };
		expect((await agentPage(adminPage(PATH, { form }))).data?.error).toBe(said);
	});

	it("shows what was left out in the console, and leaves a plan with a file to it", async () => {
		const plan = {
			...message.plan,
			version: 1,
			steps: [
				{ ...message.plan.steps[0], leftOut: true },
				{ line: "Draft a course", notes: [], state: "pending", error: null, document: "a.pdf" },
			],
		};
		const shown = { conversationId: "asc_1", messages: [{ ...message, plan }] };
		monopane({ ...answers, "GET /assistant/messages": shown }, MAY);
		const { data } = await agentPage(adminPage(PATH));
		expect(data?.exchanges[0]?.plan).toMatchObject({
			version: 1,
			inConsole: true,
			steps: [{ leftOut: true }, {}],
		});
	});

	it("says why a step failed in plain words, and never to try again", async () => {
		const errorOf = async (error: string) => {
			const steps = [{ ...message.plan.steps[0], state: "failed", error }];
			const messages = [{ ...message, plan: { ...message.plan, state: "failed", steps } }];
			const shown = { conversationId: "asc_1", messages };
			monopane({ ...answers, "GET /assistant/messages": shown }, MAY);
			return (await agentPage(adminPage(PATH))).data?.exchanges[0]?.plan;
		};
		const kept = await errorOf('A course with the address "ladders" already exists');
		expect(kept?.steps[0]?.error).toBe('A course with the address "ladders" already exists');
		expect(kept?.says).toContain("Any steps before it were done");
		const coded = await errorOf('Request validation failed: {"formErrors":[]}');
		expect(coded?.steps[0]?.error).toContain("could not do this step");
		expect(JSON.stringify(coded)).not.toMatch(/try again|formErrors/i);
	});

	it("leaves a plan with a file to the console, and never says a draft still being written is done", async () => {
		const step = {
			line: "Draft a course",
			notes: [],
			state: "pending",
			error: null,
			document: "a.pdf",
		};
		const plan = { ...message.plan, steps: [step] };
		const shows = async (changed: object) => {
			const messages = [{ ...message, plan: { ...plan, ...changed } }];
			monopane(
				{ ...answers, "GET /assistant/messages": { conversationId: "asc_1", messages } },
				MAY,
			);
			return (await agentPage(adminPage(PATH))).data?.exchanges[0]?.plan;
		};
		expect(await shows({})).toMatchObject({ waits: true, inConsole: true });
		// So is a change of the site itself, whose preview is looked at there (#1380).
		const change = { ...step, document: null, change: true, jobId: "job_2" };
		expect(await shows({ steps: [change] })).toMatchObject({ inConsole: true });
		const started = { state: "done", steps: [{ ...step, state: "done", jobId: "job_1" }] };
		expect(await shows(started)).toMatchObject({
			inConsole: false,
			state: "Approved",
			says: "Every step started. The draft is under Courses once it is written.",
		});
	});
});

describe("an answer's links", () => {
	it("open the academy's pages, and never the console's", () => {
		const links = [
			{ label: "Welcome", href: "/app/courses/crs_1" },
			{ label: "Kai", href: "/app/users?q=Kai" },
			{ label: "Insights", href: "/app/insights" },
			{ label: "Insights: required training", href: "/app/insights" },
			{ label: "Webhooks", href: "/app/webhooks" },
			{ label: "A guide", href: "/docs/webhooks.md" },
			{ label: "Elsewhere", href: "https://example.com/app/courses" },
		];
		expect(linksHere(links)).toEqual([
			{ label: "Welcome", href: "/admin/courses/crs_1" },
			{ label: "Kai", href: "/admin/users?q=Kai" },
			{ label: "Reports", href: "/admin/reports" },
			{ label: "Required training", href: "/admin/training" },
		]);
	});
});

describe("an answer's words", () => {
	it("are paragraphs, bold, lists and tables", () => {
		expect(answerHtml("One\ntwo\n\n- a\n- **b**\n\n3. c")).toBe(
			'<p>One\ntwo</p><ul><li>a</li><li><strong>b</strong></li></ul><ol start="3"><li>c</li></ol>',
		);
		const table = answerHtml("| Name | Late |\n|---|---:|\n| Kai \\| Bo | 2 |\n| Ann |");
		expect(table).toContain('<th scope="col">Name</th><th scope="col">Late</th>');
		expect(table).toContain("<td>Kai | Bo</td><td>2</td>");
		expect(table).toContain("<td>Ann</td><td></td>");
	});

	it("never become a link, a picture or HTML", () => {
		const html = answerHtml('<img src=x onerror="go()"> [a](https://b.test)\n\n| <b>x</b> |');
		expect(html).not.toMatch(/<(img|a|b)\b/);
		expect(html).toContain("[a](https://b.test)");
	});
});
