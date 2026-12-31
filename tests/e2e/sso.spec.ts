import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Single sign-on, in a browser, against a real Monopane API: the signed
 * hand-off (AUTH_MODE=jwt) and OpenID Connect (AUTH_MODE=oidc). Each needs
 * its own copy of the site running in that mode, so each is skipped unless
 * told where it is:
 *
 *   SSO_JWT_SITE_URL, SSO_JWT_SECRET   a site with AUTH_MODE=jwt, that
 *       SSO_JWT_SECRET, SSO_METADATA_CLAIMS=plan and SSO_LOGIN_URL set to the
 *       test provider's /product-login, which plays the customer's product
 *       (started with the same SSO_JWT_SECRET)
 *   SSO_OIDC_SITE_URL                  a site with AUTH_MODE=oidc against the
 *       test provider (node tests/support/oidc-provider.mjs) and
 *       SSO_METADATA_CLAIMS=plan
 *
 * MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID, when set, are used to check the
 * user each sign-in made.
 */

const JWT_SITE = process.env.SSO_JWT_SITE_URL ?? "";
const JWT_SECRET = process.env.SSO_JWT_SECRET ?? "";
const OIDC_SITE = process.env.SSO_OIDC_SITE_URL ?? "";
const API_URL = process.env.MONOPANE_API_URL ?? "https://api.monopane.io";
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";

const b64url = (bytes: ArrayBuffer | Uint8Array) =>
	Buffer.from(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)).toString("base64url");
const part = (value: unknown) => b64url(new TextEncoder().encode(JSON.stringify(value)));

async function signHandoff(
	claims: Record<string, unknown>,
	header: Record<string, unknown> = { alg: "HS256", typ: "JWT" },
	secret = JWT_SECRET,
): Promise<string> {
	const head = `${part(header)}.${part(claims)}`;
	const key = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(secret),
		{ name: "HMAC", hash: "SHA-256" },
		false,
		["sign"],
	);
	return `${head}.${b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(head)))}`;
}

function claimsFor(sub: string, extra: Record<string, unknown> = {}) {
	const now = Math.floor(Date.now() / 1000);
	return {
		sub,
		email: `${sub}@example.com`,
		name: "Jay Doe",
		plan: "pro",
		iat: now,
		exp: now + 120,
		jti: crypto.randomUUID(),
		...extra,
	};
}

/** The user Monopane has for an external ID, or null when the test cannot ask. */
async function monopaneUser(externalId: string): Promise<Record<string, unknown> | null> {
	if (!API_KEY || !PROJECT_ID) return null;
	const url = `${API_URL}/projects/${PROJECT_ID}/users?externalId=${encodeURIComponent(externalId)}`;
	const answer = await fetch(url, { headers: { Authorization: `Bearer ${API_KEY}` } });
	const body = (await answer.json()) as { data: Record<string, unknown>[] };
	return body.data[0] ?? null;
}

async function expectSignedIn(page: Page, name: string) {
	await expect(page.locator("[data-signed-in-as]").first()).toContainText(name);
}

async function expectSignedOut(page: Page) {
	await page.goto("/");
	await expect(page.locator("[data-signed-in-as]")).toHaveCount(0);
}

async function freshPage(browser: Browser, baseURL: string): Promise<Page> {
	const context = await browser.newContext({ baseURL });
	return context.newPage();
}

