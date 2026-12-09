import { type Page, expect, test } from "@playwright/test";

/**
 * The CRM page (Setup, CRM). An admin connects HubSpot through HubSpot's
 * consent page; Monopane's first run fills in the person's contact; the
 * person completes a course; "Send everyone again" sends it, and the
 * contact shows the completion.
 *
 * HubSpot is a stand-in on this machine that Monopane is pointed at
 * (HUBSPOT_URL), whose consent page approves at a click and whose contacts
 * this test reads. Without it and the admin and API settings the test skips
 * itself, unless CRM_TEST=required.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const HUBSPOT = process.env.HUBSPOT_URL ?? "";

async function api(method: string, path: string, body?: unknown) {
	const res = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	const json = res.status === 204 ? null : await res.json();
	if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json)}`);
	return json as Record<string, unknown> & { id: string; data?: { id: string; status: string }[] };
}

/** The stand-in's contact with this address: what HubSpot holds of the person. */
async function contact(email: string): Promise<Record<string, string> | null> {
	const res = await fetch(`${HUBSPOT}/__fake/contacts`);
	const { results } = (await res.json()) as { results: { properties: Record<string, string> }[] };
	return results.find((row) => row.properties.email === email)?.properties ?? null;
}

async function signIn(page: Page) {
	await page.goto("/admin");
	await page.getByLabel("Email").fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin$/);
}

test("an admin connects HubSpot, and a person's completion reaches their contact", async ({
	page,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD && HUBSPOT);
	test.skip(
		!configured && process.env.CRM_TEST !== "required",
		"Needs the API and admin settings and HUBSPOT_URL",
	);
	expect(configured, "CRM_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(180_000);

	// A person, in a published course, whose contact is in HubSpot already.
	const stamp = `${Date.now().toString(36)}${process.pid}`;
	const email = `crm-${stamp}@acme-crm.dev`;
	const user = await api("POST", "/users", {
		externalId: `crm-${stamp}`,
		email,
		displayName: "Casey Example",
	});
	const courses = await api("GET", "/courses?limit=100");
	const course = courses.data?.find((c) => c.status === "published");
	if (!course) throw new Error("No published course: run npm run seed first");
	// Granted: the selling test may have put a price on it.
	const enrollment = await api("POST", `/courses/${course.id}/enrollments`, {
		userId: user.id,
		grant: true,
	});
	await fetch(`${HUBSPOT}/__fake/contacts`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, firstname: "Casey" }),
	});

	await signIn(page);
	await page.getByRole("link", { name: "CRM" }).first().click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("CRM");
	const connect = page.getByRole("button", { name: "Connect HubSpot" });
	if (await connect.count()) {
		await connect.click();
		// HubSpot's consent page (the stand-in's), then back.
		await page.getByRole("link", { name: "Connect app" }).click();
		await expect(page).toHaveURL(/\/admin\/crm\?crm=connected$/);
		await expect(page.locator("[data-crm-came-back]")).toContainText("HubSpot is connected");
	}
	await expect(page.locator("[data-crm-status]")).toHaveAttribute("data-crm-status", "active");

	// The first run starts at once and fills in the contact.
	await expect
		.poll(async () => (await contact(email))?.monopane_courses_enrolled, { timeout: 60_000 })
		.toBe("1");
	await page.reload();
	await expect(page.locator('[data-crm-count="sent"]')).not.toContainText(": 0");

	// The person completes the course; "Send everyone again" sends it.
	await api("PATCH", `/enrollments/${enrollment.id}`, { status: "completed" });
	await page.getByRole("button", { name: "Send everyone again" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Everyone is being sent again");
	await expect
		.poll(async () => (await contact(email))?.monopane_courses_completed_count, {
			timeout: 60_000,
		})
		.toBe("1");
	expect((await contact(email))?.monopane_courses_completed).toBe(course.id);

	// Their page in the admin area links to their contact.
	await page.goto(`/admin/users/${user.id}`);
	await expect(page.locator("[data-admin-user-crm]")).toContainText("their contact in HubSpot");
});
