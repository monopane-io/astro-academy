/**
 * How long a browser, or a cache in front of the site, may keep a page.
 *
 * The catalogue, a course and a learning path look the same to everyone who
 * is not signed in, and so do the catalogue files for agents and the social
 * cards, so for them the page is marked as shareable for a short while.
 *
 * Anything shown to someone signed in (a user or an admin) holds their
 * progress or their tools, and is never kept anywhere: `private, no-store`.
 * So is every other page, and any reply that sets a cookie. (A page fetched
 * ahead of a click waits for it in its own tab's memory, for a few seconds:
 * src/layouts/Document.astro.)
 */

/** Seconds a signed-out page may be reused. */
export const PUBLIC_PAGE_SECONDS = 10;

export const PUBLIC_PAGE = `public, max-age=${PUBLIC_PAGE_SECONDS}, s-maxage=${PUBLIC_PAGE_SECONDS}`;
export const PRIVATE_PAGE = "private, no-store";

/**
 * For Monopane's page cache only (it takes the header off; #824): past its 10
 * seconds, a signed-out page is answered from the kept copy for up to five
 * minutes while a new one is made behind it, so a visitor may once see a page
 * up to five minutes old.
 */
export const OWN_CACHE_CONTROL = "Monopane-CDN-Cache-Control";
export const PUBLIC_PAGE_FOR_MONOPANE = `s-maxage=${PUBLIC_PAGE_SECONDS}, stale-while-revalidate=300`;

/** The catalogue for agents (lib/catalog.ts): in English whatever the browser asks for. */
const FOR_AGENTS = [/^\/catalog\.json$/, /^\/llms\.txt$/, /^\/search\.json$/];

/** The pages that are the same for every visitor who is not signed in, and the catalogue for agents. */
const SHAREABLE = [
	/^\/$/,
	/^\/courses\/[^/]+\/?$/,
	/^\/paths\/[^/]+\/?$/,
	// Social cards (lib/card.ts): the academy's and each course's and path's.
	/^\/card\.png$/,
	/^\/(courses|paths)\/[^/]+\/card\.png$/,
	...FOR_AGENTS,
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
	/** The academy offers more than one language: a page's is the browser's best match (lib/i18n.ts). */
	languages: boolean;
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
 * (or chooses another language) asks again instead of showing the page it
 * kept. In an academy that offers more than one language, a page also varies
 * on Accept-Language, whose best match is its language when none is chosen
 * (lib/i18n.ts); Monopane's cache in front of the site then does not keep it,
 * as it keys on no language. The catalogue for agents is English, and never
 * varies on it. Returns the reply to send: a copy, when the reply's headers
 * cannot be changed.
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
	if (cacheControl === PUBLIC_PAGE) {
		out.headers.set(OWN_CACHE_CONTROL, PUBLIC_PAGE_FOR_MONOPANE);
		out.headers.append(
			"Vary",
			reply.languages && !FOR_AGENTS.some((pattern) => pattern.test(reply.pathname))
				? "Cookie, Accept-Language"
				: "Cookie",
		);
	}
	return out;
}
