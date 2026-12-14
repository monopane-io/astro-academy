/**
 * Access codes: what Sales, Access codes does (/admin/access-codes, and
 * /admin/access-codes/<id> for one).
 *
 * An access code lets a company's people into a course or learning path
 * without paying here: a deal invoiced some other way, delivered as codes.
 * One code shared by up to a number of people (seats), or one code per
 * person. Whoever redeems one at /redeem is enrolled, past the price. The
 * end date ends redeeming, not the access of those who redeemed; Take back
 * access ends that, when a contract ends. Making and changing codes are for
 * the project's owners and admins; Monopane refuses anyone else and the
 * page says so. Seats bought for a team at checkout arrive as a code with
 * a buyer, who hands them out from the academy's Seats page; an owner or
 * admin may name the buyer of any code (an invoiced deal) the same way.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page, usersById } from "./api";
import {
	type AdminPage,
	doneMessage,
	download,
	errorMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { plainReference } from "./plain-words";
import { assignable, targetOf } from "./training";

type CodeState = "active" | "off" | "expired" | "full";

interface ApiAccessCode {
	id: string;
	courseId: string | null;
	pathId: string | null;
	name: string;
	note: string | null;
	kind: "shared" | "single_use";
	code: string | null;
	enabled: boolean;
	state: CodeState;
	maxUsers: number | null;
	expiresAt: string | null;
	emailDomains: string[];
	userCount: number;
	buyerId: string | null;
	orderIds: string[];
	createdAt: string;
}

interface ApiOrder {
	seats: number | null;
	seatsRefunded: number;
	paidAt: string | null;
	createdAt: string;
}

interface ApiUser {
	id: string;
	displayName: string | null;
	email: string | null;
}

interface ApiCodeValue {
	code: string;
	userId: string | null;
	used: boolean;
	usedAt: string | null;
}

interface ApiRedemption {
	id: string;
	userId: string | null;
	userName: string | null;
	userEmail: string | null;
	code: string;
	redeemedAt: string;
	status: "active" | "completed" | "dropped" | null;
	progress: { completed: number; total: number } | null;
}

interface Named {
	id: string;
	title: string;
}

export const ACCESS_CODES_PATH = "/admin/access-codes";
export const accessCodePath = (id: string) => `${ACCESS_CODES_PATH}/${id}`;

const STATE_LABEL: Record<CodeState, string> = {
	active: "Active",
	off: "Off",
	expired: "Ended",
	full: "Full",
};

export const CODE_STATES = [
	{ value: "active", label: "Active" },
	{ value: "full", label: "Full" },
	{ value: "expired", label: "Ended" },
	{ value: "off", label: "Off" },
];

/** "12 of 50", "3 used". */
function seats(code: ApiAccessCode): string {
	return code.maxUsers === null
		? `${code.userCount} used`
		: `${code.userCount} of ${code.maxUsers}`;
}

/** The titles of the project's courses and paths, by ID. */
async function titles(api: AdminApi): Promise<Map<string, string>> {
	const [courses, paths] = await Promise.all([
		api.all<Named>("/courses"),
		api.all<Named>("/paths"),
	]);
	return new Map([
		...courses.map((course) => [course.id, course.title] as const),
		...paths.map((path) => [path.id, `${path.title} (path)`] as const),
	]);
}

const forWhat = (code: ApiAccessCode, named: Map<string, string>) =>
	named.get((code.courseId ?? code.pathId) as string) ??
	(code.courseId ? "A course that was deleted" : "A path that was deleted");

/** The end of the day a date names, in UTC, or null when none was given. */
function endOfDay(value: string): string | null {
	if (!value) return null;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new AdminRequestFailed(400, "Give the end date as a date, such as 2027-06-30.");
	}
	return new Date(`${value}T23:59:59Z`).toISOString();
}

/** A whole number of 1 or more from a field, or null when it is empty. */
function count(form: FormData, name: string, what: string): number | null {
	const value = text(form, name);
	if (value === "") return null;
	const n = Number(value);
	if (!Number.isInteger(n) || n < 1) {
		throw new AdminRequestFailed(400, `The number of ${what} is a whole number, 1 or more.`);
	}
	return n;
}

