import { describe, expect, it, vi } from "vitest";
import * as monopane from "../../src/lib/monopane";
import { playbookView } from "../../src/lib/playbook";

/** What a person may do next with their playbook (#1400), against a stand-in Monopane. */

vi.mock("../../src/lib/monopane", () => ({
	playbookOf: vi.fn(),
	savePlaybook: vi.fn(),
	approvePlaybook: vi.fn(),
}));

const SAVED: monopane.Playbook = {
	state: "open",
	limits: null,
	starter: null,
	body: "First this.\nThen that.",
	findings: [],
	approvedAt: null,
	approvedBody: null,
	courseChanged: false,
	updatedAt: "2026-12-31T09:00:00.000Z",
};
const locals = { t: (key: string) => key } as unknown as App.Locals;

const see = (saved: Partial<monopane.Playbook>, form?: Record<string, string>) => {
	vi.mocked(monopane.playbookOf).mockResolvedValue({ ...SAVED, ...saved });
	const sent = form && new FormData();
	for (const [name, value] of Object.entries(form ?? {})) sent?.append(name, value);
	return playbookView(locals, "enr_1", sent ?? null, null);
};
const finding = (kind: "disagrees" | "planted_mistake") => [
	{ kind, quote: "Then that.", course: null, why: "" },
];

describe("a playbook's page", () => {
	it("offers to approve only what was checked and has nothing left to change", async () => {
		expect(await see({})).toMatchObject({ ready: SAVED.updatedAt, pending: false });
		expect(await see({ findings: null })).toMatchObject({ ready: null });
		expect(await see({ findings: finding("planted_mistake") })).toMatchObject({ ready: null });
		expect(await see({ findings: finding("disagrees") })).toMatchObject({ ready: SAVED.updatedAt });
		const approved = { approvedAt: SAVED.updatedAt, approvedBody: SAVED.body };
		expect(await see(approved)).toMatchObject({ ready: null, pending: false });
		expect(await see({ ...approved, courseChanged: true })).toMatchObject({
			ready: SAVED.updatedAt,
			pending: false,
		});
		expect(await see({ ...approved, body: "Else" })).toMatchObject({ pending: true });
		expect(await see({ state: "not_open" })).toBeNull();
	});

	it("checks words changed since the check, whatever button was pressed", async () => {
		vi.mocked(monopane.approvePlaybook).mockResolvedValue(null);
		vi.mocked(monopane.savePlaybook).mockResolvedValue(null);
		// As a browser sends it: the same words, with its own line ends.
		expect(await see({}, { do: "approve", body: "First this.\r\nThen that." })).toBe("approved");
		expect(monopane.approvePlaybook).toHaveBeenCalledWith("enr_1", SAVED.updatedAt);
		expect(await see({}, { do: "approve", body: "Something else" })).toBe("saved");
		expect(monopane.savePlaybook).toHaveBeenCalledWith("enr_1", "Something else");
	});

	it("keeps what was typed in the box when it is refused", async () => {
		vi.mocked(monopane.savePlaybook).mockResolvedValue("TOO_MANY_CHECKS");
		expect(await see({}, { do: "check", body: "New words" })).toMatchObject({
			text: "New words",
			error: "playbook.tooMany",
			ready: null,
		});
		// The course switched off meanwhile: nothing was kept, and the page does not say it was.
		vi.mocked(monopane.savePlaybook).mockResolvedValue("PLAYBOOK_NOT_OPEN");
		expect(await see({ state: "off" }, { do: "check", body: "New words" })).toMatchObject({
			writes: true,
			text: "New words",
			error: "playbook.notSaved",
		});
		const approved = { approvedAt: SAVED.updatedAt, approvedBody: SAVED.body };
		expect(await see({ state: "off", ...approved })).toMatchObject({ writes: false, ready: null });
	});
});
