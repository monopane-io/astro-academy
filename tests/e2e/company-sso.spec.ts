import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Single sign-on through a client company's identity provider, which
 * Monopane runs for the project (AUTH_MODE=magic-link; see
 * src/lib/auth/single-sign-on.ts), in a browser, against a real Monopane
 * API: the sign-in form sends the people of a connected domain to their
 * company's provider, by SAML or by OpenID Connect, and they come back
 * signed in. Anyone else still gets an email link.
 *
 * It needs, or it is skipped (SSO_TEST=required fails instead):
 *
 *   SSO_COMPANY_SITE_URL   a copy of the site with AUTH_MODE=magic-link
 *       (EMAIL_VIA=monopane is enough), whose address plus
 *       /auth/sso/callback is one of the project's sign-in addresses
 *   SSO_PROVIDER_URL       an identity provider for tests that is both a
 *       SAML identity provider (metadata at /saml/metadata) and an OpenID
 *       provider (issuer /oidc, client "monopane", secret
 *       "stand-in-secret"), whose sign-in page asks for an Email, a Subject,
 *       a Given name and a Family name and has a "Sign in" button. Monopane
 *       must be allowed to call it (a public https address, or the one
 *       origin its own development setting lets through).
 *   MONOPANE_API_URL, MONOPANE_PROJECT_ID, MONOPANE_SETUP_API_KEY   the
 *       project, and a key of it with sso:write and users:read (the key
 *       `npm run setup` started from has every scope), to make the two
 *       connections and look at the users they make
 */

const SITE = process.env.SSO_COMPANY_SITE_URL ?? "";
const PROVIDER = process.env.SSO_PROVIDER_URL ?? "";
const API_URL = process.env.MONOPANE_API_URL ?? "https://api.monopane.io";
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.SSO_TEST === "required";

