/**
 * What has been bought, for the admin area: every order, newest first, and
 * refunding one. A refund is made by Monopane through the academy's own
 * Stripe account, with the signed-in admin's token; Monopane decides whether
 * that person may (an owner or admin of the project).
 */
import { formatPrice } from "../format";
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import { signedIn } from "./pages";
import { plainReference } from "./plain-words";

interface ApiOrder {
	id: string;
	courseId: string;
	userId: string;
	status: "pending" | "paid" | "refunded" | "cancelled" | "expired";
	amount: number;
	currency: string;
	interval: "one_time" | "month" | "year";
	paidAt: string | null;
	createdAt: string;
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
interface Page<T> {
	data: T[];
	nextCursor: string | null;
	hasMore: boolean;
}

const longDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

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
	/** Only a paid order can be refunded. */
	canRefund: boolean;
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
	done?: string;
	error?: string;
	minutesLeft: number;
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
			if (form.get("do") === "refund" && form.get("confirm") === "yes" && orderId) {
				try {
					await api.send("POST", `/orders/${encodeURIComponent(orderId)}/refund`, {});
					return context.redirect(ordersHref(status, undefined, "Order refunded"), 303);
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					// Not allowed, already refunded, or Stripe could not do it: say which.
					error = failure.message;
				}
			}
		}

		const [page, courses] = await Promise.all([
			api.get<Page<ApiOrder>>("/orders", {
				limit: PAGE_SIZE,
				cursor,
				status: status || undefined,
			}),
			api.all<ApiCourse>("/courses"),
		]);
		const titles = new Map(courses.map((course) => [course.id, course.title]));
		// Each buyer once, however many orders they have on the page.
		const buyers = new Map<string, ApiUser | null>();
		await Promise.all(
			[...new Set(page.data.map((order) => order.userId))].map(async (userId) => {
				try {
					buyers.set(userId, await api.get<ApiUser>(`/users/${userId}`));
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					buyers.set(userId, null);
				}
			}),
		);

		const shown = page.data.length;
		return {
			orders: page.data.map((order) => {
				const buyer = buyers.get(order.userId) ?? null;
				return {
					id: order.id,
					buyer: buyer
						? (buyer.displayName ?? buyer.email ?? plainReference(buyer.externalId))
						: "Someone no longer a user",
					buyerHref: buyer ? `/admin/users/${buyer.id}` : null,
					course: titles.get(order.courseId) ?? "A course that was deleted",
					price: formatPrice(order.amount, order.currency),
					every: EVERY[order.interval] ?? "",
					state: order.status,
					stateLabel: STATE_LABEL[order.status] ?? order.status,
					date: longDate(order.paidAt ?? order.createdAt),
					canRefund: order.status === "paid",
				};
			}),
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
			done: error ? undefined : asked.get("done")?.slice(0, 200),
			error,
			minutesLeft: Math.max(1, Math.floor((session.expires - Date.now()) / 60000)),
		};
	});
}
