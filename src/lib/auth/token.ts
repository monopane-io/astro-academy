import { decodeJwt, sha256Hex } from "./jose";
import { JWT_CLOCK_SKEW, JWT_MAX_LIFETIME, isId } from "./jwt";
import { type Identity, type TokenStore, normaliseEmail, normaliseName } from "./types";

/**
 * Sign-in with a Monopane user token (TOKEN_SIGN_IN=on), for tests and
 * monitoring that cannot read an emailed link: a script makes a user token
 * with a key that has `users:write` and posts it to
 *
 *   POST https://<this site>/auth/token   token=<user token>&next=<path>
 *
 * The site cannot check the token's signature (only Monopane has the key),
 * so it reads the user with the token itself: Monopane answers only for a
 * good token of a user of this site's project and environment. The person
 * signed in is that user, by their own `externalId`, email and name.
 *
 * A token is taken while it is at most 5 minutes old (its `iat`), once.
 */

/** Why a token was refused. Logged, never shown. */
export type TokenRefusal =
	| "malformed"
	| "agent"
	| "too-old"
	| "replayed"
	| "refused"
	| "no-identity";

/** The parts of a Monopane user this sign-in needs. */
export interface TokenUser {
	externalId?: string | null;
	email?: string | null;
	displayName?: string | null;
}

export interface TokenSignInOptions {
	/** Remembers each token used, until it is too old anyway. The MAGIC_LINKS KV namespace. */
	store: TokenStore;
	/** The user, read with the token itself; null when Monopane refuses it. */
	readUser: (userId: string, token: string) => Promise<TokenUser | null>;
	/** Injected in tests. */
	now?: () => number;
}

export type TokenSignInResult =
	| { ok: true; identity: Identity }
	| { ok: false; reason: TokenRefusal };

export async function verifyUserToken(
	token: string,
	options: TokenSignInOptions,
): Promise<TokenSignInResult> {
	const decoded = decodeJwt(token);
	const sub = decoded?.payload.sub;
	const iat = decoded?.payload.iat;
	if (!decoded || !isId(sub) || typeof iat !== "number" || !Number.isFinite(iat)) {
		return { ok: false, reason: "malformed" };
	}
	// An agent's token (it names its connector grant, `gid`) never becomes a
	// site session: that would outlive the grant and reach what the agent may not.
	if (decoded.payload.gid !== undefined) return { ok: false, reason: "agent" };
	const now = Math.floor((options.now ?? Date.now)() / 1000);
	if (now - iat > JWT_MAX_LIFETIME || iat > now + JWT_CLOCK_SKEW) {
		return { ok: false, reason: "too-old" };
	}

	// Each token works once: user tokens carry no `jti`, so the hash of what
	// is signed (never the signature's spelling) is kept, until the token
	// would be too old (KV keeps nothing for less than 60 s).
	const key = `user-token:${await sha256Hex(token.slice(0, token.lastIndexOf(".")))}`;
	if ((await options.store.get(key)) !== null) return { ok: false, reason: "replayed" };
	await options.store.put(key, "1", {
		expirationTtl: Math.max(60, iat + JWT_MAX_LIFETIME + JWT_CLOCK_SKEW - now),
	});

	let user: TokenUser | null;
	try {
		user = await options.readUser(sub, token);
	} catch {
		user = null; // Monopane could not be asked: the same refusal.
	}
	if (!user) return { ok: false, reason: "refused" };
	const email = user.email ? normaliseEmail(user.email) : null;
	if (!isId(user.externalId) || !email) return { ok: false, reason: "no-identity" };
	return {
		ok: true,
		identity: {
			id: user.externalId,
			email,
			name: normaliseName(user.displayName ?? "", email),
		},
	};
}
