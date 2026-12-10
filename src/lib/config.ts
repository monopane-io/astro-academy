/**
 * The site's settings, read from the Worker's environment.
 *
 * Three are required: MONOPANE_API_KEY, MONOPANE_PROJECT_ID and SESSION_SECRET.
 * The rest have defaults, or are needed only by the sign-in mode that uses them.
 * This file has no imports on purpose, so it can be tested anywhere.
 */

/** How users sign in. See src/lib/auth/ and the README. */
export type AuthMode = "demo" | "magic-link" | "jwt" | "oidc";

const AUTH_MODES: readonly AuthMode[] = ["demo", "magic-link", "jwt", "oidc"];

/** Who sends the sign-in email: your own Resend account, or Monopane when it hosts the site. */
export type EmailVia = "resend" | "monopane";

export interface Config {
	apiKey: string;
	projectId: string;
	sessionSecret: string;
	/** Monopane environment the site reads from. */
	environment: string;
	apiUrl: string;
	authMode: AuthMode;
	siteName: string;
	/** One line under the site name on the home page. */
	tagline: string;
	emailVia: EmailVia;
	resendApiKey: string | null;
	emailFrom: string | null;
	/** AUTH_MODE=jwt: the key your product signs its hand-off tokens with (HS256). */
	ssoJwtSecret: string | null;
	/** AUTH_MODE=jwt: where to send someone who is not signed in. */
	ssoLoginUrl: string | null;
	/** AUTH_MODE=oidc: your OpenID provider and this site's client there. */
	oidcIssuer: string | null;
	oidcClientId: string | null;
	oidcClientSecret: string | null;
	oidcScopes: string;
	/** Claims from the token kept on the user's metadata, by name (jwt and oidc). */
	ssoMetadataClaims: string[];
	/** TOKEN_SIGN_IN=on: POST /auth/token signs in with a Monopane user token (auth/token.ts). */
	tokenSignIn: boolean;
	/**
	 * Set when Monopane runs the academy from a template (MONOPANE_TEMPLATE):
	 * its settings are read from Monopane (src/lib/settings.ts). Null for
	 * your own copy.
	 */
	template: string | null;
	/** The template's version this academy is (MONOPANE_TEMPLATE_VERSION); null for your own copy. */
	templateVersion: string | null;
	/** A preview deployment (MONOPANE_DEPLOYMENT_TARGET=preview) shows the settings' draft. */
	preview: boolean;
	/**
	 * Built by Monopane from the academy's own source, whose stylesheet holds
	 * its look (MONOPANE_OWN_LOOK=1, Import brand's): the colours, typeface
	 * and corners are the stylesheet's, never the settings'.
	 */
	ownLook: boolean;
	/**
	 * Set when Monopane serves this as the project's production
	 * (MONOPANE_DEPLOYMENT_TARGET=production): the deployment's own permanent
	 * address (MONOPANE_DEPLOYMENT_HOST). Its other addresses, the project's
	 * own, also carry the project's connector for users at `/mcp`
	 * (lib/agent.ts); this one does not. Null otherwise.
	 */
	productionDeploymentHost: string | null;
	/**
	 * Where this academy's preview runs (PREVIEW_URL), when Monopane does not
	 * say: for running both copies on one machine. Null: Monopane's preview
	 * address, once it has one.
	 */
	previewUrl: string | null;
}

/** The shortest SSO_JWT_SECRET, in bytes: the length of the HS256 hash. */
export const MIN_SSO_JWT_SECRET_BYTES = 32;

/** Thrown when the site cannot run as configured. `problems` are safe to show. */
export class SetupError extends Error {
	constructor(readonly problems: string[]) {
		super(problems.join(" "));
		this.name = "SetupError";
	}
}

type RawEnv = Record<string, unknown>;

function text(env: RawEnv, name: string): string {
	const value = env[name];
	return typeof value === "string" ? value.trim() : "";
}

