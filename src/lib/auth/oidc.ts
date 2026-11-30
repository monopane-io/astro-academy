import { safeNext } from "../session";
import {
	type Jwk,
	decodeJwt,
	isAsymmetricAlg,
	pkceChallenge,
	randomToken,
	verifyWithJwk,
} from "./jose";
import { pickClaims } from "./jwt";
import { type AuthAdapter, type Identity, normaliseEmail, normaliseName } from "./types";

/**
 * OpenID Connect (AUTH_MODE=oidc): sign in with any OpenID provider (Auth0,
 * Okta, Microsoft Entra ID, Google, Clerk, WorkOS, your own). The sign-in
 * page sends the person to the provider; the provider sends them back to
 * /auth/oidc/callback with a code, which the site exchanges for an ID token
 * and checks.
 *
 * The authorization code flow with PKCE (S256), `state` and `nonce`. The
 * provider is found from OIDC_ISSUER by discovery
 * (`/.well-known/openid-configuration`); the ID token's signature is checked
 * against the provider's published keys (RS256 or ES256), and its issuer,
 * audience, expiry and nonce against what this site sent.
 *
 * Register this site with the provider as a confidential web client, with
 * the redirect address https://<this site>/auth/oidc/callback.
 */

export interface OidcSettings {
	issuer: string;
	clientId: string;
	clientSecret: string;
	scopes: string;
	metadataClaims: readonly string[];
}

export interface OidcDeps {
	/** Injected in tests. */
	fetch?: typeof fetch;
	now?: () => number;
}

/** What the sign-in keeps in a cookie between leaving for the provider and coming back. */
export interface OidcPending {
	state: string;
	nonce: string;
	verifier: string;
	next: string;
}

/** How long someone has at the provider before the sign-in must start again, in seconds. */
export const OIDC_PENDING_MAX_AGE = 10 * 60;
/** How far the provider's clock may be from this site's, in seconds. */
export const OIDC_CLOCK_SKEW = 60;
/** How long the provider's configuration and keys are kept, in milliseconds. */
const CACHE_MS = 60 * 60 * 1000;

/** Why a sign-in failed. Logged, never shown. */
export type OidcRefusal =
	| "unavailable"
	| "provider-error"
	| "state"
	| "token"
	| "signature"
	| "issuer"
	| "audience"
	| "expired"
	| "nonce"
	| "claims";

export type OidcResult =
	| { ok: true; identity: Identity; next: string }
	| { ok: false; reason: OidcRefusal; detail?: string };

interface Discovery {
	issuer: string;
	authorization_endpoint: string;
	token_endpoint: string;
	jwks_uri: string;
	userinfo_endpoint?: string;
	token_endpoint_auth_methods_supported?: string[];
}

class Unavailable extends Error {}

/** Per Worker instance: the provider's configuration and keys, by issuer. */
const discoveries = new Map<string, { at: number; value: Discovery }>();
const keySets = new Map<string, { at: number; keys: Jwk[] }>();

/** Forget the cached configuration and keys. For tests. */
export function forgetProviders(): void {
	discoveries.clear();
	keySets.clear();
}

/** An https:// address, or http:// on this machine when the issuer is too. */
function endpoint(value: unknown, issuer: string): string {
	if (typeof value !== "string") throw new Unavailable("an endpoint is missing");
	const url = new URL(value);
	const local = new URL(issuer).protocol === "http:";
	if (url.protocol !== "https:" && !(local && url.protocol === "http:")) {
		throw new Unavailable(`${value} is not https`);
	}
	return url.href;
}

async function getJson(
	doFetch: typeof fetch,
	url: string,
	init?: RequestInit,
): Promise<Record<string, unknown>> {
	let response: Response;
	try {
		response = await doFetch(url, {
			...init,
			headers: { Accept: "application/json", ...init?.headers },
		});
	} catch (error) {
		throw new Unavailable(`${url} could not be reached: ${String(error)}`);
	}
	if (!response.ok) throw new Unavailable(`${url} answered ${response.status}`);
	const body: unknown = await response.json().catch(() => null);
	if (!body || typeof body !== "object") throw new Unavailable(`${url} did not answer JSON`);
	return body as Record<string, unknown>;
}

