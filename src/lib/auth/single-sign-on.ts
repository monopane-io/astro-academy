/**
 * Single sign-on through a client company's own identity provider, which
 * Monopane runs for the project (AUTH_MODE=magic-link). An academy used by
 * several companies has one connection per company in Monopane, each for
 * the email domains it serves; the people of those domains sign in through
 * their company's Okta, Entra ID or Google Workspace instead of by email.
 *
 * 1. The sign-in form asks Monopane first, with the address typed, this
 *    site's callback, a state and a PKCE challenge (beginSingleSignOn).
 *    When a connection serves the address's domain, the person goes to the
 *    address Monopane gives; otherwise the email link is sent as before.
 * 2. Monopane sends them back to SSO_CALLBACK_PATH with a code and the
 *    state. The state and the verifier were kept in a sealed cookie of this
 *    site's (sign-in.ts), so only this browser can finish the sign-in.
 * 3. The code, the verifier and the same callback are exchanged for the
 *    user (finishSingleSignOn in monopane.ts), who is then signed in here.
 *
 * Monopane makes the user and keeps who they are at their company
 * (`externalId` `sso:<connection>:<their ID there>`); this site never sees
 * the identity provider's answer. A link of your own can start one
 * connection directly: `/sign-in?connection=ssc_...`.
 */

/** Where Monopane sends people back to. The project's addresses plus this path are allowed. */
export const SSO_CALLBACK_PATH = "/auth/sso/callback";

/** How long a sign-in may take at the identity provider, in seconds. */
export const SSO_PENDING_MAX_AGE = 10 * 60;

/** A sign-in in progress, kept in a sealed cookie until Monopane sends the person back. */
export interface SsoPending {
	state: string;
	verifier: string;
	/** Where to go once signed in. */
	next: string;
}

/** What `start` is asked: an address, or one connection. */
export type SsoWho = { email: string } | { connectionId: string };

export interface SsoStartInput {
	email?: string;
	connectionId?: string;
	redirectUri: string;
	state: string;
	codeChallenge: string;
}

function base64url(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The S256 PKCE challenge of a verifier. */
export async function challengeOf(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64url(new Uint8Array(digest));
}

/**
 * Asks Monopane whether the person signs in through their company. Null:
 * no connection serves them, and the site's own sign-in applies. Otherwise
 * where to send the browser, and what to keep until it comes back.
 */
export async function beginSingleSignOn(
	who: SsoWho,
	origin: string,
	next: string,
	start: (input: SsoStartInput) => Promise<string | null>,
): Promise<{ location: string; pending: SsoPending } | null> {
	const state = base64url(crypto.getRandomValues(new Uint8Array(24)));
	const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
	const location = await start({
		...who,
		redirectUri: `${origin}${SSO_CALLBACK_PATH}`,
		state,
		codeChallenge: await challengeOf(verifier),
	});
	return location ? { location, pending: { state, verifier, next } } : null;
}

/** A kept sign-in, read back from its cookie, or null when it is not one. */
export function readSsoPending(value: unknown): SsoPending | null {
	if (!value || typeof value !== "object") return null;
	const { state, verifier, next } = value as Record<string, unknown>;
	if (typeof state !== "string" || typeof verifier !== "string" || typeof next !== "string") {
		return null;
	}
	return { state, verifier, next };
}

/** A connection's ID, as a link of the site's own names it, or null. */
export function connectionIdOf(value: string | null): string | null {
	return value && /^ssc_[a-z0-9]{8,64}$/.test(value) ? value : null;
}
