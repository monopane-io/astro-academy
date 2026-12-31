/**
 * The user's session: a cookie holding who they are and their Monopane
 * session token, encrypted with SESSION_SECRET as the admin's is
 * (admin/session.ts), so nobody but this server can read, forge or alter it.
 * Nothing is stored on the server. Changing SESSION_SECRET signs everyone out.
 */
import { open, seal } from "./admin/session";
import type { User } from "./auth/types";

/**
 * The session cookie's name. Over https it carries the `__Host-` prefix: a
 * browser only accepts such a cookie from this exact host, so a neighbouring
 * site on the same parent domain cannot plant one of its own. Plain http is
 * only ever this machine during development, where the prefix cannot be used.
 */
export function sessionCookieName(url: URL): string {
	return url.protocol === "https:" ? "__Host-site_session" : "site_session";
}
/** 30 days, in seconds: as long as Monopane's session token lasts. */
export const SESSION_MAX_AGE = 60 * 60 * 24 * 30;

/**
 * How often a signed-in user is checked with Monopane, in seconds: someone
 * deactivated in the admin area, or deleted, is signed out within this long.
 */
export const SESSION_CHECK_EVERY = 5 * 60;

/**
 * Turn a user and their token into an encrypted cookie value that expires `maxAge` seconds from
 * `now`, checked with Monopane at `now`.
 */
export async function sealSession(
	user: User,
	token: string,
	secret: string,
	now = Date.now(),
	maxAge = SESSION_MAX_AGE,
): Promise<string> {
	const seconds = Math.floor(now / 1000);
	return seal("user", { user, token, exp: seconds + maxAge, checked: seconds }, secret);
}

/** The user in a cookie value, or null if it is missing, altered or expired. */
export async function openSession(
	value: string | undefined,
	secret: string,
	now = Date.now(),
): Promise<User | null> {
	return (await readSession(value, secret, now))?.user ?? null;
}

/**
 * The session in a cookie value: its user, their token, when it ends and when
 * it was last checked with Monopane (seconds), or null if it is missing,
 * altered or expired, or an older version of this site made it: its person
 * signs in once more.
 */
export async function readSession(
	value: string | undefined,
	secret: string,
	now = Date.now(),
): Promise<{ user: User; token: string; exp: number; checked: number } | null> {
	const data = await open<{
		user?: Partial<User> | null;
		token?: unknown;
		exp?: unknown;
		checked?: unknown;
	}>("user", value, secret);
	if (!data || typeof data.exp !== "number" || data.exp * 1000 <= now) return null;
	const user = data.user;
	if (
		!user ||
		typeof user.id !== "string" ||
		typeof user.name !== "string" ||
		typeof user.email !== "string" ||
		typeof user.userId !== "string" ||
		typeof data.token !== "string"
	) {
		return null;
	}
	return {
		user: {
			id: user.id,
			name: user.name,
			email: user.email,
			userId: user.userId,
			manager: user.manager === true,
		},
		token: data.token,
		exp: data.exp,
		checked: typeof data.checked === "number" ? data.checked : 0,
	};
}

/**
 * Encrypt any small value into a cookie, under a `purpose` that must match when
 * it is opened, so a value made for one cookie is never accepted as another.
 * Used for the OpenID Connect sign-in's state (auth/oidc.ts).
 */
export async function sealValue(
	purpose: string,
	value: unknown,
	secret: string,
	maxAge: number,
	now = Date.now(),
): Promise<string> {
	return seal(`value:${purpose}`, { value, exp: Math.floor(now / 1000) + maxAge }, secret);
}

/** The value sealed by sealValue for `purpose`, or null if missing, altered, expired or another's. */
export async function openValue(
	purpose: string,
	sealed: string | undefined,
	secret: string,
	now = Date.now(),
): Promise<unknown> {
	const data = await open<{ value?: unknown; exp?: unknown }>(`value:${purpose}`, sealed, secret);
	if (!data || typeof data.exp !== "number" || data.exp * 1000 <= now) return null;
	return data.value ?? null;
}

/**
 * `next` as given to a sign-in hand-off: a path, or a full address on this
 * site (what `return_to` carries), made safe by safeNext. An address on any
 * other site becomes the home page.
 */
export function safeReturn(next: string | null | undefined, origin: string): string {
	if (next && (next === origin || next.startsWith(`${origin}/`))) {
		return safeNext(next.slice(origin.length) || "/");
	}
	return safeNext(next);
}

/** Stands for this site's own origin when checking where `next` leads. */
const HERE = "https://this-site.invalid";

/**
 * Where to send someone after signing in: a path on this site, never another
 * site. Anything else becomes the home page. `next` is resolved the way a
 * browser resolves it, which drops tabs and newlines (so `/<tab>/evil.example`
 * is `//evil.example`), and only an address on this same origin is kept, as
 * its path, query and fragment.
 */
export function safeNext(next: string | null | undefined): string {
	if (!next || !next.startsWith("/") || next.includes("\\")) return "/";
	let url: URL;
	try {
		url = new URL(next, HERE);
	} catch {
		return "/";
	}
	if (url.origin !== HERE) return "/";
	const path = `${url.pathname}${url.search}${url.hash}`;
	return path.startsWith("//") ? "/" : path;
}
