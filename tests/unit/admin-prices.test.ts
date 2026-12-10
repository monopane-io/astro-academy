import { describe, expect, it } from "vitest";
import type { AdminApi } from "../../src/lib/admin/api";
import { AdminRequestFailed } from "../../src/lib/admin/api";
import { unplainWords } from "../../src/lib/admin/plain-words";
import { amountFrom, itemPrices, priceAction, priceRow } from "../../src/lib/admin/prices";
import type { Offer } from "../../src/lib/selling";

/**
 * A course's prices in the admin area (src/lib/admin/prices.ts): an amount
 * as a person types it, a price as the page shows it, and the forms that add
 * and archive one.
 */
const offer: Offer = {
	id: "ofr_abc123def456",
	courseId: "crs_abc123def456",
	name: "Lifetime access",
	amount: 4900,
	currency: "usd",
	interval: "one_time",
	purchasable: true,
};

function form(fields: Record<string, string>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(fields)) data.set(name, value);
	return data;
}

function fakeApi(answers: { payments?: unknown; offers?: Offer[]; fail?: boolean } = {}) {
	const sent: { method: string; path: string; body: unknown }[] = [];
	const api = {
		async get(path: string) {
			if (answers.fail) throw new AdminRequestFailed(503, "Payments are not available");
			if (path === "/payments") return answers.payments ?? { connected: true };
			throw new Error(`unexpected ${path}`);
		},
		async all() {
			return answers.offers ?? [];
		},
		async send(method: string, path: string, body?: unknown) {
			sent.push({ method, path, body });
			return {};
		},
	} as unknown as AdminApi;
	return { api, sent };
}

