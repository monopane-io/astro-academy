/**
 * What a course page says about buying the course. No imports that need a
 * Worker, so it can be tested anywhere.
 */
import { formatPrice } from "./format";

/** A price on a course, as Monopane gives it. */
export interface Offer {
	id: string;
	courseId: string;
	/** What the price is for: "Lifetime access". */
	name: string;
	/** In the currency's smallest unit: 4900 is $49.00. */
	amount: number;
	currency: string;
	/** Paid once, or every month or year for as long as the user stays. */
	interval: "one_time" | "month" | "year";
	/** Whether it can be bought now: the academy's Stripe account takes payments. */
	purchasable: boolean;
}

/** One price a course is on sale at, ready to show. */
export interface PriceView {
	offerId: string;
	/** What it is for: "Lifetime access". */
	name: string;
	/** "$49.00" */
	price: string;
	/** "", "every month" or "every year". */
	every: string;
}

const EVERY = { one_time: "", month: "every month", year: "every year" } as const;

export const priceView = (offer: Offer): PriceView => ({
	offerId: offer.id,
	name: offer.name,
	price: formatPrice(offer.amount, offer.currency),
	every: EVERY[offer.interval] ?? "",
});

/**
 * What a visitor is offered. Null when there is nothing to buy: the course is
 * free to enrol in, or they have it already. Otherwise the prices it can be
 * bought at now; with none, the course is paid for but not on sale yet (the
 * academy has not finished setting up payments, or its key may not read
 * prices), and the page says so instead of offering to enrol.
 */
export function saleFor(
	paidFor: boolean,
	hasCourse: boolean,
	offers: Offer[],
): { prices: PriceView[] } | null {
	if (!paidFor || hasCourse) return null;
	return { prices: offers.filter((offer) => offer.purchasable).map(priceView) };
}

const A = { one_time: "", month: " a month", year: " a year" } as const;

/**
 * What a course's tile in the catalogue says about its price, from the
 * course's offers: "$49.00", "$9.00 a month", or with several, "From $29.00"
 * (the lowest price paid once; the lowest subscription when every price is
 * one). Null when none can be bought now: the course page then says why.
 */
export function tilePrice(offers: Offer[]): string | null {
	const onSale = offers.filter((offer) => offer.purchasable);
	if (onSale.length === 0) return null;
	const once = onSale.filter((offer) => offer.interval === "one_time");
	const lowest = (once.length > 0 ? once : onSale).reduce((low, offer) =>
		offer.amount < low.amount ? offer : low,
	);
	const price = `${formatPrice(lowest.amount, lowest.currency)}${A[lowest.interval] ?? ""}`;
	return onSale.length > 1 ? `From ${price}` : price;
}
