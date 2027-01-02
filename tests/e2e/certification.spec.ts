import { expect, test } from "@playwright/test";

/**
 * A certification (#1428) against a real Monopane API: its page says what it
 * takes before signing in; a person sends proof, which waits; an admin
 * accepts it with a reason; the person reads it, is certified, and their
 * award's public page says so.
 *
 * Needs the setup key, the project and the admin to sign in as. Without them
 * it is skipped, except in CI.
 */

const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const API = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/$/, "");
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const READY = Boolean(KEY && PROJECT && EMAIL && PASSWORD);
const STAMP = Date.now().toString(36);

async function api(path: string, body: unknown) {
	const res = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method: "POST",
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	const json = await res.json();
	if (!res.ok) throw new Error(`POST ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as { id: string };
}

test.beforeAll(() => {
	if (!READY && process.env.CI)
		throw new Error("The setup key, project or admin to sign in as is not set");
});

test("a person sends proof, an admin accepts it, and the award can be checked", async ({
	page,
	browser,
}) => {
	test.skip(!READY, "No setup key, project or admin to sign in as");
	const name = `Platform Administrator ${STAMP}`;
	const { id } = await api("/certifications", {
		name,
		draft: {
			earn: { type: "group", need: "all", of: [{ type: "proof", name: "Vendor exam" }] },
			term: { type: "months", months: 12 },
		},
	});
	await api(`/certifications/${id}/publish`, { moves: "new" });
	const at = `/certifications/${id}`;

	await page.goto(at);
	await expect(page.locator("[data-certification-takes]")).toContainText("Proof: Vendor exam");
	await expect(page.locator("[data-certification-term]")).toContainText("valid for 12 months");
	await page.getByRole("link", { name: "Sign in to see where you stand" }).click();
	const person = `Ada ${STAMP}`;
	await page.getByLabel("Your name").fill(person);
	await page.getByLabel("Email address").fill(`ada-certified-${STAMP}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${at}$`));
	await expect(page.locator("[data-certification-status]")).toHaveText("Not certified");
	await expect(page.locator("[data-certification-left]")).toContainText("To do");

	const form = page.locator("[data-send=proof]");
	await form.getByLabel("Date you did it").fill("2026-12-01");
	await form.getByLabel("Note for the team").fill("Passed it in December.");
	await form.getByRole("button", { name: "Send" }).click();
	await expect(page).toHaveURL(/#sent$/);
	await expect(page.locator("[data-evidence=waiting]")).toContainText("Vendor exam");

	const admin = await (await browser.newContext()).newPage();
	await admin.goto("/admin/certifications");
	await admin.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await admin.getByLabel("Email", { exact: true }).fill(EMAIL);
	await admin.getByLabel("Password").fill(PASSWORD);
	await admin.getByRole("button", { name: "Sign in", exact: true }).click();
	await admin.getByRole("button", { name: "Allow" }).click();
	const card = admin.locator("[data-evidence-waiting]").filter({ hasText: person });
	await card.getByLabel("Why").fill("Seen on the vendor's site.");
	await card.getByRole("button", { name: "Accept", exact: true }).click();
	await expect(admin.getByText("Accepted. It counts from the day it happened.")).toBeVisible();
	await expect(card).toHaveCount(0);

	await expect(async () => {
		await page.goto(at);
		await expect(page.locator("[data-see-award]")).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 30_000 });
	await expect(page.locator("[data-certification-status]")).toHaveText("Certified");
	await expect(page.locator("[data-evidence=counts]")).toContainText("Seen on the vendor's site.");
	await page.locator("[data-see-award]").click();
	await expect(page.locator("[data-award=valid]")).toContainText(name);
	const award = page.url();
	await page.goto("/my-learning");
	await expect(page.locator("[data-certifications]")).toContainText(name);

	// Anyone can check it, signed in or not.
	const visitor = await (await browser.newContext()).newPage();
	await visitor.goto(award);
	await expect(visitor.getByRole("heading", { level: 1 })).toHaveText(
		"This certification is valid",
	);
});
