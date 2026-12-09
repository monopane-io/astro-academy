/**
 * What has been bought, for the admin area: every order, newest first, and
 * refunding one. A refund is made by Monopane through the academy's own
 * Stripe account, with the signed-in admin's token; Monopane decides whether
 * that person may (an owner or admin of the project). Seats bought for a
 * team are refunded only while unused, a number of them at a time.
 */
import { formatPrice } from "../format";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page, usersById } from "./api";
import { doneMessage, longDate, minutesLeft, signedIn } from "./pages";
import { plainReference } from "./plain-words";

interface ApiOrder {
	id: string;
	courseId: string | null;
	/** Set for an order of a learning path, which includes its courses. */
	pathId?: string | null;
	userId: string;
	status: "pending" | "paid" | "refunded" | "cancelled" | "expired";
	amount: number;
	currency: string;
	interval: "one_time" | "month" | "year";
	paidAt: string | null;
	createdAt: string;
	/** Seats bought for others, delivered as access codes; null for one person's order. */
	seats: number | null;
	seatsRefunded: number;
	accessCodeId: string | null;
}
interface ApiCode {
	userCount: number;
	maxUsers: number | null;
	orderIds: string[];
}
interface ApiCodeValue {
	used: boolean;
	orderId: string | null;
}
interface ApiCourse {
	id: string;
	title: string;
}
interface ApiUser {
	id: string;
	externalId: string;
	displayName: string | null;
	email: string | null;
}

/** How many orders one page of the list shows. */
const PAGE_SIZE = 50;

/** The states an order can be in, as the page names them. */
export const ORDER_STATES = [
	{ value: "paid", label: "Paid" },
	{ value: "pending", label: "Awaiting payment" },
	{ value: "refunded", label: "Refunded" },
	{ value: "cancelled", label: "Subscription ended" },
	{ value: "expired", label: "Not paid" },
];

const STATE_LABEL = Object.fromEntries(ORDER_STATES.map((state) => [state.value, state.label]));
const EVERY = { one_time: "", month: "every month", year: "every year" } as const;

export interface OrderRow {
	id: string;
	buyer: string;
	/** The buyer's page in the admin area; null when they are no longer a user. */
	buyerHref: string | null;
	course: string;
	/** "$49.00" */
	price: string;
	/** "", "every month" or "every year". */
	every: string;
	state: ApiOrder["status"];
	stateLabel: string;
	/** "30 November 2026": when it was paid, or else when it was started. */
	date: string;
	/** Only a paid order of one person's can be refunded in full. */
	canRefund: boolean;
	/** For seats bought for a team: how many, used and refunded, and how many can still be refunded. */
	seats: { bought: number; used: number; refunded: number; unused: number } | null;
	/** Where "Refund unused seats" asks how many, on this same page of the list. */
	refundSeatsHref: string;
}

export interface OrdersData {
	orders: OrderRow[];
	/** The state the list is narrowed to; empty for none. */
	status: string;
	clearHref: string | null;
	moreHref: string | null;
	firstHref: string | null;
	/** A line under the table: "The newest 50", "12 in all". */
	summary: string;
	/** "Refund unused seats" was asked for (`?refund-seats=<order>`): the page asks how many first. */
	askingSeats: OrderRow | null;
	/** Back to the list as it was, without the question. */
	cancelHref: string;
	done?: string;
	error?: string;
	minutesLeft: number;
}

/**
 * How many of each seat order's seats were used, from its access code: the
 * code's own count when all its codes are that order's, else its codes read
 * one by one. A code deleted once every seat was refunded counts none used.
 */
async function seatsUsed(api: AdminApi, orders: ApiOrder[]): Promise<Map<string, number>> {
	const used = new Map<string, number>();
	const count = async (order: ApiOrder & { accessCodeId: string; seats: number }) => {
		try {
			const code = await api.get<ApiCode>(`/access-codes/${order.accessCodeId}`);
			const only = code.orderIds.length === 1 && code.orderIds[0] === order.id;
			if (only && code.maxUsers === order.seats - order.seatsRefunded) {
				used.set(order.id, code.userCount);
				return;
			}
			const values = await api.all<ApiCodeValue>(`/access-codes/${order.accessCodeId}/codes`);
			used.set(order.id, values.filter((value) => value.used && value.orderId === order.id).length);
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
		}
	};
	await Promise.all(
		orders.flatMap((order) =>
			order.seats && order.accessCodeId
				? [count({ ...order, accessCodeId: order.accessCodeId, seats: order.seats })]
				: [],
		),
	);
	return used;
}