/** Email domains typed with spaces or commas between them: "acme.com, acme.co.uk". */
const domains = (form: FormData) =>
	text(form, "emailDomains")
		.split(/[\s,]+/)
		.map((domain) => domain.replace(/^@/, ""))
		.filter(Boolean);

// --- The list ------------------------------------------------------------------

export interface AccessCodeRow {
	id: string;
	name: string;
	for: string;
	seats: string;
	until: string;
	state: CodeState;
	stateLabel: string;
	href: string;
}

export interface AccessCodesData extends AdminPage {
	codes: AccessCodeRow[];
	state: string;
	clearHref: string | null;
	moreHref: string | null;
	firstHref: string | null;
	summary: string;
	/** The published courses and paths a code can be made for. */
	targets: { value: string; label: string }[];
	values: Record<string, string>;
}

function listHref(state: string, after?: string): string {
	const params = new URLSearchParams();
	if (state) params.set("state", state);
	if (after) params.set("after", after);
	const query = params.toString();
	return query ? `${ACCESS_CODES_PATH}?${query}` : ACCESS_CODES_PATH;
}

async function make(context: PageContext, api: AdminApi, form: FormData): Promise<Response> {
	const shared = text(form, "kind") !== "single_use";
	const typed = text(form, "code");
	const made = await api.send<ApiAccessCode>("POST", "/access-codes", {
		...targetOf(text(form, "target")),
		name: text(form, "name"),
		note: text(form, "note") || undefined,
		kind: shared ? "shared" : "single_use",
		...(shared
			? { code: typed || undefined, maxUsers: count(form, "seats", "seats") }
			: { count: count(form, "count", "codes") ?? 1 }),
		expiresAt: endOfDay(text(form, "endsOn")),
		emailDomains: domains(form),
	});
	return go(
		context,
		accessCodePath(made.id),
		shared
			? "Access code made. Send it to them: whoever redeems it is enrolled."
			: "Access codes made. Download them and send one to each person.",
	);
}

