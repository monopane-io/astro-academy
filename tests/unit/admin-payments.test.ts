import { describe, expect, it } from "vitest";
import {
	type ApiPayments,
	cameBackNote,
	paymentsView,
	returnAddress,
} from "../../src/lib/admin/payments";
import { unplainWords } from "../../src/lib/admin/plain-words";

/**
 * The Payments page of the admin area (src/lib/admin/payments.ts): where the
 * academy's Stripe account stands, in plain words, for someone who may
 * connect it and for someone who may only look.
 */
const connection = (mode: "live" | "test", status: ApiPayments["live"]["status"]): ApiPayments => ({
	mode,
	live: { status: mode === "live" ? status : "not_connected" },
	test: { status: mode === "test" ? status : "not_connected" },
});

describe("the Payments page", () => {
	it("reads the mode the site sells in: live for real payments, test otherwise", () => {
		const live = paymentsView(connection("live", "ready"), true);
		expect(live).toMatchObject({ live: true, status: "ready", statusLabel: "Ready" });
		expect(live.dashboardUrl).toBe("https://dashboard.stripe.com/");

		const test = paymentsView(connection("test", "pending"), true);
		expect(test).toMatchObject({ live: false, status: "pending", statusLabel: "Not finished" });
		expect(test.dashboardUrl).toBe("https://dashboard.stripe.com/test");
	});

	it("tells someone who may not connect Stripe who can", () => {
		expect(paymentsView(connection("live", "not_connected"), true).explanation).toContain(
			"takes you to Stripe",
		);
		expect(paymentsView(connection("live", "not_connected"), false).explanation).toBe(
			"No Stripe account is connected. An owner or admin of the academy can connect one.",
		);
	});

	it("says every state in plain words", () => {
		for (const mode of ["live", "test"] as const) {
			for (const status of ["not_available", "not_connected", "pending", "ready"] as const) {
				for (const canChange of [true, false]) {
					const view = paymentsView(connection(mode, status), canChange);
					expect(unplainWords(`${view.statusLabel}\n${view.explanation}`)).toEqual([]);
				}
			}
		}
	});

	it("is where Stripe sends the admin back to, without what it added last time", () => {
		expect(returnAddress(new URL("https://learn.acme.test/admin/payments?stripe=return"))).toBe(
			"https://learn.acme.test/admin/payments",
		);
	});

	it("says what coming back from Stripe means", () => {
		expect(cameBackNote("refresh", "pending")).toContain("had run out");
		expect(cameBackNote("return", "ready")).toBe("Stripe is connected and can take payments.");
		expect(cameBackNote("return", "pending")).toContain("has not approved the account yet");
		expect(cameBackNote(null, "ready")).toBeNull();
		expect(cameBackNote("anything", "ready")).toBeNull();
	});
});
