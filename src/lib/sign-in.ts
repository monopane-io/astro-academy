import type { AstroCookieSetOptions, AstroCookies } from "astro";
import type { AuthAdapter, Identity, User } from "./auth/types";
import { type Person, asPerson, bookmarkCookieName, bookmarkCookieOptions } from "./bookmark";
import type { Config } from "./config";
import {
	type Proof,
	createSession,
	managesSomeone,
	setUserLanguage,
	userStanding,
} from "./monopane";
import {
	SESSION_CHECK_EVERY,
	SESSION_MAX_AGE,
	readSession,
	sealSession,
	sessionCookieName,
} from "./session";

/**
 * The attributes of the user's session cookie (the admin's are in
 * admin/session.ts and follow the same rules). It
 * belongs to this hostname alone: there is no `Domain`, so neighbouring sites
 * on the same parent domain never receive it. Scripts cannot read it
 * (`HttpOnly`), it is sent only over https (plain http is only ever
 * localhost during development), and other sites cannot make the browser
 * send it with a form post (`SameSite=Lax`). Signing in and signing out use
 * the same attributes, so the browser replaces exactly this cookie.
 */
export function sessionCookieOptions(
	url: URL,
): Required<Pick<AstroCookieSetOptions, "httpOnly" | "secure" | "sameSite" | "path">> {
	return {
		httpOnly: true,
		secure: url.protocol === "https:",
		sameSite: "lax",
		path: "/",
	};
}

/**
 * True for a request made ahead of a click: this site fetches a link's page
 * while the pointer rests on it, marked `Purpose: prefetch`
 * (src/layouts/Document.astro), and a browser's own prefetch or speculation
 * rule is marked `Sec-Purpose: prefetch`.
 * Starting a sign-in writes a cookie, so a prefetch must never start one: it
 * would run beside the click's own start, and whichever cookie arrived last
 * would hold the other's state, failing the sign-in when the person comes
 * back. See noSignInForPrefetch.
 */
export function isPrefetch(request: Request): boolean {
	const purpose = `${request.headers.get("Sec-Purpose") ?? ""} ${request.headers.get("Purpose") ?? ""}`;
	return /\bprefetch\b/i.test(purpose);
}

/** What a prefetch of a page that starts a sign-in gets: nothing kept, nothing started. */
export function noSignInForPrefetch(): Response {
	return new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
}

/**
 * The cookie that holds a sign-in in progress while the person is away,
 * sealed with SESSION_SECRET: an OpenID Connect sign-in's state, nonce and
 * PKCE verifier (`oidc`, auth/oidc.ts), or a company single sign-on's state
 * and verifier (`sso`, auth/single-sign-on.ts). Same attributes as the
 * session cookie: `SameSite=Lax` still lets the browser send it on the
 * provider's redirect back, which is a top-level GET.
 */
type SignInState = "oidc" | "sso";

function stateCookieName(url: URL, kind: SignInState): string {
	return url.protocol === "https:" ? `__Host-site_${kind}` : `site_${kind}`;
}

/** Keep a sealed sign-in state for `maxAge` seconds. */
export function keepState(
	kind: SignInState,
	cookies: AstroCookies,
	url: URL,
	sealed: string,
	maxAge: number,
): void {
	cookies.set(stateCookieName(url, kind), sealed, { ...sessionCookieOptions(url), maxAge });
}

/** Read the sealed state, leaving it in place (to add another sign-in to it). */
export function readState(kind: SignInState, cookies: AstroCookies, url: URL): string | undefined {
	return cookies.get(stateCookieName(url, kind))?.value;
}

/** Take the sealed state back, once: the cookie is removed as it is read. */
export function takeState(kind: SignInState, cookies: AstroCookies, url: URL): string | undefined {
	const sealed = readState(kind, cookies, url);
	cookies.delete(stateCookieName(url, kind), sessionCookieOptions(url));
	return sealed;
}

/**
 * Set the session cookie for a user Monopane signed in, with the `token` it
 * gave for them. A
 * session kept again after a check keeps its end: give `exp` (seconds).
 */
export async function keepSession(
	user: User,
	token: string,
	config: Config,
	cookies: AstroCookies,
	url: URL,
	exp?: number,
): Promise<void> {
	const now = Date.now();
	const maxAge = exp ? Math.max(1, exp - Math.floor(now / 1000)) : SESSION_MAX_AGE;
	const sealed = await sealSession(user, token, config.sessionSecret, now, maxAge);
	cookies.set(sessionCookieName(url), sealed, { ...sessionCookieOptions(url), maxAge });
}

/**
 * Keeps `language` as the language the user reads (#609): Monopane writes its
 * emails to them in it, and changes nothing when it is theirs already. When
 * it cannot be kept, the page goes on all the same.
 */
export async function keepUserLanguage(userId: string, language: string): Promise<void> {
	try {
		await setUserLanguage(userId, language);
	} catch (error) {
		console.warn("A user's language could not be kept:", error);
	}
}