export function accessCodesPage(context: PageContext): Promise<PageResult<AccessCodesData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, (form) => make(context, api, form));
		if (result instanceof Response) return result;

		const asked = context.url.searchParams;
		const askedState = asked.get("state") ?? "";
		const state = CODE_STATES.some((known) => known.value === askedState) ? askedState : "";
		const cursor = asked.get("after") ?? undefined;
		const [page, named, targets] = await Promise.all([
			api.get<Page<ApiAccessCode>>("/access-codes", {
				limit: 50,
				cursor,
				state: state || undefined,
			}),
			titles(api),
			assignable(api),
		]);
		const shown = page.data.length;
		return {
			codes: page.data.map((code) => ({
				id: code.id,
				name: code.name,
				for: forWhat(code, named),
				seats: seats(code),
				until: code.expiresAt ? longDate(code.expiresAt) : "No end",
				state: code.state,
				stateLabel: STATE_LABEL[code.state] ?? code.state,
				href: accessCodePath(code.id),
			})),
			state,
			clearHref: state ? listHref("") : null,
			moreHref: page.hasMore && page.nextCursor ? listHref(state, page.nextCursor) : null,
			firstHref: cursor ? listHref(state) : null,
			summary: cursor
				? `${shown} more`
				: page.hasMore
					? `The newest ${shown}`
					: `${shown} ${shown === 1 ? "access code" : "access codes"}`,
			targets,
			values: result.typed ?? { kind: "shared" },
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One access code -----------------------------------------------------------

export interface CodeRow {
	code: string;
	usedBy: string | null;
	usedOn: string | null;
}

export interface RedemptionRow {
	person: string;
	href: string | null;
	code: string;
	on: string;
	status: string;
	/** "3 of 8 done" */
	progress: string;
}

export interface AccessCodeData extends AdminPage {
	code: {
		id: string;
		name: string;
		shared: boolean;
		enabled: boolean;
		state: CodeState;
		stateLabel: string;
		/** A shared code's text. */
		text: string | null;
		used: number;
	};
	listHref: string;
	facts: { name: string; value: string }[];
	codes: CodeRow[];
	codesMore: boolean;
	csvHref: string;
	redemptions: RedemptionRow[];
	redemptionsMore: string | null;
	/** "Take back access" was asked for (`?take-back`): the page asks first. */
	askingTakeBack: boolean;
	takeBackHref: string;
	values: Record<string, string>;
}

const STATUS_LABEL = { active: "Enrolled", completed: "Completed", dropped: "Access taken back" };

async function act(
	context: PageContext,
	api: AdminApi,
	id: string,
	form: FormData,
): Promise<Response | Record<string, never>> {
	const path = accessCodePath(id);
	const action = text(form, "do");
	if (action === "turn-off" || action === "turn-on") {
		const enabled = action === "turn-on";
		await api.send("PATCH", `/access-codes/${id}`, { enabled });
		return go(
			context,
			path,
			enabled ? "Turned on: it can be redeemed again" : "Turned off: nobody new can redeem it",
		);
	}
	if (action === "take-back" && text(form, "confirm") === "yes") {
		const taken = await api.send<{ dropped: number }>("POST", `/access-codes/${id}/take-back`);
		return go(
			context,
			path,
			`Access taken back from ${taken.dropped} ${taken.dropped === 1 ? "person" : "people"}, and the code turned off`,
		);
	}
	if (action === "delete-code") {
		await api.send("DELETE", `/access-codes/${id}`);
		return go(context, ACCESS_CODES_PATH, "Access code deleted");
	}
	if (action === "add-codes") {
		const n = count(form, "count", "codes") ?? 1;
		await api.send("POST", `/access-codes/${id}/codes`, { count: n });
		return go(context, path, `${n} ${n === 1 ? "code" : "codes"} added`, "codes");
	}
	// Change: its name, seats, end date, email domains, note and buyer.
	const seatsField = form.has("seats") ? { maxUsers: count(form, "seats", "seats") } : {};
	await api.send("PATCH", `/access-codes/${id}`, {
		name: text(form, "name"),
		note: text(form, "note") || null,
		...seatsField,
		// Only a buyer changed here is sent: one shown with no address (none known) stays.
		...(form.has("buyer") && text(form, "buyer") !== text(form, "buyerShown")
			? { buyerId: await buyerOf(api, text(form, "buyer")) }
			: {}),
		expiresAt: endOfDay(text(form, "endsOn")),
		emailDomains: domains(form),
	});
	return go(context, path, "Changes saved");
}

/** The person a buyer's email address names, or null for none (an empty field). */
async function buyerOf(api: AdminApi, email: string): Promise<string | null> {
	if (!email) return null;
	const page = await api.get<Page<ApiUser>>("/users", { emails: email, limit: 1 });
	const user = page.data[0];
	if (!user) {
		throw new AdminRequestFailed(
			400,
			"Nobody in the academy has that email address. The buyer signs in to the academy once first.",
		);
	}
	return user.id;
}

export function accessCodePage(context: PageContext): Promise<PageResult<AccessCodeData>> {
	return signedIn(context, async (api, session) => {
		const id = context.params.accessCodeId ?? "";
		const result = await handle(context, (form) => act(context, api, id, form));
		if (result instanceof Response) return result;

		const code = await found(context, api.get<ApiAccessCode>(`/access-codes/${id}`));
		if (code instanceof Response) return code;
		const after = context.url.searchParams.get("after") ?? undefined;
		const [named, values, redemptions, buyers, orders] = await Promise.all([
			titles(api),
			api.get<Page<ApiCodeValue>>(`/access-codes/${id}/codes`, { limit: 100 }),
			api.get<Page<ApiRedemption>>(`/access-codes/${id}/redemptions`, { limit: 50, cursor: after }),
			usersById<ApiUser>(api, code.buyerId ? [code.buyerId] : []),
			Promise.all(code.orderIds.map((orderId) => api.get<ApiOrder>(`/orders/${orderId}`))),
		]);
		const buyer = code.buyerId ? buyers.get(code.buyerId) : null;
		// "3 seats on 30 November 2026, 1 refunded"
		const bought = orders.map(
			(order) =>
				`${order.seats} ${order.seats === 1 ? "seat" : "seats"} on ${longDate(order.paidAt ?? order.createdAt)}${order.seatsRefunded > 0 ? `, ${order.seatsRefunded} refunded` : ""}`,
		);
		const person = (row: {
			userName: string | null;
			userEmail: string | null;
			userId: string | null;
		}) =>
			row.userId === null
				? "Someone no longer a user"
				: (row.userName ?? row.userEmail ?? "A person");
		const emails = new Map(redemptions.data.map((row) => [row.userId, person(row)]));
		// The people page shows 50 at a time: a used code's person off it is read by their ID.
		const unnamed = values.data.flatMap((value) =>
			value.used && value.userId && !emails.has(value.userId) ? [value.userId] : [],
		);
		// One not found (gone, or the read failed) stays "Someone".
		for (const [userId, user] of await usersById<ApiUser>(api, unnamed)) {
			if (user) emails.set(userId, user.displayName ?? user.email ?? "A person");
		}

		const shared = code.kind === "shared";
		return {
			code: {
				id: code.id,
				name: code.name,
				shared,
				enabled: code.enabled,
				state: code.state,
				stateLabel: STATE_LABEL[code.state] ?? code.state,
				text: code.code,
				used: code.userCount,
			},
			listHref: ACCESS_CODES_PATH,
			facts: [
				{ name: "Gives", value: forWhat(code, named) },
				{ name: "Seats used", value: seats(code) },
				{
					name: "Can be redeemed until",
					value: code.expiresAt ? longDate(code.expiresAt) : "No end",
				},
				{
					name: "Only for email addresses at",
					value: code.emailDomains.length > 0 ? code.emailDomains.join(", ") : "Any",
				},
				...(code.note ? [{ name: "Note", value: code.note }] : []),
				...(buyer
					? [{ name: "Bought by", value: buyer.displayName ?? buyer.email ?? "A person" }]
					: []),
				...(bought.length > 0 ? [{ name: "Bought", value: bought.join("; ") }] : []),
				{ name: "Made on", value: longDate(code.createdAt) },
			],
			codes: shared
				? []
				: values.data.map((value) => ({
						code: value.code,
						usedBy: value.used
							? value.userId
								? (emails.get(value.userId) ?? "Someone")
								: "Someone no longer a user"
							: null,
						usedOn: value.usedAt ? longDate(value.usedAt) : null,
					})),
			codesMore: values.hasMore,
			csvHref: `${accessCodePath(id)}/codes.csv`,
			redemptions: redemptions.data.map((row) => ({
				person: person(row),
				href: row.userId ? `/admin/users/${row.userId}` : null,
				code: plainReference(row.code),
				on: longDate(row.redeemedAt),
				status: row.status ? STATUS_LABEL[row.status] : "Gone",
				progress: row.progress ? `${row.progress.completed} of ${row.progress.total} done` : "",
			})),
			redemptionsMore:
				redemptions.hasMore && redemptions.nextCursor
					? `${accessCodePath(id)}?after=${encodeURIComponent(redemptions.nextCursor)}#people`
					: null,
			askingTakeBack: context.url.searchParams.has("take-back") && code.userCount > 0,
			takeBackHref: `${accessCodePath(id)}?take-back#take-back`,
			values: result.typed ?? {
				name: code.name,
				note: code.note ?? "",
				seats: code.maxUsers === null ? "" : String(code.maxUsers),
				endsOn: code.expiresAt ? code.expiresAt.slice(0, 10) : "",
				emailDomains: code.emailDomains.join(", "),
				buyer: buyer?.email ?? "",
			},
			done: doneMessage(context),
			error: result.error ?? errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Every code of an access code as a CSV file, made by Monopane. */
export function accessCodesCsv(context: PageContext): Promise<Response> {
	const id = context.params.accessCodeId ?? "";
	return download(
		context,
		accessCodePath(id),
		(api) => api.download(`/access-codes/${id}/codes`, undefined, "text/csv"),
		"text/csv",
		"access-codes.csv",
	);
}