export function readConfig(env: RawEnv): Config {
	const problems: string[] = [];

	const apiKey = text(env, "MONOPANE_API_KEY");
	if (!apiKey) problems.push("MONOPANE_API_KEY is not set.");

	// MONOPANE_TENANT_ID is the older name of the same setting; a site that
	// still has it set keeps working.
	const projectId = text(env, "MONOPANE_PROJECT_ID") || text(env, "MONOPANE_TENANT_ID");
	if (!projectId) problems.push("MONOPANE_PROJECT_ID is not set.");

	const sessionSecret = text(env, "SESSION_SECRET");
	if (!sessionSecret) problems.push("SESSION_SECRET is not set.");
	else if (sessionSecret.length < 32) {
		problems.push("SESSION_SECRET is too short. Use at least 32 random characters.");
	}

	const rawMode = text(env, "AUTH_MODE") || "demo";
	const known = (AUTH_MODES as readonly string[]).includes(rawMode);
	if (!known) {
		problems.push(`AUTH_MODE is "${rawMode}". Use "demo", "magic-link", "jwt" or "oidc".`);
	}
	const authMode = (known ? rawMode : "demo") as AuthMode;

	const resendApiKey = text(env, "RESEND_API_KEY") || null;
	const emailFrom = text(env, "EMAIL_FROM") || null;
	// With a Resend account of your own, that is what sends. EMAIL_VIA=monopane
	// is set for you when Monopane hosts the site and you have none.
	const rawVia = text(env, "EMAIL_VIA");
	if (rawVia && rawVia !== "resend" && rawVia !== "monopane") {
		problems.push(`EMAIL_VIA is "${rawVia}". Use "resend" or "monopane".`);
	}
	const emailVia: EmailVia =
		rawVia === "monopane" && !resendApiKey && !emailFrom ? "monopane" : "resend";
	if (authMode === "magic-link" && emailVia === "resend") {
		if (!resendApiKey) problems.push("AUTH_MODE is magic-link but RESEND_API_KEY is not set.");
		if (!emailFrom) problems.push("AUTH_MODE is magic-link but EMAIL_FROM is not set.");
	}
	if ((authMode === "magic-link" || authMode === "jwt") && !env.MAGIC_LINKS) {
		problems.push(`AUTH_MODE is ${authMode} but the MAGIC_LINKS KV binding is missing.`);
	}

	// Single sign-on with your own product (jwt) or identity provider (oidc).
	const ssoJwtSecret = text(env, "SSO_JWT_SECRET") || null;
	if (authMode === "jwt") {
		if (!ssoJwtSecret) problems.push("AUTH_MODE is jwt but SSO_JWT_SECRET is not set.");
		else if (new TextEncoder().encode(ssoJwtSecret).length < MIN_SSO_JWT_SECRET_BYTES) {
			problems.push(
				`SSO_JWT_SECRET is too short. Use at least ${MIN_SSO_JWT_SECRET_BYTES} random characters.`,
			);
		}
	}
	const ssoLoginUrl = text(env, "SSO_LOGIN_URL") || null;
	if (ssoLoginUrl && !webAddress(ssoLoginUrl)) {
		problems.push("SSO_LOGIN_URL is not an https:// address.");
	}

	// Kept exactly as given: a provider may end its issuer with "/" (Auth0 does).
	const oidcIssuer = text(env, "OIDC_ISSUER") || null;
	const oidcClientId = text(env, "OIDC_CLIENT_ID") || null;
	const oidcClientSecret = text(env, "OIDC_CLIENT_SECRET") || null;
	const oidcScopes = text(env, "OIDC_SCOPES").replace(/\s+/g, " ") || "openid email profile";
	if (authMode === "oidc") {
		if (!oidcIssuer) problems.push("AUTH_MODE is oidc but OIDC_ISSUER is not set.");
		else if (!webAddress(oidcIssuer)) problems.push("OIDC_ISSUER is not an https:// address.");
		if (!oidcClientId) problems.push("AUTH_MODE is oidc but OIDC_CLIENT_ID is not set.");
		if (!oidcClientSecret) problems.push("AUTH_MODE is oidc but OIDC_CLIENT_SECRET is not set.");
		if (!oidcScopes.split(" ").includes("openid")) {
			problems.push('OIDC_SCOPES must include "openid".');
		}
	}

	const ssoMetadataClaims = text(env, "SSO_METADATA_CLAIMS")
		.split(/[\s,]+/)
		.filter(Boolean);
	const badClaim = ssoMetadataClaims.find((name) => !/^[A-Za-z0-9_.:/-]{1,100}$/.test(name));
	if (badClaim)
		problems.push(`SSO_METADATA_CLAIMS names "${badClaim}", which is not a claim name.`);

	if (problems.length > 0) throw new SetupError(problems);

	return {
		apiKey,
		projectId,
		sessionSecret,
		environment: text(env, "MONOPANE_ENVIRONMENT") || "production",
		apiUrl: (text(env, "MONOPANE_API_URL") || "https://api.monopane.io").replace(/\/+$/, ""),
		authMode,
		siteName: text(env, "SITE_NAME") || "Site",
		tagline: text(env, "SITE_TAGLINE") || "Courses to help you get the most out of the product.",
		emailVia,
		resendApiKey,
		emailFrom,
		ssoJwtSecret,
		ssoLoginUrl,
		oidcIssuer,
		oidcClientId,
		oidcClientSecret,
		oidcScopes,
		ssoMetadataClaims,
		tokenSignIn: text(env, "TOKEN_SIGN_IN") === "on",
		template: text(env, "MONOPANE_TEMPLATE") || null,
		templateVersion: text(env, "MONOPANE_TEMPLATE_VERSION") || null,
		preview: text(env, "MONOPANE_DEPLOYMENT_TARGET") === "preview",
		ownLook: text(env, "MONOPANE_OWN_LOOK") === "1",
		productionDeploymentHost:
			text(env, "MONOPANE_DEPLOYMENT_TARGET") === "production"
				? text(env, "MONOPANE_DEPLOYMENT_HOST").toLowerCase() || null
				: null,
		previewUrl: webAddress(text(env, "PREVIEW_URL"))
			? text(env, "PREVIEW_URL").replace(/\/+$/, "")
			: null,
	};
}

/**
 * An https:// address, or http:// on this machine (for trying sign-in
 * against a provider running locally).
 */
function webAddress(value: string): boolean {
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return false;
	}
	if (url.protocol === "https:") return true;
	return url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