/**
 * Sign an identified person in: Monopane finds or makes their user and gives
 * their session token, and the session cookie is set. The same for every
 * sign-in adapter: `proof` is what Monopane checks when the site has it, and
 * without it the site's own word is taken (monopane.ts, `createSession`). A
 * user with no language gets the page's (`lang`).
 */
export async function signIn(
	identity: Identity,
	adapter: AuthAdapter,
	config: Config,
	cookies: AstroCookies,
	url: URL,
	lang: string,
	options: { proof?: Proof; knownOnly?: boolean } = {},
): Promise<User> {
	const { user: record, token } = await createSession(identity, {
		emailVerified: adapter.forProduction,
		...options,
	});
	const [manager] = await asPerson({ token }, () =>
		Promise.all([
			managesSomeone(record.id),
			record.language ? null : keepUserLanguage(record.id, lang),
		]),
	);
	const user: User = { ...identity, userId: record.id, manager };
	await keepSession(user, token, config, cookies, url);
	return user;
}

/**
 * Who is signed in, from the session cookie. Every few minutes
 * (SESSION_CHECK_EVERY) the user is checked with Monopane: someone
 * deactivated in the admin area (`ended`) or deleted is signed out; anyone
 * else's session is kept again, with its end unchanged, and whether anyone
 * reports to them (`manager`) asked again. When Monopane cannot
 * be asked, the session stands until the next request. `person` is who the
 * rest of the request asks Monopane as; `checkNow` checks them whenever they
 * were last checked.
 */
export async function currentUser(
	cookies: AstroCookies,
	url: URL,
	config: Config,
	checkNow = false,
): Promise<{ user: User | null; person: Person | null; ended: boolean }> {
	const session = await readSession(
		cookies.get(sessionCookieName(url))?.value,
		config.sessionSecret,
	);
	if (!session) return { user: null, person: null, ended: false };
	const person: Person = { token: session.token };
	if (!checkNow && Math.floor(Date.now() / 1000) - session.checked < SESSION_CHECK_EVERY) {
		return { user: session.user, person, ended: false };
	}
	let standing: Awaited<ReturnType<typeof userStanding>>;
	let manager: boolean;
	try {
		[standing, manager] = await asPerson(person, () =>
			Promise.all([userStanding(session.user.userId), managesSomeone(session.user.userId)]),
		);
	} catch (error) {
		console.warn("A signed-in user could not be checked:", error);
		return { user: session.user, person, ended: false };
	}
	if (standing !== "active") {
		signOut(cookies, url);
		return { user: null, person: null, ended: standing === "deactivated" };
	}
	const user = { ...session.user, manager };
	await keepSession(user, session.token, config, cookies, url, session.exp);
	return { user, person, ended: false };
}

/**
 * The reply that sends someone signed out on the way (deactivated while
 * signed in) to `location`, carrying the cookies that sign them out.
 */
export function signedOutReply(cookies: AstroCookies, location: string): Response {
	const headers = new Headers({ Location: location, "Cache-Control": "no-store" });
	for (const cookie of cookies.headers()) headers.append("Set-Cookie", cookie);
	return new Response(null, { status: 303, headers });
}

export function signOut(cookies: AstroCookies, url: URL): void {
	cookies.delete(sessionCookieName(url), sessionCookieOptions(url));
	cookies.delete(bookmarkCookieName(url, "user"), bookmarkCookieOptions(url));
}

/** The sign-in page's address, remembering where the person was going. */
export function signInUrl(next: string): string {
	return `/sign-in?next=${encodeURIComponent(next)}`;
}

/**
 * What a signed-out visitor still opens in a closed academy (`signIn.access`
 * other than `open`): signing in and out, the admin area (it has its own
 * sign-in), the check page of a certificate or a certification's award and its
 * Open Badge (the people who check one have no account), a review link and an
 * assessor's link to sign (its token is its key).
 */
const OPEN_WHEN_CLOSED = [
	/^\/sign-in\/?$/,
	/^\/sign-out\/?$/,
	/^\/signed-out\/?$/,
	/^\/auth\//,
	/^\/admin(\/|$)/,
	/^\/credentials\//,
	/^\/certifications\/awards\//,
	/^\/review\//,
	/^\/sign-off\//,
];

export function staysOpen(pathname: string): boolean {
	return OPEN_WHEN_CLOSED.some((pattern) => pattern.test(pathname));
}

/**
 * A closed academy's answer to a signed-out visitor anywhere else: the
 * sign-in, then back where they were going. Nothing about a course, a path
 * or a person; never kept by a cache, never listed by a search engine.
 */
export function closedReply(url: URL): Response {
	return new Response(null, {
		status: 303,
		headers: {
			Location: signInUrl(`${url.pathname}${url.search}`),
			"Cache-Control": "private, no-store",
			"X-Robots-Tag": "noindex",
		},
	});
}
