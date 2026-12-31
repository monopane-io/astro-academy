/**
 * Sign-in is an adapter: one small interface, with the way a person proves
 * who they are behind it. Four ship with the starter, chosen by AUTH_MODE:
 * demo.ts and magic-link.ts sign people in with the form on /sign-in;
 * jwt.ts and oidc.ts send them to your own product or identity provider and
 * take them back signed in. To use something else, write another and return
 * it from auth/index.ts.
 */

import type { AuthMode } from "../config";
import type { Translate } from "../i18n";

/** Someone the adapter has identified. `id` must be stable for that person. */
export interface Identity {
	/** Becomes the user's `externalId` in Monopane. */
	id: string;
	name: string;
	email: string;
	/**
	 * Whether the identity provider has checked the email address, when it
	 * says. Kept on the user as `metadata.emailVerified`.
	 */
	emailVerified?: boolean;
	/** Attributes to keep on the user (SSO_METADATA_CLAIMS), merged into its metadata. */
	metadata?: Record<string, unknown>;
}

/** The signed-in person as kept in the session cookie. */
export interface User extends Identity {
	/** The Monopane user (`usr_...`) created for this person at sign-in. */
	userId: string;
	/** Someone reports to them, as last checked: My team is in the navigation. */
	manager?: boolean;
}

export type SignInResult =
	/** The person is identified; sign them in now. */
	| { kind: "signed-in"; identity: Identity }
	/** A link was sent (or would have been); show "check your email". */
	| { kind: "link-sent" }
	/** The form was filled in wrongly, or the email could not be sent; show `message` and let them retry. */
	| { kind: "invalid"; message: string };

export interface SignInForm {
	name: string;
	email: string;
	/** The site's own origin, for building links back to it. */
	origin: string;
	/** Path to return to after signing in. */
	next: string;
	/** The words of the page the form was sent from: its messages, and the sign-in email this site writes. */
	t: Translate;
	/** That page's language, for the email Monopane writes. */
	lang: string;
	/** The academy lets in only people it knows (`signIn.access` `invited`). */
	knownOnly?: boolean;
}

export interface AuthAdapter {
	readonly mode: AuthMode;
	/** False for adapters that must not be used on a real site. */
	readonly forProduction: boolean;
	/**
	 * Handle the sign-in form. Adapters that sign people in elsewhere (jwt,
	 * oidc) show no form and answer "invalid".
	 */
	start(form: SignInForm): Promise<SignInResult>;
	/**
	 * Exchange a one-time token from an emailed link for the person it was
	 * sent to. Returns null if the token is unknown, used or expired. Adapters
	 * that sign in at `start` return null.
	 */
	finish(token: string): Promise<{ identity: Identity; next: string } | null>;
}

/** Key-value storage with expiry. A Cloudflare KV namespace satisfies this. */
export interface TokenStore {
	get(key: string): Promise<string | null>;
	put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
	delete(key: string): Promise<void>;
}

export interface EmailMessage {
	to: string;
	subject: string;
	text: string;
	/** The sign-in link in `text`, for a sender that writes the email itself. */
	link: string;
	/** The site's name, as in `subject`. */
	siteName: string;
	/**
	 * A link the person asked for (the default), or an invitation from the
	 * admin area to someone added there: the email says which.
	 */
	purpose?: "sign_in" | "invitation";
	/** Only to someone the academy already knows (`signIn.access` `invited`), for a sender that can tell. */
	knownOnly?: boolean;
	/** The language to write it in, for a sender that writes the email itself (a BCP 47 tag). */
	language?: string;
}

/** Sends one email. resendSender() in email.ts is the documented one. */
export interface EmailSender {
	send(message: EmailMessage): Promise<void>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * The reference (Monopane's `externalId`) this site's own sign-in gives the
 * person with this address: the same user whether they were added in the
 * admin area first or sign in first. Null where people sign in elsewhere
 * (`jwt`, `oidc`, a company's single sign-on), whose references cannot be
 * known before they sign in.
 */
export function referenceForEmail(mode: AuthMode, email: string): string | null {
	if (mode === "magic-link") return `email:${email}`;
	if (mode === "demo") return `demo:${email}`;
	return null;
}

export function normaliseEmail(value: string): string | null {
	const email = value.trim().toLowerCase();
	return email.length <= 255 && EMAIL.test(email) ? email : null;
}

export function normaliseName(value: string, email: string): string {
	const name = value.trim().replace(/\s+/g, " ").slice(0, 200);
	return name || email.split("@")[0] || "User";
}