function ordersHref(status: string, after?: string, done?: string): string {
	const params = new URLSearchParams();
	if (status) params.set("status", status);
	if (after) params.set("after", after);
	if (done) params.set("done", done);
	const query = params.toString();
	return query ? `/admin/orders?${query}` : "/admin/orders";
}

/** GET lists the orders. POST refunds one (`do=refund`, `order`), and lists them again. */
export function ordersPage(context: PageContext): Promise<PageResult<OrdersData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const askedStatus = asked.get("status") ?? "";
		const status = ORDER_STATES.some((known) => known.value === askedStatus) ? askedStatus : "";
		const cursor = asked.get("after") ?? undefined;
		let error: string | undefined;

		if (context.request.method === "POST") {
			const form = await context.request.formData();
			const orderId = String(form.get("order") ?? "");
			const seats = Number(form.get("seats"));
			const refundSeats = form.get("do") === "refund-seats" && Number.isInteger(seats) && seats > 0;
			if (
				(form.get("do") === "refund" || refundSeats) &&
				form.get("confirm") === "yes" &&
				orderId
			) {
				try {
					await api.send(
						"POST",
						`/orders/${encodeURIComponent(orderId)}/refund`,
						refundSeats ? { seats } : {},
					);
					const done = refundSeats
						? `${seats} unused ${seats === 1 ? "seat" : "seats"} refunded`
						: "Order refunded";
					return context.redirect(ordersHref(status, undefined, done), 303);
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					// Not allowed, already refunded, or Stripe could not do it: say which.
					error = failure.message;
				}
			}
		}

		const [page, courses, paths] = await Promise.all([
			api.get<Page<ApiOrder>>("/orders", {
				limit: PAGE_SIZE,
				cursor,
				status: status || undefined,
			}),
			api.all<ApiCourse>("/courses"),
			api.all<ApiCourse>("/paths"),
		]);
		const titles = new Map([...courses, ...paths].map((item) => [item.id, item.title]));
		// "Refund unused seats" asks about one order, wherever in the list it is.
		const asking = asked.get("refund-seats");
		const askedOrder =
			asking && !page.data.some((order) => order.id === asking)
				? await api.get<ApiOrder>(`/orders/${encodeURIComponent(asking)}`).catch((failure) => {
						if (failure instanceof AdminRequestFailed) return null;
						throw failure;
					})
				: null;
		const orders = askedOrder ? [...page.data, askedOrder] : page.data;
		// The buyers in one request, each once however many orders they have.
		const [buyers, used] = await Promise.all([
			usersById<ApiUser>(
				api,
				orders.map((order) => order.userId),
			),
			seatsUsed(api, orders),
		]);
		const here = ordersHref(status, cursor);

		const shown = page.data.length;
		const rows = orders.map((order): OrderRow => {
			const buyer = buyers.get(order.userId) ?? null;
			const usedSeats = used.get(order.id) ?? 0;
			return {
				id: order.id,
				buyer: buyer
					? (buyer.displayName ?? buyer.email ?? plainReference(buyer.externalId))
					: "Someone no longer a user",
				buyerHref: buyer ? `/admin/users/${buyer.id}` : null,
				course: order.pathId
					? (titles.get(order.pathId) ?? "A learning path that was deleted")
					: (titles.get(order.courseId ?? "") ?? "A course that was deleted"),
				price: formatPrice(order.amount, order.currency, "en"),
				every: EVERY[order.interval] ?? "",
				state: order.status,
				stateLabel: STATE_LABEL[order.status] ?? order.status,
				date: longDate(order.paidAt ?? order.createdAt),
				canRefund: order.status === "paid" && !order.seats,
				seats: order.seats
					? {
							bought: order.seats,
							used: usedSeats,
							refunded: order.seatsRefunded,
							unused:
								order.status === "paid"
									? Math.max(0, order.seats - order.seatsRefunded - usedSeats)
									: 0,
						}
					: null,
				refundSeatsHref: `${here}${here.includes("?") ? "&" : "?"}refund-seats=${order.id}#refund-seats`,
			};
		});
		return {
			orders: rows.slice(0, shown),
			askingSeats: rows.find((row) => row.id === asking && (row.seats?.unused ?? 0) > 0) ?? null,
			cancelHref: here,
			status,
			clearHref: status ? ordersHref("") : null,
			moreHref: page.hasMore && page.nextCursor ? ordersHref(status, page.nextCursor) : null,
			firstHref: cursor ? ordersHref(status) : null,
			summary: cursor
				? `${shown} more`
				: page.hasMore
					? `The newest ${shown}`
					: status
						? `${shown} found`
						: `${shown} in all`,
			done: error ? undefined : doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