async function discover(
	settings: OidcSettings,
	doFetch: typeof fetch,
	now: number,
): Promise<Discovery> {
	const hit = discoveries.get(settings.issuer);
	if (hit && now - hit.at < CACHE_MS) return hit.value;
	const base = settings.issuer.endsWith("/") ? settings.issuer : `${settings.issuer}/`;
	const doc = await getJson(doFetch, `${base}.well-known/openid-configuration`);
	// The provider must name itself exactly as configured (OpenID Connect Discovery, 4.3).
	if (doc.issuer !== settings.issuer) {
		throw new Unavailable(
			`the provider calls itself ${String(doc.issuer)}, not ${settings.issuer}`,
		);
	}
	const value: Discovery = {
		issuer: settings.issuer,
		authorization_endpoint: endpoint(doc.authorization_endpoint, settings.issuer),
		token_endpoint: endpoint(doc.token_endpoint, settings.issuer),
		jwks_uri: endpoint(doc.jwks_uri, settings.issuer),
		userinfo_endpoint:
			doc.userinfo_endpoint === undefined
				? undefined
				: endpoint(doc.userinfo_endpoint, settings.issuer),
		token_endpoint_auth_methods_supported: Array.isArray(doc.token_endpoint_auth_methods_supported)
			? (doc.token_endpoint_auth_methods_supported as string[])
			: undefined,
	};
	discoveries.set(settings.issuer, { at: now, value });
	return value;
}

async function providerKeys(
	jwksUri: string,
	doFetch: typeof fetch,
	now: number,
	fresh: boolean,
): Promise<Jwk[]> {
	const hit = keySets.get(jwksUri);
	if (hit && !fresh && now - hit.at < CACHE_MS) return hit.keys;
	// A key we do not know may be a new one: look again, but not more than once a minute.
	if (hit && fresh && now - hit.at < 60_000) return hit.keys;
	const doc = await getJson(doFetch, jwksUri);
	const keys = Array.isArray(doc.keys) ? (doc.keys as Jwk[]) : [];
	keySets.set(jwksUri, { at: now, keys });
	return keys;
}

const isId = (value: unknown): value is string =>
	typeof value === "string" && value.length > 0 && value.length <= 255;

/** The person's name from standard claims, best first. */
function nameFrom(claims: Record<string, unknown>): string {
	if (typeof claims.name === "string" && claims.name.trim()) return claims.name;
	const parts = [claims.given_name, claims.family_name].filter(
		(part): part is string => typeof part === "string" && part.trim() !== "",
	);
	if (parts.length > 0) return parts.join(" ");
	return typeof claims.preferred_username === "string" ? claims.preferred_username : "";
}

