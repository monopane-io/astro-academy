import { describe, expect, it } from "vitest";
import { SetupError, readConfig } from "../../src/lib/config";

const base = {
	MONOPANE_API_KEY: "mpk_live_x",
	MONOPANE_PROJECT_ID: "prj_x",
	SESSION_SECRET: "s".repeat(32),
};

function problems(env: Record<string, unknown>): string[] {
	try {
		readConfig(env);
	} catch (error) {
		if (error instanceof SetupError) return error.problems;
		throw error;
	}
	return [];
}

describe("readConfig", () => {
	it("reads the project ID from its older name too", () => {
		const { MONOPANE_PROJECT_ID: id, ...rest } = base;
		expect(readConfig({ ...rest, MONOPANE_TENANT_ID: id }).projectId).toBe(id);
	});

	it("needs only the key, the project and a session secret", () => {
		expect(readConfig(base)).toEqual({
			apiKey: "mpk_live_x",
			projectId: "prj_x",
			sessionSecret: "s".repeat(32),
			environment: "production",
			apiUrl: "https://api.monopane.io",
			authMode: "demo",
			siteName: "Site",
			tagline: "Courses to help you get the most out of the product.",
			emailVia: "resend",
			resendApiKey: null,
			emailFrom: null,
			ssoJwtSecret: null,
			ssoLoginUrl: null,
			oidcIssuer: null,
			oidcClientId: null,
			oidcClientSecret: null,
			oidcScopes: "openid email profile",
			ssoMetadataClaims: [],
			tokenSignIn: false,
			template: null,
			templateVersion: null,
			preview: false,
			ownLook: false,
			productionDeploymentHost: null,
			previewUrl: null,
		});
	});

	it("knows when Monopane runs it from a template, and when it is a preview", () => {
		expect(
			readConfig({ ...base, MONOPANE_TEMPLATE: "academy", MONOPANE_DEPLOYMENT_TARGET: "preview" }),
		).toMatchObject({ template: "academy", preview: true, ownLook: false });
		expect(readConfig({ ...base, MONOPANE_OWN_LOOK: "1" }).ownLook).toBe(true);
		const production = { ...base, MONOPANE_DEPLOYMENT_HOST: "acme-abcd1234.monopane.dev" };
		expect(
			readConfig({ ...production, MONOPANE_DEPLOYMENT_TARGET: "production" })
				.productionDeploymentHost,
		).toBe("acme-abcd1234.monopane.dev");
		expect(
			readConfig({ ...production, MONOPANE_DEPLOYMENT_TARGET: "preview" }).productionDeploymentHost,
		).toBeNull();
		expect(readConfig({ ...base, MONOPANE_DEPLOYMENT_TARGET: "production" })).toMatchObject({
			template: null,
			templateVersion: null,
			preview: false,
		});
	});

	it("takes where the preview runs from PREVIEW_URL, an address and nothing else", () => {
		expect(readConfig({ ...base, PREVIEW_URL: "http://127.0.0.1:4326/" }).previewUrl).toBe(
			"http://127.0.0.1:4326",
		);
		expect(readConfig({ ...base, PREVIEW_URL: "javascript:alert(1)" }).previewUrl).toBeNull();
	});

	it("takes the optional settings", () => {
		const config = readConfig({
			...base,
			MONOPANE_ENVIRONMENT: "staging",
			MONOPANE_API_URL: "http://localhost:8787/",
			SITE_NAME: "Acme Academy",
		});
		expect(config.environment).toBe("staging");
		expect(config.apiUrl).toBe("http://localhost:8787");
		expect(config.siteName).toBe("Acme Academy");
	});

	it("names every missing setting at once", () => {
		expect(problems({})).toEqual([
			"MONOPANE_API_KEY is not set.",
			"MONOPANE_PROJECT_ID is not set.",
			"SESSION_SECRET is not set.",
		]);
	});

	it("refuses a short session secret and an unknown sign-in mode", () => {
		expect(problems({ ...base, SESSION_SECRET: "short" })).toEqual([
			"SESSION_SECRET is too short. Use at least 32 random characters.",
		]);
		expect(problems({ ...base, AUTH_MODE: "password" })).toEqual([
			'AUTH_MODE is "password". Use "demo", "magic-link", "jwt" or "oidc".',
		]);
	});

	it("needs a sender and a token store before magic links can be switched on", () => {
		expect(problems({ ...base, AUTH_MODE: "magic-link" })).toEqual([
			"AUTH_MODE is magic-link but RESEND_API_KEY is not set.",
			"AUTH_MODE is magic-link but EMAIL_FROM is not set.",
			"AUTH_MODE is magic-link but the MAGIC_LINKS KV binding is missing.",
		]);
		const config = readConfig({
			...base,
			AUTH_MODE: "magic-link",
			RESEND_API_KEY: "re_x",
			EMAIL_FROM: "Academy <a@example.com>",
			MAGIC_LINKS: {},
		});
		expect(config.authMode).toBe("magic-link");
		expect(config.emailVia).toBe("resend");
	});

	it("needs a long enough secret and a token store for the jwt hand-off", () => {
		expect(problems({ ...base, AUTH_MODE: "jwt" })).toEqual([
			"AUTH_MODE is jwt but the MAGIC_LINKS KV binding is missing.",
			"AUTH_MODE is jwt but SSO_JWT_SECRET is not set.",
		]);
		// 31 bytes is too short; 32 is enough, counted in bytes, not characters.
		const jwt = { ...base, AUTH_MODE: "jwt", MAGIC_LINKS: {} };
		expect(problems({ ...jwt, SSO_JWT_SECRET: "k".repeat(31) })).toEqual([
			"SSO_JWT_SECRET is too short. Use at least 32 random characters.",
		]);
		expect(problems({ ...jwt, SSO_JWT_SECRET: "é".repeat(16) })).toEqual([]);
		const config = readConfig({
			...jwt,
			SSO_JWT_SECRET: "k".repeat(32),
			SSO_LOGIN_URL: "https://app.example.com/login",
			SSO_METADATA_CLAIMS: "plan, company",
		});
		expect(config).toMatchObject({
			authMode: "jwt",
			ssoJwtSecret: "k".repeat(32),
			ssoLoginUrl: "https://app.example.com/login",
			ssoMetadataClaims: ["plan", "company"],
		});
		expect(problems({ ...jwt, SSO_JWT_SECRET: "k".repeat(32), SSO_LOGIN_URL: "ftp://x" })).toEqual([
			"SSO_LOGIN_URL is not an https:// address.",
		]);
		expect(problems({ ...base, SSO_METADATA_CLAIMS: "plan,a b{" })).toEqual([
			'SSO_METADATA_CLAIMS names "b{", which is not a claim name.',
		]);
	});

	it("turns token sign-in on only with exactly on", () => {
		expect(readConfig({ ...base, TOKEN_SIGN_IN: "on" }).tokenSignIn).toBe(true);
		for (const value of ["", "true", "1", "ON"]) {
			expect(readConfig({ ...base, TOKEN_SIGN_IN: value }).tokenSignIn).toBe(false);
		}
	});

	it("needs an issuer, a client and its secret for OpenID Connect", () => {
		expect(problems({ ...base, AUTH_MODE: "oidc" })).toEqual([
			"AUTH_MODE is oidc but OIDC_ISSUER is not set.",
			"AUTH_MODE is oidc but OIDC_CLIENT_ID is not set.",
			"AUTH_MODE is oidc but OIDC_CLIENT_SECRET is not set.",
		]);
		const oidc = {
			...base,
			AUTH_MODE: "oidc",
			OIDC_ISSUER: "https://acme.example.com/",
			OIDC_CLIENT_ID: "academy",
			OIDC_CLIENT_SECRET: "shh",
		};
		// The issuer is kept exactly, trailing slash and all: it must match the token's.
		expect(readConfig(oidc)).toMatchObject({
			oidcIssuer: "https://acme.example.com/",
			oidcScopes: "openid email profile",
		});
		expect(problems({ ...oidc, OIDC_ISSUER: "http://acme.example.com" })).toEqual([
			"OIDC_ISSUER is not an https:// address.",
		]);
		// Plain http only on this machine, for a provider run locally.
		expect(problems({ ...oidc, OIDC_ISSUER: "http://127.0.0.1:9000" })).toEqual([]);
		expect(problems({ ...oidc, OIDC_SCOPES: "email profile" })).toEqual([
			'OIDC_SCOPES must include "openid".',
		]);
	});

	it("needs no email account when the host sends the sign-in email", () => {
		const hosted = { ...base, AUTH_MODE: "magic-link", EMAIL_VIA: "monopane", MAGIC_LINKS: {} };
		expect(readConfig(hosted).emailVia).toBe("monopane");
		// It still needs somewhere to keep the links.
		expect(problems({ ...base, AUTH_MODE: "magic-link", EMAIL_VIA: "monopane" })).toEqual([
			"AUTH_MODE is magic-link but the MAGIC_LINKS KV binding is missing.",
		]);
		// Your own account wins when you have set one up.
		const own = readConfig({ ...hosted, RESEND_API_KEY: "re_x", EMAIL_FROM: "A <a@example.com>" });
		expect(own.emailVia).toBe("resend");
		expect(problems({ ...hosted, RESEND_API_KEY: "re_x" })).toEqual([
			"AUTH_MODE is magic-link but EMAIL_FROM is not set.",
		]);
		expect(problems({ ...base, EMAIL_VIA: "pigeon" })).toEqual([
			'EMAIL_VIA is "pigeon". Use "resend" or "monopane".',
		]);
	});
});
