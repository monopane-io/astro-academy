/**
 * What the admin area asks of Monopane. Every call here is made with the
 * signed-in admin's own token, never with the site's API key, so it can do
 * exactly what Monopane lets that person do from a site and no more.
 *
 * Nothing read here is kept between requests: an admin sees drafts, and a
 * draft must never reach the cache the user pages share.
 */
import { BOOKMARK_HEADER, bookmarkFor, noteBookmark } from "../bookmark";
import type { Config } from "../config";
import { plainRefusal } from "./plain-words";
import type { AdminSession } from "./session";

/** Why Monopane refuses a change while the academy asks for approval before publishing. */
export const APPROVAL_REQUIRED =
	"This site publishes content after approval: submit it for review, and an owner or admin publishes it. While something is published or in review, only they change it.";

/** Why Monopane refuses what would say who is behind a stand-in, while the project hides names. */
export const NAMES_HIDDEN =
	"This site hides people's names, so nobody can be found by email address or profile data, added from a file or renamed here. Use the two words shown for the person instead.";

/** The token has run out or been ended. The page sends the admin to sign in again. */
export class AdminSignedOut extends Error {
	constructor() {
		super("The admin session has ended");
		this.name = "AdminSignedOut";
	}
}

/** Monopane refused or could not do what was asked. `message` is safe to show. */
export class AdminRequestFailed extends Error {
	constructor(
		readonly status: number,
		message: string,
		/** Each value Monopane refused, by its place in what was sent (`look.color`). */
		readonly fields: { field: string; message: string }[] = [],
		/** The error's `code` and `details`, where Monopane gave them. */
		readonly code: string | null = null,
		readonly details: unknown = null,
	) {
		super(message);
		this.name = "AdminRequestFailed";
	}
}

/** A refusal about one field of a form: the page shows it beside that field (`handle`). */
export class FieldRefused extends AdminRequestFailed {
	constructor(
		/** The field's `name`. */
		readonly name: string,
		message: string,
	) {
		super(400, message);
	}
}

/** The refused values in an error reply, where Monopane names them (`details.fields`). */
export function refusedFields(details: unknown): { field: string; message: string }[] {
	const fields = (details as { fields?: unknown } | null | undefined)?.fields;
	// The other shape Monopane answers a refused value with: each field's messages by its name.
	const byName = (details as { fieldErrors?: unknown } | null | undefined)?.fieldErrors;
	if (!Array.isArray(fields) && byName && typeof byName === "object") {
		return Object.entries(byName as Record<string, unknown>).flatMap(([field, messages]) =>
			Array.isArray(messages) && typeof messages[0] === "string"
				? [{ field, message: messages[0] }]
				: [],
		);
	}
	if (!Array.isArray(fields)) return [];
	return fields
		.filter(
			(item): item is { field: string; message: string } =>
				typeof item?.field === "string" && typeof item?.message === "string",
		)
		.map((item) => ({ field: item.field, message: item.message }));
}

export interface AdminApi {
	get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T>;
	send<T>(method: "POST" | "PUT" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<T>;
	/** Read a list to its end, following `nextCursor`. */
	all<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T[]>;
	/**
	 * A file Monopane makes (a dispatch's package, a report as CSV), as its
	 * reply, to hand on to the browser. `accept` asks for a type.
	 */
	download(
		path: string,
		query?: Record<string, string | number | undefined>,
		accept?: string,
	): Promise<Response>;
	/** What Monopane answers as it is written (the agent), as its reply, to hand on to the browser. */
	stream(path: string, body: unknown): Promise<Response>;
}

/** One page of a list, as Monopane answers it. */
export interface Page<T> {
	data: T[];
	nextCursor: string | null;
	hasMore: boolean;
}

/** An API for this request's admin. Paths are relative to the project: `/courses`. */
export function adminApi(config: Config, session: AdminSession): AdminApi {
	const base = `${config.apiUrl.replace(/\/$/, "")}/projects/${config.projectId}`;

	async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
		const response = await call(method, path, body);
		return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
	}