export function createOidcClient(settings: OidcSettings, deps: OidcDeps = {}) {
	const doFetch = deps.fetch ?? fetch;
	const now = deps.now ?? Date.now;

	return {
		/**
		 * Start signing in: where to send the browser, and what to keep in a
		 * cookie until it comes back.
		 */
		async begin(origin: string, next: string): Promise<{ location: string; pending: OidcPending }> {
			const provider = await discover(settings, doFetch, now());
			const pending: OidcPending = {
				state: randomToken(),
				nonce: randomToken(),
				verifier: randomToken(48),
				next: safeNext(next),
			};
			const url = new URL(provider.authorization_endpoint);
			url.searchParams.set("response_type", "code");
			url.searchParams.set("client_id", settings.clientId);
			url.searchParams.set("redirect_uri", callbackUrl(origin));
			url.searchParams.set("scope", settings.scopes);
			url.searchParams.set("state", pending.state);
			url.searchParams.set("nonce", pending.nonce);
			url.searchParams.set("code_challenge", await pkceChallenge(pending.verifier));
			url.searchParams.set("code_challenge_method", "S256");
			return { location: url.href, pending };
		},

		/**
		 * Finish signing in, from the provider's redirect back to the callback.
		 * `pending` is what begin() kept, or null when there is none (it
		 * expired, or this callback was already used).
		 */
		async finish(callback: URL, pending: OidcPending | null): Promise<OidcResult> {
			const error = callback.searchParams.get("error");
			if (error) return { ok: false, reason: "provider-error", detail: error.slice(0, 100) };
			const state = callback.searchParams.get("state");
			const code = callback.searchParams.get("code");
			if (!pending || !state || state !== pending.state) return { ok: false, reason: "state" };
			if (!code) return { ok: false, reason: "token", detail: "no code" };

			try {
				const provider = await discover(settings, doFetch, now());
				const tokens = await exchange(provider, callback.origin, code, pending.verifier);
				if (!tokens) return { ok: false, reason: "token" };
				const checked = await checkIdToken(provider, tokens.idToken, pending.nonce);
				if (!checked.ok) return checked;

				let claims = checked.claims;
				// Some providers leave the email out of the ID token; ask for it.
				if (typeof claims.email !== "string" && provider.userinfo_endpoint && tokens.accessToken) {
					const info = await getJson(doFetch, provider.userinfo_endpoint, {
						headers: { Authorization: `Bearer ${tokens.accessToken}` },
					});
					if (info.sub !== claims.sub)
						return { ok: false, reason: "claims", detail: "userinfo sub" };
					claims = { ...info, ...claims };
				}

				const email = typeof claims.email === "string" ? normaliseEmail(claims.email) : null;
				if (!isId(claims.sub) || !email) {
					return { ok: false, reason: "claims", detail: "sub or email" };
				}
				const verified = claims.email_verified === true || claims.email_verified === "true";
				return {
					ok: true,
					next: safeNext(pending.next),
					identity: {
						id: claims.sub,
						email,
						name: normaliseName(nameFrom(claims), email),
						emailVerified: verified,
						metadata: pickClaims(claims, settings.metadataClaims),
					},
				};
			} catch (cause) {
				if (cause instanceof Unavailable) {
					return { ok: false, reason: "unavailable", detail: cause.message };
				}
				throw cause;
			}
		},
	};

	async function exchange(
		provider: Discovery,
		origin: string,
		code: string,
		verifier: string,
	): Promise<{ idToken: string; accessToken: string | null } | null> {
		const body = new URLSearchParams({
			grant_type: "authorization_code",
			code,
			redirect_uri: callbackUrl(origin),
			code_verifier: verifier,
		});
		const headers: Record<string, string> = {
			"Content-Type": "application/x-www-form-urlencoded",
			Accept: "application/json",
		};
		// client_secret_basic unless the provider says it does not take it (RFC 6749, 2.3.1).
		const methods = provider.token_endpoint_auth_methods_supported;
		if (!methods || methods.includes("client_secret_basic")) {
			const id = encodeURIComponent(settings.clientId);
			const secret = encodeURIComponent(settings.clientSecret);
			headers.Authorization = `Basic ${btoa(`${id}:${secret}`)}`;
		} else {
			body.set("client_id", settings.clientId);
			body.set("client_secret", settings.clientSecret);
		}
		let response: Response;
		try {
			response = await doFetch(provider.token_endpoint, { method: "POST", headers, body });
		} catch (error) {
			throw new Unavailable(`the token endpoint could not be reached: ${String(error)}`);
		}
		// A used or unknown code is refused here (invalid_grant).
		if (!response.ok) return null;
		const tokens = (await response.json().catch(() => null)) as Record<string, unknown> | null;
		if (!tokens || typeof tokens.id_token !== "string") return null;
		return {
			idToken: tokens.id_token,
			accessToken: typeof tokens.access_token === "string" ? tokens.access_token : null,
		};
	}

	async function checkIdToken(
		provider: Discovery,
		idToken: string,
		nonce: string,
	): Promise<{ ok: true; claims: Record<string, unknown> } | { ok: false; reason: OidcRefusal }> {
		const decoded = decodeJwt(idToken);
		if (!decoded) return { ok: false, reason: "claims" };
		const { header, payload } = decoded;
		const alg = header.alg;
		if (!isAsymmetricAlg(alg) || header.crit !== undefined)
			return { ok: false, reason: "signature" };

		const kid = typeof header.kid === "string" ? header.kid : undefined;
		const matching = (keys: Jwk[]) => keys.filter((key) => kid === undefined || key.kid === kid);
		// The keys kept, then, if none of them signed it, the provider's keys
		// now: it may have rotated them since they were read.
		let signed = false;
		for (const fresh of [false, true]) {
			const keys = matching(await providerKeys(provider.jwks_uri, doFetch, now(), fresh));
			for (const key of keys) {
				if (await verifyWithJwk(alg, key, decoded.signed, decoded.signature)) {
					signed = true;
					break;
				}
			}
			if (signed) break;
		}
		if (!signed) return { ok: false, reason: "signature" };

		if (payload.iss !== provider.issuer) return { ok: false, reason: "issuer" };
		const aud = payload.aud;
		const audiences = Array.isArray(aud) ? aud : [aud];
		if (!audiences.includes(settings.clientId)) return { ok: false, reason: "audience" };
		if (audiences.length > 1 && payload.azp !== settings.clientId) {
			return { ok: false, reason: "audience" };
		}
		const seconds = Math.floor(now() / 1000);
		if (typeof payload.exp !== "number" || payload.exp + OIDC_CLOCK_SKEW <= seconds) {
			return { ok: false, reason: "expired" };
		}
		if (typeof payload.iat !== "number" || payload.iat > seconds + OIDC_CLOCK_SKEW) {
			return { ok: false, reason: "expired" };
		}
		if (payload.nonce !== nonce) return { ok: false, reason: "nonce" };
		return { ok: true, claims: payload };
	}
}

