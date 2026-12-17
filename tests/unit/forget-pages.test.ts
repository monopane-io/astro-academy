import { afterEach, describe, expect, it, vi } from "vitest";
import * as monopane from "../../src/lib/monopane";
import { SETTINGS_KEPT_MS, forgetKeptPages } from "../../src/lib/pages";

vi.mock("cloudflare:workers", () => ({ env: {} }));

const TEMPLATE = { template: "academy", preview: false };
const read = (settings: unknown) =>
	vi.spyOn(monopane, "loadTemplateSettings").mockResolvedValue(settings);

describe("forgetting the pages kept from an open academy (#1025)", () => {
	afterEach(() => vi.restoreAllMocks());

	it("empties the cache once every copy has read the closed settings", async () => {
		read({ signIn: { access: "signed_in" } });
		const purge = vi.fn(async () => ({ success: true }));
		const wait = vi.fn(async () => {});
		const answer = await forgetKeptPages(TEMPLATE, { purge }, wait);
		expect(answer.status).toBe(204);
		expect(answer.headers.get("Cache-Control")).toBe("no-store");
		expect(wait).toHaveBeenCalledWith(SETTINGS_KEPT_MS);
		expect(purge).toHaveBeenCalledWith({ purgeEverything: true });
	});

	it("empties nothing for an open academy, a failed read, or one run as its own code", async () => {
		const purge = vi.fn(async () => ({ success: true }));
		const wait = async () => {};
		read({ signIn: { access: "open" } });
		expect((await forgetKeptPages(TEMPLATE, { purge }, wait)).status).toBe(204);
		read(null);
		expect((await forgetKeptPages(TEMPLATE, { purge }, wait)).status).toBe(503);
		const asked = read({ signIn: { access: "signed_in" } });
		asked.mockClear();
		const own = await forgetKeptPages({ template: null, preview: false }, { purge }, wait);
		expect(own.status).toBe(204);
		expect(asked).not.toHaveBeenCalled();
		expect(purge).not.toHaveBeenCalled();
	});

	it("says when it could not empty the cache", async () => {
		vi.spyOn(console, "error").mockImplementation(() => {});
		read({ signIn: { access: "signed_in" } });
		const wait = async () => {};
		expect((await forgetKeptPages(TEMPLATE, undefined, wait)).status).toBe(501);
		const failed = { purge: async () => ({ success: false, errors: ["rate limited"] }) };
		expect((await forgetKeptPages(TEMPLATE, failed, wait)).status).toBe(502);
	});
});