const missing = [
	["SSO_COMPANY_SITE_URL", SITE],
	["SSO_PROVIDER_URL", PROVIDER],
	["MONOPANE_PROJECT_ID", PROJECT_ID],
	["MONOPANE_SETUP_API_KEY", API_KEY],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

/** Each run's own domains, so a run never meets another's connections. */
const run = Date.now().toString(36);
const SAML_DOMAIN = `acme-${run}.example.com`;
const OIDC_DOMAIN = `globex-${run}.example.com`;
const connections: Record<"saml" | "oidc", string> = { saml: "", oidc: "" };

async function api(path: string, method = "GET", body?: unknown) {
	const answer = await fetch(`${API_URL}/projects/${PROJECT_ID}${path}`, {
		method,
		headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const text = await answer.text();
	if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
	return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

async function monopaneUser(externalId: string): Promise<Record<string, unknown> | null> {
	const body = (await api(`/users?externalId=${encodeURIComponent(externalId)}`)) as {
		data: Record<string, unknown>[];
	};
	return body.data[0] ?? null;
}

async function freshPage(browser: Browser): Promise<Page> {
	const context = await browser.newContext({ baseURL: SITE });
	return context.newPage();
}

/** The sign-in form, as a person fills it in. */
async function askToSignIn(page: Page, email: string) {
	await page.goto("/sign-in?next=/my-learning");
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Email me a sign-in link" }).click();
}

/** The company's identity provider, played by the test provider. */
async function atTheProvider(
	page: Page,
	person: { subject: string; given: string; family: string },
) {
	await expect(page).toHaveURL(new RegExp(`^${PROVIDER.replaceAll(".", "\\.")}/`));
	await page.getByLabel("Subject").fill(person.subject);
	await page.getByLabel("Given name").fill(person.given);
	await page.getByLabel("Family name").fill(person.family);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
}

test.describe("single sign-on through a client company's identity provider", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);

	test.beforeAll(() => {
		if (missing.length > 0) throw new Error(`SSO_TEST=required, but ${missing.join(", ")} not set`);
	});

	test.beforeAll(async () => {
		const saml = await api("/sso/connections", "POST", {
			name: "Acme Corp (test)",
			kind: "saml",
			domains: [SAML_DOMAIN],
			saml: { metadataUrl: `${PROVIDER}/saml/metadata` },
		});
		const oidc = await api("/sso/connections", "POST", {
			name: "Globex (test)",
			kind: "oidc",
			domains: [OIDC_DOMAIN],
			oidc: { issuer: `${PROVIDER}/oidc`, clientId: "monopane", clientSecret: "stand-in-secret" },
		});
		expect(saml.status).toBe("active");
		expect(oidc.status).toBe("active");
		connections.saml = saml.id as string;
		connections.oidc = oidc.id as string;
	});

	test.afterAll(async () => {
		for (const id of Object.values(connections)) {
			if (id) await api(`/sso/connections/${id}`, "DELETE");
		}
	});

	test("a person of a SAML company signs in through it, and comes back signed in", async ({
		browser,
	}) => {
		const page = await freshPage(browser);
		await askToSignIn(page, `ada@${SAML_DOMAIN}`);
		await atTheProvider(page, { subject: `e2e-saml-${run}`, given: "Ada", family: "Lovelace" });
		await expect(page).toHaveURL(`${SITE}/my-learning`);
		await expect(page.locator("[data-signed-in-as]").first()).toContainText("Ada Lovelace");
		const user = await monopaneUser(`sso:${connections.saml}:e2e-saml-${run}`);
		expect(user).toMatchObject({ email: `ada@${SAML_DOMAIN}`, displayName: "Ada Lovelace" });
	});

	test("a person of an OpenID Connect company signs in through it", async ({ browser }) => {
		const page = await freshPage(browser);
		await askToSignIn(page, `hank@${OIDC_DOMAIN}`);
		await atTheProvider(page, { subject: `e2e-oidc-${run}`, given: "Hank", family: "Scorpio" });
		await expect(page).toHaveURL(`${SITE}/my-learning`);
		await expect(page.locator("[data-signed-in-as]").first()).toContainText("Hank Scorpio");
		expect(await monopaneUser(`sso:${connections.oidc}:e2e-oidc-${run}`)).toMatchObject({
			email: `hank@${OIDC_DOMAIN}`,
		});
	});

	test("a link of the site's own starts one connection", async ({ browser }) => {
		const page = await freshPage(browser);
		// A prefetch of the link starts nothing: its cookie would race the click's (#443).
		const prefetched = await page
			.context()
			.request.get(`/sign-in?connection=${connections.saml}&next=/my-learning`, {
				headers: { "Sec-Purpose": "prefetch" },
				maxRedirects: 0,
			});
		expect(prefetched.status()).toBe(204);
		expect(prefetched.headers()["set-cookie"]).toBeUndefined();
		await page.goto(`/sign-in?connection=${connections.saml}&next=/my-learning`);
		await atTheProvider(page, { subject: `e2e-link-${run}`, given: "Grace", family: "Hopper" });
		await expect(page).toHaveURL(`${SITE}/my-learning`);
		await expect(page.locator("[data-signed-in-as]").first()).toContainText("Grace Hopper");
	});

	test("anyone else still gets an email link", async ({ browser }) => {
		const page = await freshPage(browser);
		await askToSignIn(page, `someone-${run}@example.net`);
		// Sent, or refused by Monopane: this job sends no email, and the page
		// says so rather than "link sent" (#1026). Either way, no provider.
		await expect(page).toHaveURL(/\/sign-in/);
		await expect(
			page.locator("[data-link-sent]").or(page.getByText("Signing in is not available right now")),
		).toBeVisible();
	});

	test("a return that this browser did not start signs nobody in", async ({ browser }) => {
		const page = await freshPage(browser);
		const answer = await page.goto("/auth/sso/callback?code=made-up&state=made-up");
		expect(answer?.status()).toBe(400);
		await expect(page.locator("[data-sso-failed]")).toBeVisible();
		await page.goto("/");
		await expect(page.locator("[data-signed-in-as]")).toHaveCount(0);
	});
});