describe("a course's prices in the admin area", () => {
	it("reads an amount as typed, in the currency's smallest unit", () => {
		expect(amountFrom("49", "usd")).toBe(4900);
		expect(amountFrom("49.00", "usd")).toBe(4900);
		expect(amountFrom("49,5", "eur")).toBe(4950);
		expect(amountFrom("$19.99", "usd")).toBe(1999);
		expect(amountFrom("5000", "jpy")).toBe(5000);
		expect(amountFrom("50.5", "jpy")).toBeNull();
		expect(amountFrom("0", "usd")).toBeNull();
		expect(amountFrom("forty", "usd")).toBeNull();
		expect(amountFrom("1.234", "usd")).toBeNull();
	});

	it("shows a price in plain words", () => {
		const row = priceRow({ ...offer, interval: "month" }, "/admin/courses/crs_abc123def456");
		expect(row).toMatchObject({ price: "$49.00", often: "Every month", onSale: true });
		expect(row.archiveHref).toBe("/admin/courses/crs_abc123def456?archive=ofr_abc123def456#prices");
		expect(unplainWords(`${row.name} ${row.price} ${row.often}`)).toEqual([]);
	});

	it("adds a price on the course, and archives one only once asked", async () => {
		const { api, sent } = fakeApi();
		const added = await priceAction(
			api,
			{ courseId: "crs_1" },
			form({
				do: "add-price",
				name: "Monthly",
				amount: "9.50",
				currency: "eur",
				interval: "month",
			}),
		);
		expect(added).toBe("Price added");
		expect(sent[0]).toEqual({
			method: "POST",
			path: "/offers",
			body: { courseId: "crs_1", name: "Monthly", amount: 950, currency: "eur", interval: "month" },
		});

		expect(
			await priceAction(api, { courseId: "crs_1" }, form({ do: "archive-price", id: "ofr_1" })),
		).toBeNull();
		const archived = await priceAction(
			api,
			{ courseId: "crs_1" },
			form({ do: "archive-price", id: "ofr_1", confirm: "yes" }),
		);
		expect(archived).toContain("Price archived");
		expect(sent[1]).toEqual({
			method: "PATCH",
			path: "/offers/ofr_1",
			body: { status: "archived" },
		});
		expect(await priceAction(api, { courseId: "crs_1" }, form({ do: "add-lesson" }))).toBeNull();
	});

	it("sets the seats for a team on a new price and on an existing one", async () => {
		const { api, sent } = fakeApi();
		const course = { courseId: "crs_1" };
		await priceAction(
			api,
			course,
			form({ do: "add-price", name: "A", amount: "5", currency: "usd", maxSeats: "20" }),
		);
		expect(sent[0].body).toMatchObject({ maxSeats: 20 });
		await priceAction(api, course, form({ do: "set-seats", id: "ofr_1", maxSeats: "" }));
		expect(sent[1]).toEqual({ method: "PATCH", path: "/offers/ofr_1", body: { maxSeats: null } });
		for (const typed of ["0", "1001", "x"]) {
			await expect(
				priceAction(api, course, form({ do: "set-seats", id: "ofr_1", maxSeats: typed })),
			).rejects.toThrow();
		}
		await expect(
			priceAction(
				api,
				course,
				form({
					do: "add-price",
					name: "M",
					amount: "5",
					currency: "usd",
					interval: "month",
					maxSeats: "3",
				}),
			),
		).rejects.toThrow("paid once");
		expect(sent).toHaveLength(2);
	});

	it("adds a price for an organization's own LMS: seats required, once, days optional", async () => {
		const { api, sent } = fakeApi();
		const course = { courseId: "crs_1" };
		const base = { do: "add-price", name: "L", amount: "5", currency: "usd", delivery: "lms" };
		await priceAction(
			api,
			course,
			form({ ...base, interval: "month", maxSeats: "20", durationDays: "365" }),
		);
		expect(sent[0].body).toMatchObject({
			interval: "one_time",
			maxSeats: 20,
			delivery: "lms",
			durationDays: 365,
		});
		await expect(priceAction(api, course, form(base))).rejects.toThrow("needs its seats");
		await expect(
			priceAction(api, course, form({ ...base, maxSeats: "5", durationDays: "0" })),
		).rejects.toThrow("days");
		expect(sent).toHaveLength(1);
	});

	it("adds a price on a learning path, sold with its courses", async () => {
		const { api, sent } = fakeApi();
		await priceAction(
			api,
			{ pathId: "pth_1" },
			form({ do: "add-price", name: "The whole path", amount: "99", currency: "usd" }),
		);
		expect(sent[0]?.body).toMatchObject({ pathId: "pth_1", amount: 9900 });
		expect(sent[0]?.body).not.toHaveProperty("courseId");
		const archived = await priceAction(
			api,
			{ pathId: "pth_1" },
			form({ do: "archive-price", id: "ofr_1", confirm: "yes" }),
		);
		expect(archived).toBe("Price archived. Whoever bought it keeps the path.");
	});

	it("refuses an amount or currency it cannot read, in plain words", async () => {
		const { api, sent } = fakeApi();
		await expect(
			priceAction(
				api,
				{ courseId: "crs_1" },
				form({ do: "add-price", name: "A", amount: "lots", currency: "usd" }),
			),
		).rejects.toThrow("Type the amount as a number");
		await expect(
			priceAction(
				api,
				{ courseId: "crs_1" },
				form({ do: "add-price", name: "A", amount: "5", currency: "xyz" }),
			),
		).rejects.toThrow("Choose a currency");
		expect(sent).toEqual([]);
	});

	it("says why Monopane would not take an amount", async () => {
		const { api } = fakeApi();
		const message = "The smallest price Stripe charges in USD is 0.50";
		api.send = async () => {
			throw new AdminRequestFailed(422, "Check what you typed.", [{ field: "amount", message }]);
		};
		await expect(
			priceAction(
				api,
				{ courseId: "crs_1" },
				form({ do: "add-price", name: "A", amount: "0.10", currency: "usd" }),
			),
		).rejects.toThrow(message);
		expect(unplainWords(message)).toEqual([]);
	});

	it("shows the prices only while Stripe is connected, and opens without them otherwise", async () => {
		const here = new URL("https://academy.test/admin/courses/crs_1?archive=ofr_abc123def456");
		const shown = await itemPrices(
			fakeApi({ offers: [offer] }).api,
			{ courseId: "crs_1" },
			true,
			here,
		);
		expect(shown.connected).toBe(true);
		expect(shown.prices).toHaveLength(1);
		expect(shown.archiving?.name).toBe("Lifetime access");

		const off = await itemPrices(
			fakeApi({ payments: { connected: false } }).api,
			{ courseId: "crs_1" },
			true,
			here,
		);
		expect(off).toMatchObject({ connected: false, prices: [], paymentsHref: "/admin/payments" });
		const failing = await itemPrices(
			fakeApi({ fail: true }).api,
			{ courseId: "crs_1" },
			true,
			here,
		);
		expect(failing.connected).toBe(false);
	});
});

describe("an amount that only looks like a number", () => {
	it("is refused, not read as a larger one", () => {
		expect(amountFrom(".50", "usd")).toBeNull();
		expect(amountFrom(".5", "usd")).toBeNull();
		expect(amountFrom("-5", "usd")).toBeNull();
		// A currency sign in front is still left out.
		expect(amountFrom("$49.50", "usd")).toBe(4950);
	});
});
