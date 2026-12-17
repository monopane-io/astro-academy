import { afterEach, describe, expect, it, vi } from "vitest";
import { writingStylePage } from "../../src/lib/admin/writing-style";
import { adminPage, location, monopane } from "./admin-harness";

/** Settings, Writing style (src/lib/admin/writing-style.ts): the project's writingInstructions. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const PERMISSION = "project.writing_instructions.manage";
const project = (writingInstructions: string | null) => ({
	id: "prj_test",
	writingInstructions,
	permissions: [PERMISSION],
});

describe("the writing style page", () => {
	it("is prefilled from the project", async () => {
		monopane({ "GET ": project("Warm, plain.") }, [PERMISSION]);
		const { data } = await writingStylePage(adminPage("/admin/settings/writing-style"));
		expect(data).toMatchObject({ canChange: true, value: "Warm, plain." });
	});

	it("saves what is typed, with line breaks as \\n, using updateProject", async () => {
		const calls = monopane({ "GET ": project(null), "PATCH ": project("Be\nbrief.") }, [
			PERMISSION,
		]);
		const result = await writingStylePage(
			adminPage("/admin/settings/writing-style", { form: { writingInstructions: "Be\r\nbrief." } }),
		);
		expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
			writingInstructions: "Be\nbrief.",
		});
		expect(location(result)).toContain("/admin/settings/writing-style");
	});

	it("saves null when it is cleared", async () => {
		const calls = monopane({ "GET ": project("Old."), "PATCH ": project(null) }, [PERMISSION]);
		await writingStylePage(
			adminPage("/admin/settings/writing-style", { form: { writingInstructions: "  \n" } }),
		);
		expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({
			writingInstructions: null,
		});
	});

	it("does not offer the field, and sends nothing, to someone without the writing-instructions permission", async () => {
		const calls = monopane({
			"GET ": { id: "prj_test", writingInstructions: "x", permissions: [] },
		});
		const { data } = await writingStylePage(
			adminPage("/admin/settings/writing-style", { form: { writingInstructions: "Hijack" } }),
		);
		expect(data?.canChange).toBe(false);
		expect(calls.some((call) => call.method === "PATCH")).toBe(false);
	});
});
