import { afterEach, describe, expect, it, vi } from "vitest";
import { tutorPage } from "../../src/lib/admin/tutor";
import { adminPage, location, monopane, refusal } from "./admin-harness";

/** What Settings, AI tutor says about the budget, against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const PATH = "/admin/settings/tutor";
const team = (monthlyLimit: number, spent = 0, tutor: object | null = null) => ({
	"GET /tutor-settings": { enabled: true },
	"PUT /tutor-settings": { enabled: true },
	// Included AI never pays for the tutor.
	"GET /ai/budget": { monthlyLimit, spent, tutor, included: { amount: 50, left: 50 } },
});

const open = async (answers: Parameters<typeof monopane>[0], permissions: string[] = []) => {
	monopane(answers, permissions);
	return (await tutorPage(adminPage(PATH))).data;
};

describe("the tutor's budget", () => {
	it.each([
		["its own", team(0, 0, { monthlyLimit: 5, spent: 1 }), "from its own budget", false],
		["the team's", team(10, 1), "from the team's budget. Turning it off", false],
		["none of its own", team(10, 1, { monthlyLimit: 0, spent: 0 }), "has no budget", true],
		["none at all", team(0), "has no budget", true],
		["its own spent", team(10, 0, { monthlyLimit: 5, spent: 5 }), "its budget is spent", true],
		["the team's spent", team(10, 11), "the team's budget is spent", true],
	])("says whether it answers: %s", async (_, answers, said, needed) => {
		for (const permissions of [[], ["project.tutor_settings.manage"]]) {
			const data = await open(answers, permissions);
			expect(data?.budget?.text).toContain(said);
			expect(data?.budget?.needed).toBe(needed);
		}
	});

	it("says nothing while off, or when the budget is refused", async () => {
		expect(
			(await open({ ...team(0), "GET /tutor-settings": { enabled: false } }))?.budget,
		).toBeNull();
		expect(
			(await open({ ...team(0), "GET /ai/budget": () => refusal(403, "No") }))?.budget,
		).toBeNull();
	});

	it.each([
		[0, "Saved: the tutor is on, but it still needs an AI budget"],
		[5, "Saved: the tutor is on while it has an AI budget"],
	])("turned on with %s of its own: %s", async (monthlyLimit, done) => {
		monopane(team(10, 0, { monthlyLimit, spent: 0 }), ["project.tutor_settings.manage"]);
		const saved = await tutorPage(adminPage(PATH, { form: { enabled: "on" } }));
		expect(new URL(location(saved) ?? "", "https://x").searchParams.get("done")).toBe(done);
	});
});
