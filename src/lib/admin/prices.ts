/**
 * A course's or a learning path's prices, on its page in the admin area. A
 * price is set once and never changes: to change one, an owner or admin
 * archives it and adds another. Archiving takes it off sale; whoever bought
 * it keeps what they bought. A path's price sells its courses with it.
 * The prices show only while the academy has a Stripe account connected
 * (Payments); otherwise one line points there.
 */
import { formatPrice } from "../format";
import type { Offer } from "../selling";
import { type AdminApi, AdminRequestFailed } from "./api";
import { text } from "./pages";

/** The Payments page (payments.ts, not imported: it imports the course editor). */
const PAYMENTS_PATH = "/admin/payments";

/** The currencies offered when adding a price, by their code as Stripe writes them. */
export const CURRENCIES = [
	{ code: "usd", label: "US dollar" },
	{ code: "eur", label: "Euro" },
	{ code: "gbp", label: "Pound sterling" },
	{ code: "cad", label: "Canadian dollar" },
	{ code: "aud", label: "Australian dollar" },
	{ code: "nzd", label: "New Zealand dollar" },
	{ code: "chf", label: "Swiss franc" },
	{ code: "sek", label: "Swedish krona" },
	{ code: "nok", label: "Norwegian krone" },
	{ code: "dkk", label: "Danish krone" },
	{ code: "sgd", label: "Singapore dollar" },
	{ code: "inr", label: "Indian rupee" },
	{ code: "jpy", label: "Japanese yen" },
] as const;

/** Currencies with no smaller unit: 500 is ¥500. */
const WHOLE = new Set(["jpy"]);

export const HOW_OFTEN = [
	{ value: "one_time", label: "Once" },
	{ value: "month", label: "Every month" },
	{ value: "year", label: "Every year" },
] as const;

const OFTEN: Record<Offer["interval"], string> = {
	one_time: "Once",
	month: "Every month",
	year: "Every year",
};

/** A price as the admin area shows it. */
export interface PriceRow {
	id: string;
	name: string;
	/** "$49.00" */
	price: string;
	/** "Once", "Every month", "Every year". */
	often: string;
	/** Whether it can be bought now. */
	onSale: boolean;
	/** The page that asks before archiving it. */
	archiveHref: string;
	/** Sold by the seat for a team, up to this many; null: not. */
	maxSeats: number | null;
	/** Only a price paid once can be sold by the seat. */
	oneTime: boolean;
	/** Sold to an organization that plays the course in its own LMS (fixed once made). */
	lms: boolean;
	/** An LMS price's seats last this many days; null: no end. */
	durationDays: number | null;
}

/** What a price is on: a course, or a learning path. */
export type Priced = { courseId: string } | { pathId: string };

export interface ItemPrices {
	/** A Stripe account is connected in this site's environment: prices are shown. */
	connected: boolean;
	paymentsHref: string;
	/** A price goes only on a published course or path. */
	published: boolean;
	prices: PriceRow[];
	/** The price whose archiving is being asked about (`?archive=`), if any. */
	archiving: PriceRow | null;
}

/**
 * An amount as typed ("49", "49.00", "49,5") in the currency's smallest unit,
 * or null when it is not one.
 */
export function amountFrom(typed: string, currency: string): number | null {
	const value = typed.trim().replace(/^[^\d.,-]+/, "");
	const whole = WHOLE.has(currency);
	const match = (whole ? /^(\d{1,8})$/ : /^(\d{1,6})(?:[.,](\d{1,2}))?$/).exec(value);
	if (!match) return null;
	const amount = whole
		? Number(match[1])
		: Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
	return amount >= 1 ? amount : null;
}

export const priceRow = (offer: Offer, here: string): PriceRow => ({
	id: offer.id,
	name: offer.name,
	price: formatPrice(offer.amount, offer.currency, "en"),
	often: OFTEN[offer.interval] ?? "Once",
	onSale: offer.purchasable,
	archiveHref: `${here}?archive=${encodeURIComponent(offer.id)}#prices`,
	maxSeats: offer.maxSeats ?? null,
	lms: offer.delivery === "lms",
	durationDays: offer.durationDays ?? null,
	oneTime: offer.interval === "one_time" && offer.delivery !== "lms",
});

/** "Seats for a team, up to" as typed: a whole number, or empty for none (null). */
function seatsFrom(typed: string): number | null {
	if (!typed) return null;
	if (!/^\d{1,6}$/.test(typed) || Number(typed) < 1 || Number(typed) > 1000) {
		throw new AdminRequestFailed(
			400,
			"Type the seats as a whole number from 1 to 1000, such as 20, or leave it empty.",
		);
	}
	return Number(typed);
}

