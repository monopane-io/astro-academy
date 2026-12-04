import type { AstroCookieSetOptions, AstroCookies } from "astro";
import type { AuthAdapter, Identity, User } from "./auth/types";
import { bookmarkCookieName, bookmarkCookieOptions } from "./bookmark";
import type { Config } from "./config";
import { findOrCreateUser } from "./monopane";
import { SESSION_MAX_AGE, sealSession, sessionCookieName } from "./session";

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
 * True for a request the browser makes ahead of a click: a page prefetched on
 * hover (this site prefetches every link) or by a speculation rule. Chromium
 * marks those with `Sec-Purpose: prefetch`, older browsers with `Purpose`.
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
 * The cookie that holds an OpenID Connect sign-in's state, nonce and PKCE
 * verifier while the person is at the provider (auth/oidc.ts), sealed with
 * SESSION_SECRET. Same attributes as the session cookie: `SameSite=Lax`
 * still lets the browser send it on the provider's redirect back, which is
 * a top-level GET.
 */
function oidcCookieName(url: URL): string {
	return url.protocol === "https:" ? "__Host-site_oidc" : "site_oidc";
}

/** Keep a sealed OpenID Connect sign-in state for `maxAge` seconds. */
export function keepOidcState(
	cookies: AstroCookies,
	url: URL,
	sealed: string,
	maxAge: number,
): void {
	cookies.set(oidcCookieName(url), sealed, { ...sessionCookieOptions(url), maxAge });
}

/** Read the sealed state, leaving it in place (to add another sign-in to it). */
export function readOidcState(cookies: AstroCookies, url: URL): string | undefined {
	return cookies.get(oidcCookieName(url))?.value;
}

/** Take the sealed state back, once: the cookie is removed as it is read. */
export function takeOidcState(cookies: AstroCookies, url: URL): string | undefined {
	const sealed = cookies.get(oidcCookieName(url))?.value;
	cookies.delete(oidcCookieName(url), sessionCookieOptions(url));
	return sealed;
}

/**
 * The cookie that holds a single sign-on's state, PKCE verifier and where to
 * go next while the person is at their company's identity provider
 * (auth/single-sign-on.ts), sealed with SESSION_SECRET. One at a time.
 */
function ssoCookieName(url: URL): string {
	return url.protocol === "https:" ? "__Host-site_sso" : "site_sso";
}

export function keepSsoState(
	cookies: AstroCookies,
	url: URL,
	sealed: string,
	maxAge: number,
): void {
	cookies.set(ssoCookieName(url), sealed, { ...sessionCookieOptions(url), maxAge });
}

/** Take the sealed state back, once: the cookie is removed as it is read. */
export function takeSsoState(cookies: AstroCookies, url: URL): string | undefined {
	const sealed = cookies.get(ssoCookieName(url))?.value;
	cookies.delete(ssoCookieName(url), sessionCookieOptions(url));
	return sealed;
}

/** Set the session cookie for a user Monopane has already made or found. */
export async function keepSession(
	user: User,
	config: Config,
	cookies: AstroCookies,
	url: URL,
): Promise<void> {
	cookies.set(sessionCookieName(url), await sealSession(user, config.sessionSecret), {
		...sessionCookieOptions(url),
		maxAge: SESSION_MAX_AGE,
	});
}

/**
 * Sign an identified person in: find or create their user in Monopane and
 * set the session cookie. The same for every sign-in adapter.
 */
export async function signIn(
	identity: Identity,
	adapter: AuthAdapter,
	config: Config,
	cookies: AstroCookies,
	url: URL,
): Promise<User> {
	const record = await findOrCreateUser(identity, { emailVerified: adapter.forProduction });
	const user: User = { ...identity, userId: record.id };
	await keepSession(user, config, cookies, url);
	return user;
}

export function signOut(cookies: AstroCookies, url: URL): void {
	cookies.delete(sessionCookieName(url), sessionCookieOptions(url));
	cookies.delete(bookmarkCookieName(url, "user"), bookmarkCookieOptions(url));
}

/** The sign-in page's address, remembering where the person was going. */
export function signInUrl(next: string): string {
	return `/sign-in?next=${encodeURIComponent(next)}`;
}
