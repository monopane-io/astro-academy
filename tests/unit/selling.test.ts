import { describe, expect, it } from "vitest";
import { formatPrice } from "../../src/lib/format";
import {
	type Offer,
	lmsPeopleViews,
	lmsSaleOf,
	priceView,
	saleFor,
	seatViews,
	seatsCsv,
	teamSaleOf,
	tilePrice,
} from "../../src/lib/selling";

const offer = (fields: Partial<Offer> = {}): Offer => ({
	id: "ofr_1",
	courseId: "crs_1",
	name: "Lifetime access",
	amount: 4900,
	currency: "usd",
	interval: "one_time",
	purchasable: true,
	...fields,
});

describe("a price", () => {
	it("is written in its currency, from the smallest unit", () => {
		expect(formatPrice(4900, "usd")).toBe("$49.00");
		expect(formatPrice(1900, "EUR")).toBe("€19.00");
		expect(formatPrice(5, "gbp")).toBe("£0.05");
		expect(formatPrice(123456, "usd")).toBe("$1,234.56");
	});

	it("is not divided for a currency that has no smaller unit", () => {
		expect(formatPrice(500, "jpy")).toBe("¥500");
		expect(formatPrice(12000, "krw")).toBe("₩12,000");
	});

	it("is divided by a thousand for a three-decimal currency", () => {
		for (const code of ["bhd", "jod", "kwd", "omr", "tnd"]) {
			expect(formatPrice(10000, code).replace(/\s/g, " ")).toBe(`${code.toUpperCase()} 10.000`);
		}
	});

	it("is divided for UGX, which Stripe counts in hundredths", () => {
		expect(formatPrice(500, "ugx").replace(/\s/g, " ")).toBe("UGX 5.00");
	});

	it("still says something for a currency code nobody knows", () => {
		expect(formatPrice(4900, "notacurrency")).toBe("49.00 NOTACURRENCY");
	});

	it("says how often it is paid", () => {
		expect(priceView(offer())).toEqual({
			offerId: "ofr_1",
			name: "Lifetime access",
			price: "$49.00",
			every: "",
		});
		expect(priceView(offer({ interval: "month" })).every).toBe("every month");
		expect(priceView(offer({ interval: "year" })).every).toBe("every year");
	});
});

describe("what a visitor is offered", () => {
	it("is nothing to buy when the course is free to enrol in, or they have it", () => {
		expect(saleFor(false, false, [])).toBeNull();
		expect(saleFor(false, false, [offer()])).toBeNull();
		expect(saleFor(true, true, [offer()])).toBeNull();
	});

	it("is the prices that can be bought now", () => {
		const sale = saleFor(true, false, [
			offer({ id: "a", name: "Yearly", interval: "year" }),
			offer({ id: "b", name: "Not yet", purchasable: false }),
		]);
		expect(sale?.prices.map((price) => price.offerId)).toEqual(["a"]);
	});

	it("is a course not on sale yet, never a free one, when payments are not set up", () => {
		// Stripe is not connected, or not approved yet: every price is there and none can be bought.
		expect(saleFor(true, false, [offer({ purchasable: false })])).toEqual({ prices: [] });
		// The site's key may not read prices: the list comes back empty.
		expect(saleFor(true, false, [])).toEqual({ prices: [] });
	});
});

describe("a course's tile in the catalogue", () => {
	it("shows the price of its one offer, with how often for a subscription", () => {
		expect(tilePrice([offer()])).toBe("$49.00");
		expect(tilePrice([offer({ amount: 900, interval: "month" })])).toBe("$9.00 a month");
		expect(tilePrice([offer({ amount: 1900, currency: "eur", interval: "year" })])).toBe(
			"€19.00 a year",
		);
	});

	it("starts from the lowest price paid once when there are several", () => {
		const offers = [
			offer({ id: "ofr_1", amount: 4900 }),
			offer({ id: "ofr_2", amount: 900, interval: "month" }),
			offer({ id: "ofr_3", amount: 2900 }),
		];
		expect(tilePrice(offers)).toBe("From $29.00");
	});

	it("starts from the lowest subscription when every price is one", () => {
		const offers = [
			offer({ id: "ofr_1", amount: 9000, interval: "year" }),
			offer({ id: "ofr_2", amount: 900, interval: "month" }),
		];
		expect(tilePrice(offers)).toBe("From $9.00 a month");
	});

	it("shows nothing when no price can be bought now", () => {
		expect(tilePrice([])).toBeNull();
		expect(tilePrice([offer({ purchasable: false })])).toBeNull();
		expect(tilePrice([offer({ purchasable: false }), offer({ id: "ofr_2", amount: 2900 })])).toBe(
			"$29.00",
		);
	});
});

