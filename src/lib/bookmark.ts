/**
 * The visitor's bookmark: how far Monopane's database had got the last time
 * this person's pages read or changed something there.
 *
 * Monopane's database has read-only copies around the world. Every answer of
 * the API says how far the database had got (`X-Bookmark`), and a read that
 * sends that back may be answered by the nearest copy that has got as far: so
 * a signed-in person's pages read nearby and still never show less than what
 * they last saw or changed. A read without one is answered by the database's
 * primary, which may be far away: losing the bookmark only makes a page slower.
 *
 * The bookmark is kept in a cookie, not in this server's memory, for two
 * reasons. Every copy of the site (there is one in each place Cloudflare runs
 * it) must see the bookmark of a change another copy just made. And one copy
 * serves many people at once, so the bookmark of the request in hand lives in
 * that request's own storage (`AsyncLocalStorage`), never in a variable shared
 * by every request.
 *
 * Only a signed-in person has one: a user on the user pages, an admin (with a
 * cookie of their own) under /admin. A signed-out page reads without one and
 * sets no cookie, so it stays shareable (lib/caching.ts). Reads of course
 * content that this server keeps for everyone (lib/monopane.ts, `cached`) are
 * made outside any visitor's storage, so they never carry a bookmark either.
 *
 * The cookie holds nothing but the bookmark, which says nothing about the
 * person (it is a position in the database's history) and gives no access.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { AstroCookieSetOptions } from "astro";

/** The header that carries a bookmark, in both directions. */
export const BOOKMARK_HEADER = "X-Bookmark";

/** What a bookmark looks like. Anything else in the cookie is ignored. */
const BOOKMARK = /^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}$/;

/** A day: a bookmark older than that is no use, and the API ignores one it cannot use. */
export const BOOKMARK_MAX_AGE = 60 * 60 * 24;

export function isBookmark(value: string | null | undefined): value is string {
	return typeof value === "string" && BOOKMARK.test(value);
}

/**
 * The cookie's name: the user's, or the admin's under /admin. Over https it
 * carries the `__Host-` prefix, as the session cookies do (lib/session.ts).
 */
export function bookmarkCookieName(url: URL, who: "user" | "admin"): string {
	const name = who === "admin" ? "admin_bookmark" : "site_bookmark";
	return url.protocol === "https:" ? `__Host-${name}` : name;
}

/** Host-only, HttpOnly, Secure over https, SameSite=Lax, on every path. */
export function bookmarkCookieOptions(
	url: URL,
): Required<Pick<AstroCookieSetOptions, "httpOnly" | "secure" | "sameSite" | "path">> {
	return { httpOnly: true, secure: url.protocol === "https:", sameSite: "lax", path: "/" };
}

/** The bookmark of one request to this site, and what Monopane's answers to it said. */
interface Store {
	/** From the visitor's cookie: sent with every read. */
	readonly sent: string | null;
	/** The greatest bookmark an answer carried. */
	latest: string | null;
	/** An answer to a read that sent the bookmark came back behind it (see `bookmarkToKeep`). */
	behind: boolean;
}

const storage = new AsyncLocalStorage<Store>();

/** The later of two bookmarks. They compare as strings, oldest first. */
export function later(a: string | null, b: string | null): string | null {
	if (!a) return b;
	if (!b) return a;
	return b > a ? b : a;
}

/** The storage of one request, with the bookmark from the visitor's cookie, or with none. */
function storeOf(cookie: string | undefined): Store {
	return { sent: isBookmark(cookie) ? cookie : null, latest: null, behind: false };
}

/**
 * Start a signed-in user's reads before `carryBookmark` handles the rest of
 * their request: `start` runs with the bookmark from their cookie. Give what
 * this returns to `carryBookmark` as `ahead`, and the request carries on in
 * the same storage, so what those answers said is kept too.
 */
export function readAheadWithBookmark(cookies: Cookies, url: URL, start: () => void): Store {
	const store = storeOf(cookies.get(bookmarkCookieName(url, "user"))?.value);
	storage.run(store, start);
	return store;
}

/**
 * Run `load` as nobody in particular: what it asks of Monopane is asked with
 * the site's key, carries no bookmark and notes none. For answers kept for every visitor.
 */
export function asNobody<T>(load: () => T): T {
	return storage.exit(() => acting.exit(load));
}

/** The signed-in person a request is made for. */
export interface Person {
	/** Their session token (sign-in.ts): what Monopane is asked with, in place of the site's key. */
	readonly token: string;
	/** Monopane refused the token: they were deactivated, deleted or signed out everywhere. */
	refused?: boolean;
}

const acting = new AsyncLocalStorage<Person>();

/**
 * Run `load` as a signed-in person: what it asks of Monopane is asked with
 * their own token, which reaches their records and nobody else's. The site's
 * key reads the courses and signs people in, and reaches no one's records.
 */