/** "Days the seats last" as typed: a whole number of days, or empty for no end (null). */
function daysFrom(typed: string): number | null {
	if (!typed) return null;
	if (!/^\d{1,4}$/.test(typed) || Number(typed) < 1 || Number(typed) > 3660) {
		throw new AdminRequestFailed(
			400,
			"Type the days as a whole number from 1 to 3660, such as 365, or leave it empty.",
		);
	}
	return Number(typed);
}

/**
 * Deal with a price form (`do=add-price`, or `do=archive-price` with
 * `confirm=yes`). The message to show once done, or null when the form is
 * not one of these.
 */
export async function priceAction(
	api: AdminApi,
	on: Priced,
	form: FormData,
): Promise<string | null> {
	const action = text(form, "do");
	if (action === "add-price") {
		const currency = text(form, "currency");
		if (!CURRENCIES.some((item) => item.code === currency)) {
			throw new AdminRequestFailed(400, "Choose a currency from the list.");
		}
		const amount = amountFrom(text(form, "amount"), currency);
		if (amount === null) {
			throw new AdminRequestFailed(
				400,
				WHOLE.has(currency)
					? "Type the amount as a whole number, such as 5000."
					: "Type the amount as a number, such as 49 or 49.00.",
			);
		}
		const lms = text(form, "delivery") === "lms";
		const interval = lms ? "one_time" : text(form, "interval");
		const maxSeats = seatsFrom(text(form, "maxSeats"));
		if (lms && !maxSeats) {
			throw new AdminRequestFailed(400, "A price for an organization's own LMS needs its seats.");
		}
		const durationDays = lms ? daysFrom(text(form, "durationDays")) : null;
		if (maxSeats && (interval === "month" || interval === "year")) {
			throw new AdminRequestFailed(400, "Only a price paid once can be sold by the seat.");
		}
		try {
			await api.send("POST", "/offers", {
				...on,
				name: text(form, "name"),
				amount,
				currency,
				interval: HOW_OFTEN.some((item) => item.value === interval) ? interval : "one_time",
				...(maxSeats ? { maxSeats } : {}),
				...(lms ? { delivery: "lms", ...(durationDays ? { durationDays } : {}) } : {}),
			});
		} catch (failure) {
			// Monopane says why it will not take an amount (under Stripe's smallest charge).
			const refused =
				failure instanceof AdminRequestFailed &&
				failure.fields.find((item) => item.field === "amount");
			if (refused) throw new AdminRequestFailed(422, refused.message);
			throw failure;
		}
		return "Price added";
	}
	if (action === "set-seats") {
		await api.send("PATCH", `/offers/${encodeURIComponent(text(form, "id"))}`, {
			maxSeats: seatsFrom(text(form, "maxSeats")),
		});
		return "Seats saved";
	}
	if (action === "archive-price" && text(form, "confirm") === "yes") {
		await api.send("PATCH", `/offers/${encodeURIComponent(text(form, "id"))}`, {
			status: "archived",
		});
		return `Price archived. Whoever bought it keeps the ${"pathId" in on ? "path" : "course"}.`;
	}
	return null;
}

/** The prices of a course or path, as its admin page shows them. */
export async function itemPrices(
	api: AdminApi,
	on: Priced,
	published: boolean,
	url: URL,
): Promise<ItemPrices> {
	const here = url.pathname;
	const none = {
		connected: false,
		paymentsHref: PAYMENTS_PATH,
		published,
		prices: [],
		archiving: null,
	};
	let offers: Offer[];
	try {
		// Both at once: offers are shown only when payments are connected.
		const offered = api.all<Offer>("/offers", { ...on, status: "active" });
		offered.catch(() => {});
		const payments = await api.get<{ connected: boolean }>("/payments");
		if (!payments.connected) return none;
		offers = await offered;
	} catch (failure) {
		// Payments not set up on Monopane's side, or not readable: the page still opens.
		if (failure instanceof AdminRequestFailed) return none;
		throw failure;
	}
	const prices = offers.map((offer) => priceRow(offer, here));
	const archive = url.searchParams.get("archive");
	return {
		connected: true,
		paymentsHref: PAYMENTS_PATH,
		published,
		prices,
		archiving: prices.find((price) => price.id === archive) ?? null,
	};
}
