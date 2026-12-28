import http from "node:http";
import { type Browser, type Page, expect, test } from "@playwright/test";

/**
 * Single sign-on and directory sync in the admin area (People, Single
 * sign-on), against a real Monopane API, every change a plain form post: a
 * company added, a set-up link shown once and revoked, its identity
 * provider by metadata address (SAML) and by issuer and client (OpenID
 * Connect), its name and domains, turned off and on, directory sync turned
 * on with its secret shown once and used by a directory, a group given a
 * course, a training rule for the group's members, a new secret, directory sync off, and the company removed. A
 * viewer sees it all and can change none of it.
 *
 * It needs MONOPANE_ADMIN_* and MONOPANE_VIEWER_* (EMAIL and PASSWORD), and
 * SSO_PROVIDER_URL, the identity provider for tests that is both a SAML
 * identity provider and an OpenID Connect one (company-sso.spec.ts says
 * more). With SSO_TEST=required (the CI job), they must be set.
 */

const OWNER = [process.env.MONOPANE_ADMIN_EMAIL ?? "", process.env.MONOPANE_ADMIN_PASSWORD ?? ""];
const VIEWER = [
	process.env.MONOPANE_VIEWER_EMAIL ?? "",
	process.env.MONOPANE_VIEWER_PASSWORD ?? "",
];
const PROVIDER = process.env.SSO_PROVIDER_URL ?? "";
const REQUIRED = process.env.SSO_TEST === "required";
const missing = [
	["MONOPANE_ADMIN_EMAIL", OWNER[0]],
	["MONOPANE_VIEWER_EMAIL", VIEWER[0]],
	["SSO_PROVIDER_URL", PROVIDER],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

/** Each run's own names and domains, so a run never meets another's. */
const run = Date.now().toString(36);
const COMPANY = `Initech ${run}`;
const DOMAIN = `initech-${run}.example.com`;

async function signIn(browser: Browser, [email, password]: string[]): Promise<Page> {
	const page = await (await browser.newContext()).newPage();
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(email as string);
	await page.getByLabel("Password").fill(password as string);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
	return page;
}

/**
 * A directory's request to the SCIM base URL. Locally that is on
 * `<label>.localhost`, which is reached on this machine with its name as
 * Host.
 */
function scim(url: string, secret: string, body: unknown): Promise<number> {
	const target = new URL(url);
	const data = Buffer.from(JSON.stringify(body));
	return new Promise((resolve, reject) => {
		const request = http.request(
			{
				host: target.hostname.endsWith(".localhost") ? "127.0.0.1" : target.hostname,
				port: target.port || 80,
				method: "POST",
				path: target.pathname,
				headers: {
					Host: target.host,
					Authorization: `Bearer ${secret}`,
					"Content-Type": "application/scim+json",
					"Content-Length": String(data.length),
				},
			},
			(response) => {
				response.resume();
				response.on("end", () => resolve(response.statusCode ?? 0));
			},
		);
		request.on("error", reject);
		request.end(data);
	});
}

test.describe("single sign-on in the admin area", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);
	test.describe.configure({ mode: "serial" });

	test.beforeAll(() => {
		if (missing.length > 0) throw new Error(`SSO_TEST=required, but ${missing.join(", ")} not set`);
	});

	let connectionPage = "";

	test("an owner sets up a company's sign-in and directory with forms alone", async ({
		browser,
	}) => {
		test.setTimeout(180_000);
		const page = await signIn(browser, OWNER);

		// People, then its Single sign-on tab.
		await page.goto("/admin/users");
		await page
			.getByRole("navigation", { name: "People" })
			.getByRole("link", { name: "Single sign-on" })
			.click();
		await expect(page).toHaveURL(/\/admin\/users\/single-sign-on$/);

		// --- A company, SAML ----------------------------------------------------
		await page.getByRole("textbox", { name: "Company", exact: true }).fill(COMPANY);
		await page.getByLabel("SAML").check();
		await page.getByLabel("Email domains").fill(DOMAIN);
		await page.getByRole("button", { name: "Add company" }).click();
		await expect(page).toHaveURL(/\/admin\/users\/single-sign-on\/[^/?]+\?done=/);
		connectionPage = new URL(page.url()).pathname;
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(COMPANY);
		await expect(page.locator("[data-state=draft]")).toHaveText("Not set up yet");
		const setup = page.locator("[data-admin-sso-setup]");
		await expect(setup.getByText("Entity ID")).toBeVisible();
		await expect(setup.getByText(/\/acs$/)).toBeVisible();

		// --- A set-up link, shown once, then revoked ------------------------------
		await page.getByRole("button", { name: "Make a set-up link" }).click();
		const shown = page.locator("[data-admin-sso-shown=link]");
		await expect(shown).toBeVisible();
		await expect(page.getByText("Set-up link made.")).toBeVisible();
		await expect(page.getByText("Connection added")).toHaveCount(0);
		await expect(shown.getByLabel("Set-up link")).toHaveValue(/\/sso\/setup\/msu_/);
		await page.goto(connectionPage);
		await expect(page.locator("[data-admin-sso-shown]")).toHaveCount(0);
		const waiting = page.locator("[data-admin-sso-link=Waiting]");
		await expect(waiting).toHaveCount(1);
		await waiting.getByRole("button", { name: "Revoke" }).click();
		await expect(page.locator("[data-admin-sso-link=Revoked]")).toHaveCount(1);
		await expect(page.locator("[data-admin-sso-link=Waiting]")).toHaveCount(0);

		// --- Their identity provider, by its metadata address ---------------------
		// Pasted metadata that is refused stays in its box, to be corrected.
		const pasted = page.locator("textarea[name=metadataXml]");
		await pasted.fill("not metadata");
		await page
			.locator("form:has(input[name=do][value=save-provider])")
			.getByRole("button", { name: "Save" })
			.click();
		await expect(page.locator("[data-admin-error]")).toBeVisible();
		await expect(pasted).toHaveValue("not metadata");
		await pasted.fill("");
		await page.getByLabel("Metadata URL").fill(`${PROVIDER}/saml/metadata`);
		await page
			.locator("form:has(input[name=do][value=save-provider])")
			.getByRole("button", { name: "Save" })
			.click();
		await expect(page.locator("[data-state=active]")).toHaveText("On");
		await expect(page.locator("[data-admin-sso-provider]")).toContainText("Signing certificates");

		// --- Name and domains -----------------------------------------------------
		const company = page.locator("form:has(input[name=do][value=save-company])");
		await company.getByLabel("Company").fill(`${COMPANY} Inc`);
		await company.getByLabel("Email domains").fill(`${DOMAIN}, eu.${DOMAIN}`);
		await company.getByRole("button", { name: "Save" }).click();
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${COMPANY} Inc`);
		await expect(page.getByText(`For people at eu.${DOMAIN}, ${DOMAIN}.`)).toBeVisible();

		// --- Off and on -----------------------------------------------------------
		await page.getByRole("button", { name: "Turn off", exact: true }).click();
		await expect(page.locator("[data-state=off]")).toHaveText("Off");
		await page.getByRole("button", { name: "Turn on", exact: true }).click();
		await expect(page.locator("[data-state=active]")).toHaveText("On");

		// --- Directory sync: the secret shown once, and used by a directory -------
		await page.getByRole("button", { name: "Turn on directory sync" }).click();
		const secretShown = page.locator("[data-admin-sso-shown=secret]");
		await expect(secretShown).toBeVisible();
		const baseUrl = await secretShown.getByLabel("SCIM base URL").inputValue();
		const secret = await secretShown.getByLabel("Secret Token").inputValue();
		expect(secret).toMatch(/^mds_/);
		expect(baseUrl).toMatch(/\/scim\/v2$/);
		expect(
			await scim(`${baseUrl}/Groups`, secret, {
				schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
				displayName: "Engineering",
			}),
		).toBe(201);
		await page.goto(connectionPage);
		await expect(page.locator("[data-admin-sso-shown]")).toHaveCount(0);
		await expect(page.locator("[data-admin-sso-directory=on]")).toBeVisible();
		await expect(page.getByText(/0 people and 1 group from their directory/)).toBeVisible();

		// --- What a group gives ---------------------------------------------------
		const group = page.locator("[data-admin-sso-group=Engineering]");
		const first = group.getByRole("checkbox").first();
		await first.check();
		await page
			.locator("form:has(input[name=do][value=map-groups])")
			.getByRole("button", { name: "Save" })
			.click();
		await expect(
			page.locator("[data-admin-sso-group=Engineering]").getByRole("checkbox").first(),
		).toBeChecked();

		// --- Required training for the group: a rule its members join and leave ---
		await page.goto("/admin/training/rules/new");
		await page.getByLabel("Rule name").fill(`Engineering ${run}`);
		await page.getByLabel("Course or path").selectOption({ index: 1 });
		await page.getByLabel("A directory group").check();
		await page.getByRole("combobox", { name: /^Directory group/ }).selectOption({
			label: "Engineering (0 people)",
		});
		await page.getByLabel("Due within (days)").fill("30");
		await page.getByRole("button", { name: "Make rule" }).click();
		await expect(page).toHaveURL(/\/admin\/training\/rules/);
		const rule = page.locator(`[data-admin-rule="Engineering ${run}"]`);
		await expect(rule).toContainText("Everyone in Engineering");
		await rule.getByLabel(`Actions for the rule Engineering ${run}`).click();
		await page.getByRole("button", { name: "Delete rule" }).click();
		await page
			.getByRole("alertdialog", { name: `Delete the rule Engineering ${run}?` })
			.getByRole("button", { name: "Delete", exact: true })
			.click();
		await expect(rule).toHaveCount(0);
		await page.goto(connectionPage);

		// --- A new secret: shown once, and the one before still works -------------
		await page.getByRole("button", { name: "Make a new secret" }).click();
		const renewed = await page
			.locator("[data-admin-sso-shown=secret]")
			.getByLabel("Secret Token")
			.inputValue();
		expect(renewed).toMatch(/^mds_/);
		expect(renewed).not.toBe(secret);
		expect(
			await scim(`${baseUrl}/Groups`, secret, {
				schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
				displayName: "Sales",
			}),
		).toBe(201);

		// --- Directory sync off, after asking -------------------------------------
		await page.goto(connectionPage);
		await page.getByRole("button", { name: "Turn off directory sync" }).click();
		await page
			.getByRole("alertdialog", { name: "Turn directory sync off?" })
			.getByRole("button", { name: "Turn off", exact: true })
			.click();
		await expect(page.locator("[data-admin-sso-directory=off]")).toBeVisible();
		expect(
			await scim(`${baseUrl}/Groups`, renewed, {
				schemas: ["urn:ietf:params:scim:schemas:core:2.0:Group"],
				displayName: "Support",
			}),
		).toBe(401);

		// --- A second company, OpenID Connect ---------------------------------------
		await page.goto("/admin/users/single-sign-on");
		await page.getByRole("textbox", { name: "Company", exact: true }).fill(`Globex ${run}`);
		await page.getByLabel("OpenID Connect").check();
		await page.getByRole("button", { name: "Add company" }).click();
		await expect(page.locator("[data-admin-sso-setup]").getByText("Redirect URI")).toBeVisible();
		await page.getByLabel("Issuer").fill(`${PROVIDER}/oidc`);
		await page.getByLabel("Client ID").fill("monopane");
		await page.getByLabel("Client secret").fill("stand-in-secret");
		await page.getByLabel("Claim that names a person").fill("sub");
		await page
			.locator("form:has(input[name=do][value=save-provider])")
			.getByRole("button", { name: "Save" })
			.click();
		await expect(page.locator("[data-state=active]")).toHaveText("On");
		await expect(page.locator("[data-admin-sso-provider]")).toContainText("Kept, and never shown");
		// Removed, after asking.
		await page.getByRole("button", { name: "Remove", exact: true }).click();
		await page
			.getByRole("alertdialog", { name: /^Remove / })
			.getByRole("button", { name: "Remove", exact: true })
			.click();
		await expect(page).toHaveURL(/\/admin\/users\/single-sign-on\?done=/);
		await expect(page.locator(`[data-admin-sso-connection="Globex ${run}"]`)).toHaveCount(0);
		await expect(page.locator(`[data-admin-sso-connection="${COMPANY} Inc"]`)).toHaveCount(1);
	});

	test("a viewer sees a company's sign-in and changes none of it", async ({ browser }) => {
		test.skip(!connectionPage, "the owner's test made no company");
		const page = await signIn(browser, VIEWER);
		await page.goto("/admin/users/single-sign-on");
		await expect(page.locator("[data-admin-read-only]")).toBeVisible();
		await expect(page.getByRole("button", { name: "Add company" })).toHaveCount(0);
		await page.goto(connectionPage);
		await expect(page.locator("[data-admin-read-only]")).toBeVisible();
		await expect(page.locator("[data-admin-sso-setup]").getByText("Entity ID")).toBeVisible();
		await expect(page.locator("main form")).toHaveCount(0);
	});

	test.afterAll(async ({ browser }) => {
		if (!connectionPage) return;
		const page = await signIn(browser, OWNER);
		await page.goto(connectionPage);
		await page.getByRole("button", { name: "Remove", exact: true }).click();
		await page
			.getByRole("alertdialog", { name: /^Remove / })
			.getByRole("button", { name: "Remove", exact: true })
			.click();
		await expect(page).toHaveURL(/\/admin\/users\/single-sign-on\?done=/);
	});
});
