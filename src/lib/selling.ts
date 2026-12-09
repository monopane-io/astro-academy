/**
 * What a course page says about buying the course. No imports that need a
 * Worker, so it can be tested anywhere.
 */
import { formatPrice } from "./format";
import type { MessageKey, Translate, Words } from "./i18n";

/** A price on a course or a learning path, as Monopane gives it. */
export interface Offer {
	id: string;
	/** The course it sells, or null for a price on a path. */
	courseId: string | null;
	/** The learning path it sells, with its courses (null, or absent from older APIs, for a course's). */
	pathId?: string | null;
	/** What the price is for: "Lifetime access". */
	name: string;
	/** In the currency's smallest unit: 4900 is $49.00. */
	amount: number;
	currency: string;
	/** Paid once, or every month or year for as long as the user stays. */
	interval: "one_time" | "month" | "year";
	/** Whether it can be bought now: the academy's Stripe account takes payments. */
	purchasable: boolean;
	/** Also sold by the seat, for a team: 1 to this many in one order. Null or absent: not. */
	maxSeats?: number | null;
	/** `lms`: seats for an organization's own LMS, never taken here. Absent: `academy`. */
	delivery?: "academy" | "lms";
	/** For an LMS: how many days the seats last. Null: no end. */
	durationDays?: number | null;
}

/** A price for taking the course here, not seats for another LMS. */
export const takenHere = (offer: Offer) => (offer.delivery ?? "academy") === "academy";

/** One price a course is on sale at, ready to show. */
export interface PriceView {
	offerId: string;
	/** What it is for: "Lifetime access". */
	name: string;
	/** "$49.00" */
	price: string;
	/** "", "every month" or "every year", in the page's language. */
	every: string;
}

const EVERY: Record<Offer["interval"], MessageKey | null> = {
	one_time: null,
	month: "selling.everyMonth",
	year: "selling.everyYear",
};

/** A price ready to show, in the page's language. */
export function priceView(offer: Offer, words: Words): PriceView {
	const every = EVERY[offer.interval];
	return {
		offerId: offer.id,
		name: offer.name,
		price: formatPrice(offer.amount, offer.currency, words.lang),
		every: every ? words.t(every) : "",
	};
}

/**
 * What a visitor is offered. Null when there is nothing to buy: the course
 * or path is free to enrol in, or they have it already. Otherwise the prices it can be
 * bought at now; with none, the course is paid for but not on sale yet (the
 * academy has not finished setting up payments, or its key may not read
 * prices), and the page says so instead of offering to enrol.
 */
export function saleFor(
	paidFor: boolean,
	hasCourse: boolean,
	offers: Offer[],
	words: Words,
): { prices: PriceView[] } | null {
	if (!paidFor || hasCourse) return null;
	return {
		prices: offers
			.filter((offer) => offer.purchasable && takenHere(offer))
			.map((offer) => priceView(offer, words)),
	};
}

/** A price a team's seats can be bought at, ready to show. */
export interface TeamSale {
	offerId: string;
	/** "$49.00 a seat" */
	price: string;
	maxSeats: number;
}

/**
 * Whether a course can be bought for a team: the first price on sale now
 * that is also sold by the seat. Buying seats is open to anyone, whether or
 * not they have the course themselves.
 */
export function teamSaleOf(offers: Offer[], words: Words): TeamSale | null {
	const offer = offers.find(
		(item) =>
			item.purchasable &&
			takenHere(item) &&
			item.interval === "one_time" &&
			(item.maxSeats ?? 0) > 0,
	);
	return offer
		? {
				offerId: offer.id,
				price: words.t("selling.perSeat", {
					price: formatPrice(offer.amount, offer.currency, words.lang),
				}),
				maxSeats: offer.maxSeats as number,
			}
		: null;
}

/** Seats of the course for an organization's own LMS, ready to show. */
export interface LmsSale {
	offerId: string;
	/** "$49.00 a seat, for 365 days" */
	price: string;
	maxSeats: number;
}

/** Whether the course is sold as seats for an organization's own LMS: the first such price on sale. */
export function lmsSaleOf(offers: Offer[], words: Words): LmsSale | null {
	const offer = offers.find((item) => item.purchasable && item.delivery === "lms" && item.maxSeats);
	if (!offer) return null;
	const days = offer.durationDays;
	const price = words.t("selling.perSeat", {
		price: formatPrice(offer.amount, offer.currency, words.lang),
	});
	return {
		offerId: offer.id,
		price: days ? words.t("selling.forDays", { price, count: days }) : price,
		maxSeats: offer.maxSeats as number,
	};
}

/** One person an organization's LMS sent through its seats, as the buyer sees them. */
export interface LmsPersonView {
	/** "Ada Lovelace: 3 of 8 done" */
	about: string;
	progress: { done: number; total: number } | null;
}