	/** Monopane's reply to a request, once it is known to be a success. */
	async function call(
		method: string,
		path: string,
		body?: unknown,
		accept?: string,
	): Promise<Response> {
		// The admin's own bookmark (lib/bookmark.ts): a read is answered by a
		// nearby copy of the database that has every change they made.
		const bookmark = bookmarkFor(method);
		const response = await fetch(`${base}${path}`, {
			method,
			headers: {
				Authorization: `Bearer ${session.token}`,
				...(bookmark ? { [BOOKMARK_HEADER]: bookmark } : {}),
				...(accept ? { Accept: accept } : {}),
				...(body === undefined ? {} : { "Content-Type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		});
		noteBookmark(response, bookmark);
		if (response.status === 401) throw new AdminSignedOut();
		if (!response.ok) {
			const reply = (await response.json().catch(() => null)) as {
				error?: { message?: unknown; code?: unknown; details?: unknown };
			} | null;
			const message = reply?.error?.message;
			throw new AdminRequestFailed(
				response.status,
				reply?.error?.code === "APPROVAL_REQUIRED"
					? APPROVAL_REQUIRED
					: reply?.error?.code === "NAMES_HIDDEN"
						? NAMES_HIDDEN
						: reply?.error?.code === "STEP_OUTDATED" && typeof message === "string"
							? // Plain already, but for the title someone gave what it names ("API keys").
								message
							: // In plain words: Monopane's own message is written for whoever calls it.
								plainRefusal(response.status, typeof message === "string" ? message : null),
				refusedFields(reply?.error?.details),
				typeof reply?.error?.code === "string" ? reply.error.code : null,
				reply?.error?.details ?? null,
			);
		}
		return response;
	}

	const withQuery = (path: string, query?: Record<string, string | number | undefined>) => {
		const params = new URLSearchParams();
		for (const [name, value] of Object.entries(query ?? {})) {
			if (value !== undefined) params.set(name, String(value));
		}
		const text = params.toString();
		return text ? `${path}?${text}` : path;
	};

	return {
		get: (path, query) => request("GET", withQuery(path, query)),
		send: (method, path, body) => request(method, path, body),
		stream: (path, body) => call("POST", path, body, "text/event-stream"),
		download: (path, query, accept) => call("GET", withQuery(path, query), undefined, accept),
		async all<T>(path: string, query?: Record<string, string | number | undefined>) {
			const items: T[] = [];
			let cursor: string | undefined;
			do {
				const page = await request<Page<T>>(
					"GET",
					withQuery(path, { ...query, limit: 100, cursor }),
				);
				items.push(...page.data);
				cursor = page.hasMore && page.nextCursor ? page.nextCursor : undefined;
			} while (cursor);
			return items;
		},
	};
}

/** The most values one list filter of Monopane's user list takes. */
const USERS_AT_ONCE = 100;

/**
 * The users these IDs name: a request for each hundred, never one per
 * person, so a page stays within the requests a Worker may make. An ID that
 * names nobody (a user deleted since) maps to null, and so does every ID
 * when Monopane refuses the read (a role that may not read people): the page
 * still shows its rows.
 */
export async function usersById<T extends { id: string }>(
	api: AdminApi,
	ids: Iterable<string>,
): Promise<Map<string, T | null>> {
	const wanted = [...new Set(ids)];
	const found = new Map<string, T | null>(wanted.map((id) => [id, null]));
	const pages = [];
	for (let start = 0; start < wanted.length; start += USERS_AT_ONCE) {
		const slice = wanted.slice(start, start + USERS_AT_ONCE);
		pages.push(api.get<Page<T>>("/users", { ids: slice.join(","), limit: USERS_AT_ONCE }));
	}
	try {
		for (const page of await Promise.all(pages)) {
			for (const user of page.data) found.set(user.id, user);
		}
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
	}
	return found;
}