export function asPerson<T>(person: Person | null, load: () => T): T {
	return person ? acting.run(person, load) : load();
}

/**
 * Ask Monopane with the site's own key though someone is signed in: signing
 * a person in, who may be another. The visitor's bookmark stays, so what is
 * read next knows them.
 */
export function asSite<T>(load: () => T): T {
	return acting.exit(load);
}

/** The person the request in hand is made for, if any. */
export function personInHand(): Person | undefined {
	return acting.getStore();
}

/**
 * The bookmark to send with a request to Monopane, if any: only a read carries
 * one. It is the later of the visitor's and the greatest an answer carried
 * so far, so a read after a write in the same request (a form that posts to
 * its page and shows it again) is never answered by a copy behind the write.
 */
export function bookmarkFor(method: string): string | null {
	const store = storage.getStore();
	if (!store?.sent) return null;
	return method === "GET" || method === "HEAD" ? later(store.sent, store.latest) : null;
}

/** Note the bookmark an answer of Monopane's carried, for the request it was made for. */
export function noteBookmark(answer: Response, sent: string | null): void {
	const store = storage.getStore();
	const bookmark = answer.headers.get(BOOKMARK_HEADER)?.trim();
	if (!store || !isBookmark(bookmark)) return;
	store.latest = later(store.latest, bookmark);
	if (sent && bookmark < sent) store.behind = true;
}

/**
 * The bookmark the cookie should hold after the request: the greatest of the
 * one it held and those the answers carried. Never earlier, with one
 * exception: when an answer to a read that sent the bookmark came back behind
 * it, the API could not use the one sent (it is from a history the database
 * no longer has) and answered from the primary. Keeping it would send every
 * read to the primary, so the greatest answer's replaces it.
 */
function bookmarkToKeep(store: Store): string | null {
	if (store.behind) return store.latest;
	return later(store.sent, store.latest);
}

/** A `Set-Cookie` value that keeps `bookmark` for the visitor. */
export function bookmarkCookie(name: string, bookmark: string, url: URL): string {
	const options = bookmarkCookieOptions(url);
	return [
		`${name}=${bookmark}`,
		`Max-Age=${BOOKMARK_MAX_AGE}`,
		`Path=${options.path}`,
		"HttpOnly",
		...(options.secure ? ["Secure"] : []),
		"SameSite=Lax",
	].join("; ");
}

/**
 * Give the reply the visitor's new bookmark, when it moved. A reply that sets
 * it is never kept by a cache. Returns the reply to send: a copy, when the
 * reply's headers cannot be changed.
 */
export function keepBookmark(
	response: Response,
	name: string,
	held: string | undefined,
	bookmark: string | null,
	url: URL,
): Response {
	if (!bookmark || bookmark === held) return response;
	let out = response;
	try {
		out.headers.append("Set-Cookie", bookmarkCookie(name, bookmark, url));
	} catch {
		// A reply made with Response.redirect() has headers that cannot change.
		out = new Response(response.body, response);
		out.headers.append("Set-Cookie", bookmarkCookie(name, bookmark, url));
	}
	out.headers.set("Cache-Control", "private, no-store");
	return out;
}

/** The part of Astro's cookies the bookmark needs. */
interface Cookies {
	get(name: string): { value: string } | undefined;
}

/**
 * Handle a request to this site with the visitor's bookmark: read from their
 * cookie when they are signed in, sent with every read made to Monopane while
 * `handle` runs, and kept in the cookie again when it moved.
 *
 * `who` is whose bookmark it is, `session` the name of that person's session
 * cookie, and `signedIn` whether it held a valid session when the request
 * came in. A request that signs them in (sets the session cookie) keeps the
 * bookmark of what it did; one that signs them out (deletes it) keeps none,
 * and a signed-out page never sets the cookie.
 */
export async function carryBookmark(
	request: {
		cookies: Cookies;
		url: URL;
		who: "user" | "admin";
		session: string;
		signedIn: boolean;
		/** From `readAheadWithBookmark`, when reads were started for this person already. */
		ahead?: Store | null;
	},
	handle: () => Promise<Response>,
): Promise<Response> {
	const { cookies, url } = request;
	const name = bookmarkCookieName(url, request.who);
	const held = cookies.get(name)?.value;
	const sessionBefore = cookies.get(request.session)?.value;
	const store = (request.signedIn && request.ahead) || storeOf(request.signedIn ? held : undefined);
	const result = await storage.run(store, handle);
	const sessionAfter = cookies.get(request.session)?.value;
	const signedInAfter =
		sessionAfter !== undefined &&
		sessionAfter !== "" &&
		(request.signedIn || sessionAfter !== sessionBefore);
	if (!signedInAfter) return result;
	return keepBookmark(result, name, held, bookmarkToKeep(store), url);
}