test.describe("signed hand-off (AUTH_MODE=jwt)", () => {
	test.skip(!JWT_SITE || !JWT_SECRET, "SSO_JWT_SITE_URL and SSO_JWT_SECRET are not set");
	test.use({ baseURL: JWT_SITE });

	test("a visitor is sent to the product, which hands them back signed in", async ({ page }) => {
		const sub = `e2e-jwt-${Date.now()}`;
		await page.goto("/my-learning");
		// The product's sign-in, played by the test provider.
		await expect(page.getByRole("heading", { name: "Test product" })).toBeVisible();
		expect(new URL(page.url()).searchParams.get("return_to")).toBe(`${JWT_SITE}/my-learning`);
		await page.getByLabel("Subject").fill(sub);
		await page.getByLabel("Email").fill(`${sub}@example.com`);
		await page.getByRole("button", { name: "Go to the site" }).click();

		await expect(page).toHaveURL(`${JWT_SITE}/my-learning`);
		await expectSignedIn(page, "Jay Doe");
		// The sign-in page has no form in this mode; signed in, it goes on.
		await page.goto("/sign-in?next=/");
		await expect(page).toHaveURL(`${JWT_SITE}/`);

		const user = await monopaneUser(sub);
		if (user) {
			expect(user).toMatchObject({ email: `${sub}@example.com`, displayName: "Jay Doe" });
			expect(user.metadata).toMatchObject({ plan: "pro" });
		}
	});

	test("a token works once", async ({ browser }) => {
		const token = await signHandoff(claimsFor(`e2e-jwt-once-${Date.now()}`));
		const first = await freshPage(browser, JWT_SITE);
		await first.goto(`/auth/jwt?token=${token}&next=/my-learning`);
		await expectSignedIn(first, "Jay Doe");

		const second = await freshPage(browser, JWT_SITE);
		const answer = await second.goto(`/auth/jwt?token=${token}&next=/my-learning`);
		expect(answer?.status()).toBe(400);
		await expect(second.locator("[data-sso-failed]")).toBeVisible();
		await expectSignedOut(second);
	});

	test("refuses a forged, unsigned, expired or long-lived token, signing nobody in", async ({
		browser,
	}) => {
		const now = Math.floor(Date.now() / 1000);
		const sub = `e2e-jwt-bad-${Date.now()}`;
		const [, body] = (await signHandoff(claimsFor(sub))).split(".");
		const tokens = [
			await signHandoff(claimsFor(sub), undefined, "not-the-secret-not-the-secret-xx"),
			`${part({ alg: "none", typ: "JWT" })}.${body}.`,
			await signHandoff(claimsFor(sub, { iat: now - 400, exp: now - 100 })),
			await signHandoff(claimsFor(sub, { exp: now + 3600 })),
			await signHandoff(claimsFor(sub, { iat: now + 600, exp: now + 700 })),
		];
		for (const token of tokens) {
			const page = await freshPage(browser, JWT_SITE);
			const answer = await page.goto(`/auth/jwt?token=${token}`);
			expect(answer?.status()).toBe(400);
			await expect(page.locator("[data-sso-failed]")).toBeVisible();
			await expectSignedOut(page);
		}
		expect(await monopaneUser(sub)).toBeNull();
	});

	test("goes on to this site only", async ({ page }) => {
		const token = await signHandoff(claimsFor(`e2e-jwt-next-${Date.now()}`));
		await page.goto(`/auth/jwt?token=${token}&next=${encodeURIComponent("https://evil.example/")}`);
		await expect(page).toHaveURL(`${JWT_SITE}/`);
	});
});

