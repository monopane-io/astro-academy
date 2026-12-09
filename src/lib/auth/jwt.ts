import { decodeJwt, sha256Hex, verifyHs256 } from "./jose";
import {
	type AuthAdapter,
	type Identity,
	type TokenStore,
	normaliseEmail,
	normaliseName,
} from "./types";

/**
 * Signed hand-off (AUTH_MODE=jwt): your product, where the person is already
 * signed in, signs a short-lived token saying who they are and sends their
 * browser to
 *
 *   https://<this site>/auth/jwt?token=<JWT>&next=<path or address on this site>
 *
 * The site checks the token and signs them in. The token is a JWT signed
 * with HS256 under SSO_JWT_SECRET, which only your product and this site
 * know, with these claims:
 *
 *   sub    your ID for the person; becomes the user's externalId
 *   email  their email address
 *   name   their name (optional)
 *   iat    when it was signed, exp when it stops working: at most 5 minutes later
 *   jti    a random ID, different for every token; each works once
 *
 * Someone who opens the sign-in page here is sent to SSO_LOGIN_URL, with
 * `return_to` set to the address they wanted, so your product can send them
 * back with a token.
 */

/** The longest a token may live, from `iat` to `exp`, in seconds. */
export const JWT_MAX_LIFETIME = 5 * 60;
/** How far ahead of this site's clock `iat` (or `nbf`) may be, in seconds. */
export const JWT_CLOCK_SKEW = 60;

/** Why a token was refused. Logged, never shown: the page says only that it did not work. */
export type HandoffRefusal =
	| "malformed"
	| "algorithm"
	| "signature"
	| "claims"
	| "expired"
	| "lifetime"
	| "not-yet-valid"
	| "replayed";

export interface HandoffOptions {
	secret: string;
	/** Remembers each `jti` until its token expires. The MAGIC_LINKS KV namespace. */
	store: TokenStore;
	/** Claims to copy onto the user's metadata (SSO_METADATA_CLAIMS). */
	metadataClaims: readonly string[];
	/** Injected in tests. */
	now?: () => number;
}

export type HandoffResult =
	| { ok: true; identity: Identity }
	| { ok: false; reason: HandoffRefusal };

const isTime = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);
/** A subject or token ID: a string of 1 to 255 characters. */
export const isId = (value: unknown): value is string =>
	typeof value === "string" && value.length > 0 && value.length <= 255;

/** The named claims a token carries, for the user's metadata. */
export function pickClaims(
	claims: Record<string, unknown>,
	names: readonly string[],
): Record<string, unknown> | undefined {
	const picked: Record<string, unknown> = {};
	for (const name of names) {
		if (Object.hasOwn(claims, name) && claims[name] !== undefined) picked[name] = claims[name];
	}
	return Object.keys(picked).length > 0 ? picked : undefined;
}

/**
 * Check a hand-off token and say who it signs in. The token is marked used
 * last, after every other check has passed, so only a token that signs
 * someone in is spent.
 */
export async function verifyHandoff(
	token: string,
	options: HandoffOptions,
): Promise<HandoffResult> {
	const decoded = decodeJwt(token);
	if (!decoded) return { ok: false, reason: "malformed" };
	const { header, payload } = decoded;

	// Exactly HS256: never "none", and never an algorithm an attacker chose.
	if (header.alg !== "HS256" || header.crit !== undefined)
		return { ok: false, reason: "algorithm" };
	if (!(await verifyHs256(options.secret, decoded.signed, decoded.signature))) {
		return { ok: false, reason: "signature" };
	}

	const { sub, email, name, iat, exp, nbf, jti } = payload;
	const address = typeof email === "string" ? normaliseEmail(email) : null;
	if (!isId(sub) || !address || !isTime(iat) || !isTime(exp) || !isId(jti)) {
		return { ok: false, reason: "claims" };
	}
	if (name !== undefined && typeof name !== "string") return { ok: false, reason: "claims" };

	const now = Math.floor((options.now ?? Date.now)() / 1000);
	if (exp <= now) return { ok: false, reason: "expired" };
	if (exp <= iat || exp - iat > JWT_MAX_LIFETIME) return { ok: false, reason: "lifetime" };
	if (iat > now + JWT_CLOCK_SKEW) return { ok: false, reason: "not-yet-valid" };
	if (nbf !== undefined && (!isTime(nbf) || nbf > now + JWT_CLOCK_SKEW)) {
		return { ok: false, reason: "not-yet-valid" };
	}

	// Each token works once. Only a hash of its jti is kept, until it expires
	// (KV keeps nothing for less than 60 seconds).
	const key = `sso-jti:${await sha256Hex(jti)}`;
	if ((await options.store.get(key)) !== null) return { ok: false, reason: "replayed" };
	await options.store.put(key, "1", { expirationTtl: Math.max(60, exp - now) });

	return {
		ok: true,
		identity: {
			id: sub,
			email: address,
			name: normaliseName(name ?? "", address),
			metadata: pickClaims(payload, options.metadataClaims),
		},
	};
}

/**
 * Where the sign-in page sends someone: your product's sign-in, with
 * `return_to` set to the address on this site they wanted. Null when
 * SSO_LOGIN_URL is not set.
 */
export function loginRedirect(
	loginUrl: string | null,
	origin: string,
	next: string,
): string | null {
	if (!loginUrl) return null;
	const url = new URL(loginUrl);
	url.searchParams.set("return_to", new URL(next, origin).href);
	return url.href;
}

/** The adapter for AUTH_MODE=jwt. Sign-in happens at /auth/jwt, not in the form. */
export function createJwtAdapter(): AuthAdapter {
	return {
		mode: "jwt",
		forProduction: true,
		async start(form) {
			return { kind: "invalid", message: form.t("signInForm.fromAccount") };
		},
		async finish() {
			return null;
		},
	};
}
