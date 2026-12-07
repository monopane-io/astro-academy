/**
 * How long a browser, or a cache in front of the site, may keep a page.
 *
 * The catalogue, a course and a learning path look the same to everyone who
 * is not signed in, and so do the catalogue files for agents, so for them the
 * page is marked as shareable for a short while. That is also what lets a page fetched ahead of time (the client
 * router fetches a link's page when the pointer rests on it) be used when the
 * link is clicked, instead of being fetched again.
 *
 * Anything shown to someone signed in (a user or an admin) holds their
 * progress or their tools, and is never kept anywhere: `private, no-store`.
 * So is every other page, and any reply that sets a cookie.
 */

/** Seconds a signed-out page may be reused. */
export const PUBLIC_PAGE_SECONDS = 10;

export const PUBLIC_PAGE = `public, max-age=${PUBLIC_PAGE_SECONDS}, s-maxage=${PUBLIC_PAGE_SECONDS}`;
export const PRIVATE_PAGE = "private, no-store";

/**
 * The pages that are the same for every visitor who is not signed in, and the
 * catalogue for agents (`/catalog.json`, `/llms.txt`, `/search.json`; lib/catalog.ts).
 */
const SHAREABLE = [
	/^\/$/,
	/^\/courses\/[^/]+\/?$/,
	/^\/paths\/[^/]+\/?$/,
	/^\/catalog\.json$/,
	/^\/llms\.txt$/,
	/^\/search\.json$/,
];

export function isShareablePage(pathname: string): boolean {
	return SHAREABLE.some((pattern) => pattern.test(pathname));
}

export interface PageReply {
	method: string;
	pathname: string;
	status: number;
	/** A user or an admin is signed in. */
	signedIn: boolean;
	/** The reply sets or clears a cookie (`Astro.cookies`, the only way the site does). */
	setsCookie: boolean;
}

/** The Cache-Control a page's reply gets. */
export function pageCacheControl(reply: PageReply): string {
	const shareable =
		!reply.signedIn &&
		(reply.method === "GET" || reply.method === "HEAD") &&
		reply.status === 200 &&
		!reply.setsCookie &&
		isShareablePage(reply.pathname);
	return shareable ? PUBLIC_PAGE : PRIVATE_PAGE;
}

/**
 * Sets Cache-Control on a page's reply, unless the page set it itself. A
 * shareable reply also varies on Cookie, so a browser that signs in or out
 * asks again instead of showing the page it kept. Returns the reply to send:
 * a copy, when the reply's headers cannot be changed.
 */
export function withPageCaching(response: Response, reply: PageReply): Response {
	if (response.headers.has("Cache-Control")) return response;
	const cacheControl = pageCacheControl(reply);
	let out = response;
	try {
		out.headers.set("Cache-Control", cacheControl);
	} catch {
		// A reply made with Response.redirect() has headers that cannot change.
		out = new Response(response.body, response);
		out.headers.set("Cache-Control", cacheControl);
	}
	if (cacheControl === PUBLIC_PAGE) out.headers.append("Vary", "Cookie");
	return out;
}
