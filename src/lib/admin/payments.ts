/**
 * Payments, for the admin area: the academy's own Stripe account, beside
 * Orders. Connecting makes the account on Stripe and sends the admin there to
 * fill it in; Stripe sends them back here. Monopane decides who may connect
 * or disconnect (an owner or admin of the project); everyone else sees where
 * it stands.
 *
 * Each environment has its own account: production takes real payments, any
 * other environment test payments, on a Stripe test account of its own.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, minutesLeft, text } from "./content";
import { permissionsOf, signedIn } from "./pages";

/** The Payments page. */
export const PAYMENTS_PATH = "/admin/payments";

type Status = "not_available" | "not_connected" | "pending" | "ready";

/** Monopane's answer about the Stripe connection, in the environment this site reads. */
export interface ApiPayments {
	mode: "live" | "test";
	live: { status: Status };
	test: { status: Status };
}

export interface PaymentsData extends AdminPage {
	/** Real payments (the live site) or test payments (a preview). */
	live: boolean;
	status: Status;
	/** "Ready", "Not finished", "Not connected", "Not available". */
	statusLabel: string;
	/** What the state means, in a sentence. */
	explanation: string;
	/** The signed-in person may connect and disconnect; otherwise the state is text. */
	canChange: boolean;
	/** The disconnect question is open (`?disconnect`). */
	disconnecting: boolean;
	/** Stripe's own dashboard, for payouts, refunds and disputes. */
	dashboardUrl: string;
	/** What coming back from Stripe means, when the admin just did. */
	cameBack: string | null;
}

const LABEL: Record<Status, string> = {
	not_available: "Not available",
	not_connected: "Not connected",
	pending: "Not finished",
	ready: "Ready",
};

/** Where Stripe sends the admin back to: this page, without what it added last time. */
export function returnAddress(url: URL): string {
	return `${url.origin}${PAYMENTS_PATH}`;
}

/** What `stripe=return` or `stripe=refresh` on the address says, given where things stand now. */
export function cameBackNote(stripe: string | null, status: Status): string | null {
	if (stripe === "refresh") {
		return "That link from Stripe had run out. Continue with Stripe to get a new one.";
	}
	if (stripe !== "return") return null;
	if (status === "ready") return "Stripe is connected and can take payments.";
	if (status === "pending") {
		return "Stripe has not approved the account yet. Continue with Stripe if it still needs something from you; otherwise look again in a few minutes.";
	}
	return null;
}

/** The page's words for a connection, for someone who may or may not change it. */
export function paymentsView(
	payments: ApiPayments,
	canChange: boolean,
): Pick<PaymentsData, "live" | "status" | "statusLabel" | "explanation" | "dashboardUrl"> {
	const live = payments.mode === "live";
	const status = (live ? payments.live : payments.test).status;
	const kind = live ? "real" : "test";
	const explanation = {
		not_available: `Payments are not available here yet: Monopane has not finished setting Stripe up for ${kind} payments.`,
		not_connected: canChange
			? `Connecting makes a new Stripe account for this academy and takes you to Stripe to fill it in${live ? ": your business and where to pay you" : ", with its test details"}. You can stop and carry on later.`
			: "No Stripe account is connected. An owner or admin of the academy can connect one.",
		pending: "Stripe still needs something before this account can take payments.",
		ready:
			"It can take payments. Payouts, refunds and disputes are in your Stripe dashboard; refunds can also be made under Orders.",
	}[status];
	return {
		live,
		status,
		statusLabel: LABEL[status],
		explanation,
		dashboardUrl: live ? "https://dashboard.stripe.com/" : "https://dashboard.stripe.com/test",
	};
}

/**
 * GET shows the connection. POST connects (`do=connect`: on to Stripe) or
 * disconnects (`do=disconnect`, `confirm=yes`), and comes back here.
 */
export function paymentsPage(context: PageContext): Promise<PageResult<PaymentsData>> {
	return signedIn(context, async (api, session) => {
		let error: string | undefined;
		if (context.request.method === "POST") {
			const form = await context.request.formData();
			try {
				if (text(form, "do") === "connect") {
					const link = await api.send<{ url: string }>("POST", "/payments/stripe/connect", {
						returnUrl: returnAddress(context.url),
					});
					// On to Stripe's page: the form is sent by the browser, so it can follow.
					return context.redirect(link.url, 303);
				}
				if (text(form, "do") === "disconnect" && text(form, "confirm") === "yes") {
					await api.send("DELETE", "/payments/stripe");
					return go(
						context,
						PAYMENTS_PATH,
						"Stripe disconnected. Courses with a price cannot be bought until an account is connected again.",
					);
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error =
					failure.code === "ACTIVE_SUBSCRIPTIONS"
						? "Stripe cannot be disconnected while people are still paying for a subscription through it. End those subscriptions in Stripe first."
						: failure.message;
			}
		}

		const [payments, may] = await Promise.all([
			api.get<ApiPayments>("/payments"),
			permissionsOf(api),
		]);
		const canChange = may.has("project.payments.connect");
		const view = paymentsView(payments, canChange);
		const connected = view.status === "pending" || view.status === "ready";
		return {
			...view,
			canChange,
			disconnecting: canChange && connected && context.url.searchParams.has("disconnect"),
			cameBack: error ? null : cameBackNote(context.url.searchParams.get("stripe"), view.status),
			done: error ? undefined : doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