/** Where the provider sends people back. Register exactly this with it. */
export function callbackUrl(origin: string): string {
	return `${origin}/auth/oidc/callback`;
}

/**
 * How many sign-ins in progress the cookie keeps. One click can start more
 * than one: the client router fetches /sign-in before the browser loads it,
 * and a person may start in two tabs. Each makes its own state, and the
 * callback uses the one whose state it carries.
 */
export const OIDC_PENDING_KEPT = 3;

/** The sign-ins in progress with `pending` added, newest first. */
export function addPending(list: OidcPending[], pending: OidcPending): OidcPending[] {
	return [pending, ...list.filter((item) => item.state !== pending.state)].slice(
		0,
		OIDC_PENDING_KEPT,
	);
}

/** The sign-ins in progress in a sealed cookie's contents (a list, or one from an older cookie). */
export function readPendingList(value: unknown): OidcPending[] {
	const items = Array.isArray(value) ? value : [value];
	return items
		.map(readPending)
		.filter((item): item is OidcPending => item !== null)
		.slice(0, OIDC_PENDING_KEPT);
}

/** The sign-in a callback's `state` belongs to, or null. */
export function pendingFor(list: OidcPending[], state: string | null): OidcPending | null {
	return state ? (list.find((item) => item.state === state) ?? null) : null;
}

/** Read one sign-in in progress from a sealed cookie's contents. */
export function readPending(value: unknown): OidcPending | null {
	if (!value || typeof value !== "object") return null;
	const { state, nonce, verifier, next } = value as Record<string, unknown>;
	if (
		typeof state !== "string" ||
		typeof nonce !== "string" ||
		typeof verifier !== "string" ||
		typeof next !== "string"
	) {
		return null;
	}
	return { state, nonce, verifier, next };
}

/** The adapter for AUTH_MODE=oidc. Sign-in happens at the provider, not in the form. */
export function createOidcAdapter(): AuthAdapter {
	return {
		mode: "oidc",
		forProduction: true,
		async start() {
			return { kind: "invalid", message: "Sign in with your account." };
		},
		async finish() {
			return null;
		},
	};
}