test.describe("OpenID Connect (AUTH_MODE=oidc)", () => {
	test.skip(!OIDC_SITE, "SSO_OIDC_SITE_URL is not set");
	test.use({ baseURL: OIDC_SITE });

	/** Sign in at the test provider as `sub`, from the site's own Sign in button. */
	async function signInAtProvider(page: Page, sub: string): Promise<string> {
		let callback = "";
		page.on("request", (request) => {
			if (request.url().includes("/auth/oidc/callback")) callback = request.url();
		});
		const pages: string[] = [];
		page.on("response", (response) => {
			const isPage = response.request().resourceType() === "document";
			if (isPage && response.url().startsWith(OIDC_SITE)) {
				pages.push(
					`${response.status()} ${new URL(response.url()).pathname} (${
						response.headers()["cache-control"] ?? "no cache-control"
					})`,
				);
			}
		});
		await page.goto("/");
		await page.getByRole("link", { name: "Sign in", exact: true }).first().click();
		await expect(page.getByRole("heading", { name: "Test provider" })).toBeVisible();
		await page.getByLabel("Subject").fill(sub);
		await page.getByLabel("Name").fill("Olive Dee");
		await page.getByLabel("Email").fill(`${sub}@example.com`);
		await page.getByRole("button", { name: "Continue" }).click();
		try {
			await expectSignedIn(page, "Olive Dee");
		} catch (error) {
			// What came back, so a flaky sign-in can be told from a stale page (#376).
			const cookies = (await page.context().cookies()).map((cookie) => cookie.name);
			throw new Error(
				`Not signed in at ${page.url()} (cookies: ${cookies.join(", ") || "none"}; pages: ${
					pages.join(" ") || "none"
				}).\n${error instanceof Error ? error.message : error}`,
			);
		}
		return callback;
	}

	test("signs in at the provider and comes back signed in", async ({ page }) => {
		const sub = `e2e-oidc-${Date.now()}`;
		await signInAtProvider(page, sub);
		await expect(page).toHaveURL(`${OIDC_SITE}/`);

		const user = await monopaneUser(sub);
		if (user) {
			expect(user).toMatchObject({ email: `${sub}@example.com`, displayName: "Olive Dee" });
			expect(user.metadata).toMatchObject({ plan: "team", emailVerified: true });
		}
	});

	test("a prefetch of the sign-in starts nothing, so it cannot race the click", async ({
		page,
	}) => {
		// The site prefetches links on hover, and Playwright's click hovers
		// first. A prefetch that started a sign-in wrote the state cookie at the
		// same moment as the click's start, and when its cookie arrived last the
		// callback found no matching state (#443).
		const prefetched = await page.context().request.get("/sign-in", {
			headers: { "Sec-Purpose": "prefetch" },
			maxRedirects: 0,
		});
		expect(prefetched.status()).toBe(204);
		expect(prefetched.headers()["set-cookie"]).toBeUndefined();
		expect(prefetched.headers()["cache-control"]).toContain("no-store");
		expect(await page.context().cookies()).toEqual([]);
		// The sign-in links are not prefetched at all (a browser without the
		// header prefetches with a plain fetch).
		await page.goto("/");
		await expect(page.getByRole("link", { name: "Sign in", exact: true }).first()).toHaveAttribute(
			"data-astro-prefetch",
			"false",
		);
	});

	test("goes back to the page that asked for sign-in", async ({ page }) => {
		await page.goto("/my-learning");
		await expect(page.getByRole("heading", { name: "Test provider" })).toBeVisible();
		await page.getByRole("button", { name: "Continue" }).click();
		await expect(page).toHaveURL(`${OIDC_SITE}/my-learning`);
	});

	test("a callback used once, or with another state, signs nobody in", async ({
		page,
		browser,
	}) => {
		const callback = await signInAtProvider(page, `e2e-oidc-once-${Date.now()}`);
		expect(callback).toContain("code=");

		// The same answer again, in the same browser and in another.
		const again = await page.goto(callback);
		expect(again?.status()).toBe(400);
		await expect(page.locator("[data-sso-failed]")).toBeVisible();
		const other = await freshPage(browser, OIDC_SITE);
		expect((await other.goto(callback))?.status()).toBe(400);
		await expectSignedOut(other);

		// A fresh start, answered with a state that is not this browser's.
		const third = await freshPage(browser, OIDC_SITE);
		await third.goto("/sign-in");
		await expect(third.getByRole("heading", { name: "Test provider" })).toBeVisible();
		const authorize = new URL(third.url());
		authorize.searchParams.set("state", "not-the-state");
		await third.goto(authorize.href);
		await third.getByRole("button", { name: "Continue" }).click();
		await expect(third.locator("[data-sso-failed]")).toBeVisible();
		await expectSignedOut(third);
	});
});