describe("seats for an organization's own LMS", () => {
	const lms = (fields: Partial<Offer> = {}) =>
		offer({ id: "ofr_lms", maxSeats: 50, delivery: "lms", ...fields });

	it("are sold at an LMS price on sale, and never as the course here or for a team", () => {
		expect(lmsSaleOf([offer({ maxSeats: 5 })])).toBeNull();
		expect(lmsSaleOf([lms({ purchasable: false })])).toBeNull();
		expect(lmsSaleOf([offer(), lms({ durationDays: 365 })])).toEqual({
			offerId: "ofr_lms",
			price: "$49.00 a seat, for 365 days",
			maxSeats: 50,
		});
		expect(lmsSaleOf([lms()])?.price).toBe("$49.00 a seat");
		expect(teamSaleOf([lms()])).toBeNull();
		expect(tilePrice([lms()])).toBeNull();
		expect(saleFor(true, false, [lms()])).toEqual({ prices: [] });
	});

	it("show each person by the name the LMS gave and how far they are, nothing else", () => {
		expect(
			lmsPeopleViews([
				{ name: "Ada Lovelace", status: "active", progress: { completed: 3, total: 8 } },
				{ name: null, status: "completed", progress: { completed: 8, total: 8 } },
				{ name: "Sam", status: "active", progress: { completed: 0, total: 8 } },
			]),
		).toEqual([
			{ about: "Ada Lovelace: 3 of 8 done", progress: { done: 3, total: 8 } },
			{ about: "Someone: completed", progress: { done: 8, total: 8 } },
			{ about: "Sam: not started", progress: { done: 0, total: 8 } },
		]);
	});
});

describe("seats for a team", () => {
	it("are sold at a one-time price on sale that has seats", () => {
		expect(teamSaleOf([offer()])).toBeNull();
		expect(teamSaleOf([offer({ maxSeats: 5, purchasable: false })])).toBeNull();
		expect(teamSaleOf([offer({ maxSeats: 5, interval: "year" })])).toBeNull();
		expect(teamSaleOf([offer(), offer({ id: "ofr_2", maxSeats: 20, amount: 2900 })])).toEqual({
			offerId: "ofr_2",
			price: "$29.00 a seat",
			maxSeats: 20,
		});
	});

	it("show each seat's state, and only status and progress of who used one, unused first", () => {
		const views = seatViews(
			[
				{ code: "AAAA-1111", used: true, sentTo: null },
				{ code: "BBBB-2222", used: false, sentTo: "sam@acme.com" },
				{ code: "CCCC-3333", used: false, sentTo: null },
				{ code: "DDDD-4444", used: true, sentTo: null },
			],
			[
				{
					code: "AAAA-1111",
					userName: "Ada Lovelace",
					status: "active",
					progress: { completed: 3, total: 8 },
					completedAt: null,
				},
				{
					code: "DDDD-4444",
					userName: null,
					status: "completed",
					progress: { completed: 8, total: 8 },
					completedAt: "2026-12-01T10:00:00.000Z",
				},
			],
			(code) => `https://academy.test/redeem?code=${code}`,
			() => "1 December 2026",
		);
		expect(views.map((view) => [view.code, view.state, view.about])).toEqual([
			["CCCC-3333", "unused", "Not used yet"],
			["BBBB-2222", "sent", "Sent to sam@acme.com"],
			["AAAA-1111", "used", "Ada Lovelace: 3 of 8 done"],
			["DDDD-4444", "used", "Someone: completed on 1 December 2026"],
		]);
		expect(views[2]?.progress).toEqual({ done: 3, total: 8 });
		expect(views[0]?.link).toBe("https://academy.test/redeem?code=CCCC-3333");
	});

	it("download as CSV, a cell a spreadsheet would run kept as text", () => {
		const csv = seatsCsv([
			{
				code: "CCCC-3333",
				link: "https://a.test/redeem?code=CCCC-3333",
				state: "unused",
				about: "Not used yet",
				progress: null,
			},
			{
				code: "AAAA-1111",
				link: "https://a.test/redeem?code=AAAA-1111",
				state: "used",
				about: "=cmd, the boss: not started",
				progress: null,
			},
		]);
		expect(csv).toBe(
			'code,link,state,about\r\nCCCC-3333,https://a.test/redeem?code=CCCC-3333,unused,Not used yet\r\nAAAA-1111,https://a.test/redeem?code=AAAA-1111,used,"\'=cmd, the boss: not started"\r\n',
		);
	});
});