/**
 * The people an LMS sent, for the buyer: the name the LMS gave and how far
 * each is in the course, nothing else of theirs. Newest first, as Monopane
 * lists them.
 */
export function lmsPeopleViews(
	people: {
		name: string | null;
		status: string | null;
		progress: { completed: number; total: number } | null;
	}[],
	t: Translate,
): LmsPersonView[] {
	return people.map((person) => {
		const done = person.progress?.completed ?? 0;
		const total = person.progress?.total ?? 0;
		const where =
			person.status === "completed"
				? t("selling.seatCompleted")
				: person.status === "dropped"
					? t("selling.seatDropped")
					: done > 0
						? t("selling.seatProgress", { done, total })
						: t("selling.seatNotStarted");
		return {
			about: t("selling.seatAbout", { who: person.name ?? t("selling.someone"), where }),
			progress: person.progress ? { done, total } : null,
		};
	});
}

/** One seat of a team's purchase, as its buyer sees it. */
export interface SeatView {
	code: string;
	/** Where it is redeemed: the academy's own redeem page with the code in it. */
	link: string;
	state: "unused" | "sent" | "used";
	/** "Not used yet", "Sent to sam@acme.com", "Ada Lovelace: 3 of 8 done", in the page's language. */
	about: string;
	/** For a seat someone used: how far they are. */
	progress: { done: number; total: number } | null;
}

/**
 * A team's seats for their buyer: each code with where it went, and for a
 * used one, who used it and how far they are in the course (their status,
 * progress and when they completed it: nothing else of theirs). Unused
 * first, then sent, then used.
 */
export function seatViews(
	seats: { code: string; used: boolean; sentTo: string | null }[],
	users: {
		code: string;
		userName: string | null;
		status: string | null;
		progress: { completed: number; total: number } | null;
		completedAt: string | null;
	}[],
	redeemUrl: (code: string) => string,
	longDate: (iso: string) => string,
	t: Translate,
): SeatView[] {
	const order = { unused: 0, sent: 1, used: 2 };
	return seats
		.map((seat): SeatView => {
			const link = redeemUrl(seat.code);
			if (!seat.used) {
				return seat.sentTo
					? {
							code: seat.code,
							link,
							state: "sent",
							about: t("selling.seatSent", { email: seat.sentTo }),
							progress: null,
						}
					: {
							code: seat.code,
							link,
							state: "unused",
							about: t("selling.seatUnused"),
							progress: null,
						};
			}
			const user = users.find((item) => item.code === seat.code);
			// Their name only, never their address: the buyer sees nothing else of theirs.
			const who = user ? (user.userName ?? t("selling.someone")) : t("selling.someoneGone");
			const done = user?.progress?.completed ?? 0;
			const total = user?.progress?.total ?? 0;
			const where =
				user?.status === "completed"
					? user.completedAt
						? t("selling.seatCompletedOn", { date: longDate(user.completedAt) })
						: t("selling.seatCompleted")
					: user?.status === "dropped"
						? t("selling.seatDropped")
						: done > 0
							? t("selling.seatProgress", { done, total })
							: t("selling.seatNotStarted");
			return {
				code: seat.code,
				link,
				state: "used",
				about: t("selling.seatAbout", { who, where }),
				progress: user?.progress ? { done, total } : null,
			};
		})
		.sort((a, b) => order[a.state] - order[b.state]);
}

/** The seats as a CSV file for their buyer: code, link, where it went. */
export function seatsCsv(views: SeatView[]): string {
	// A cell a spreadsheet would run as a formula starts with ', as Monopane's own files do.
	const cell = (value: string) => {
		const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
		return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
	};
	return [
		"code,link,state,about",
		...views.map((v) => [v.code, v.link, v.state, v.about].map(cell).join(",")),
	]
		.map((line) => `${line}\r\n`)
		.join("");
}

const A: Record<Offer["interval"], MessageKey | null> = {
	one_time: null,
	month: "selling.perMonth",
	year: "selling.perYear",
};

/**
 * What a course's tile in the catalogue says about its price, from the
 * course's offers: "$49.00", "$9.00 a month", or with several, "From $29.00"
 * (the lowest price paid once; the lowest subscription when every price is
 * one), in the page's language. Null when none can be bought now: the
 * course page then says why.
 */
export function tilePrice(offers: Offer[], words: Words): string | null {
	const onSale = offers.filter((offer) => offer.purchasable && takenHere(offer));
	if (onSale.length === 0) return null;
	const once = onSale.filter((offer) => offer.interval === "one_time");
	const lowest = (once.length > 0 ? once : onSale).reduce((low, offer) =>
		offer.amount < low.amount ? offer : low,
	);
	const amount = formatPrice(lowest.amount, lowest.currency, words.lang);
	const every = A[lowest.interval];
	const price = every ? words.t(every, { price: amount }) : amount;
	return onSale.length > 1 ? words.t("selling.from", { price }) : price;
}
