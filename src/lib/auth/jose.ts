/**
 * Just enough of JSON Web Tokens for the two single sign-on adapters, on the
 * Web Crypto API and nothing else: reading a token's three parts, and
 * checking an HS256 signature (jwt.ts) or an RS256 or ES256 one against a
 * provider's published keys (oidc.ts). Every check that decides whether a
 * token is accepted is in those two files, not here.
 */

const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
	let binary = "";
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Null when `value` is not base64url. */
export function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> | null {
	if (!/^[A-Za-z0-9_-]*$/.test(value)) return null;
	try {
		const binary = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
		const bytes = new Uint8Array(new ArrayBuffer(binary.length));
		for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
		return bytes;
	} catch {
		return null;
	}
}

export interface DecodedJwt {
	header: Record<string, unknown>;
	payload: Record<string, unknown>;
	/** The bytes the signature covers: `header.payload`. */
	signed: Uint8Array<ArrayBuffer>;
	signature: Uint8Array<ArrayBuffer>;
}

/** The longest token read, in characters. Anything longer is refused unread. */
const MAX_TOKEN_LENGTH = 16 * 1024;

function jsonObject(part: string): Record<string, unknown> | null {
	const bytes = base64UrlDecode(part);
	if (!bytes) return null;
	try {
		const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
		return value && typeof value === "object" && !Array.isArray(value)
			? (value as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/** A compact JWT's parts, unchecked, or null if it is not one. */
export function decodeJwt(token: string): DecodedJwt | null {
	if (token.length > MAX_TOKEN_LENGTH) return null;
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	const [headerPart, payloadPart, signaturePart] = parts as [string, string, string];
	const header = jsonObject(headerPart);
	const payload = jsonObject(payloadPart);
	const signature = base64UrlDecode(signaturePart);
	if (!header || !payload || !signature) return null;
	return {
		header,
		payload,
		signed: encoder.encode(`${headerPart}.${payloadPart}`),
		signature,
	};
}

/** Whether `signature` is the HMAC-SHA256 of `signed` under `secret`. Constant time. */
export async function verifyHs256(
	secret: string,
	signed: Uint8Array<ArrayBuffer>,
	signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
	const key = await crypto.subtle.importKey(
		"raw",
		encoder.encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["verify"],
	);
	return crypto.subtle.verify("HMAC", key, signature, signed);
}

/** The algorithms an ID token may be signed with, and how Web Crypto names them. */
const ASYMMETRIC = {
	RS256: {
		kty: "RSA",
		import: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
		verify: { name: "RSASSA-PKCS1-v1_5" },
	},
	ES256: {
		kty: "EC",
		import: { name: "ECDSA", namedCurve: "P-256" },
		verify: { name: "ECDSA", hash: "SHA-256" },
	},
} as const;

export type AsymmetricAlg = keyof typeof ASYMMETRIC;

export function isAsymmetricAlg(alg: unknown): alg is AsymmetricAlg {
	return alg === "RS256" || alg === "ES256";
}

/** A public key as a provider publishes it in its JWKS. */
export interface Jwk {
	kty?: string;
	kid?: string;
	use?: string;
	alg?: string;
	crv?: string;
	[member: string]: unknown;
}

/**
 * Whether `signature` over `signed` was made with the private half of `jwk`
 * using `alg`. False, never an error, for a key that does not fit the
 * algorithm.
 */
export async function verifyWithJwk(
	alg: AsymmetricAlg,
	jwk: Jwk,
	signed: Uint8Array<ArrayBuffer>,
	signature: Uint8Array<ArrayBuffer>,
): Promise<boolean> {
	const spec = ASYMMETRIC[alg];
	if (jwk.kty !== spec.kty) return false;
	if (jwk.use !== undefined && jwk.use !== "sig") return false;
	if (jwk.alg !== undefined && jwk.alg !== alg) return false;
	if (alg === "ES256" && jwk.crv !== "P-256") return false;
	try {
		// Only the public members, so a JWKS that wrongly holds a private key cannot sign.
		const { kty, n, e, crv, x, y } = jwk;
		const key = await crypto.subtle.importKey(
			"jwk",
			{ kty, n, e, crv, x, y } as JsonWebKey,
			spec.import,
			false,
			["verify"],
		);
		return await crypto.subtle.verify(spec.verify, key, signature, signed);
	} catch {
		return false;
	}
}

export async function sha256Hex(value: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
	return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** `bytes` random bytes, base64url: for state, nonce and the PKCE verifier. */
export function randomToken(bytes = 32): string {
	return base64UrlEncode(crypto.getRandomValues(new Uint8Array(bytes)));
}

/** The PKCE S256 challenge for a verifier (RFC 7636). */
export async function pkceChallenge(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", encoder.encode(verifier));
	return base64UrlEncode(new Uint8Array(digest));
}
