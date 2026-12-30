import { type Page, expect, test } from "@playwright/test";

/**
 * The CRM page (Setup, CRM). An admin connects HubSpot through HubSpot's
 * consent page; Monopane's first run fills in the person's contact; the
 * person completes a course; "Send everyone again" sends it, and the
 * contact shows the completion. Then the same with Salesforce, connected as
 * a sandbox: the person's Contact and their enrolment's record.
 *
 * HubSpot and Salesforce are stand-ins on this machine that Monopane is
 * pointed at (HUBSPOT_URL, SALESFORCE_URL), whose consent pages approve at a
 * click and whose records these tests read. Without them and the admin and
 * API settings the tests skip themselves, unless CRM_TEST=required.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";
const HUBSPOT = process.env.HUBSPOT_URL ?? "";
const SALESFORCE = process.env.SALESFORCE_URL ?? "";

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

/** The stand-in's records of a type: what Salesforce holds. */
async function salesforce(type: string): Promise<Record<string, unknown>[]> {
	const res = await fetch(`${SALESFORCE}/__fake/records?type=${type}`);
	return ((await res.json()) as { records: Record<string, unknown>[] }).records;
}

/** A person in a published course, granted. */
async function enrolledPerson(stamp: string, email: string) {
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
	return { user, course, enrollment };
}

/** The CRM page with nothing connected: what an earlier test connected is disconnected. */
async function crmPageFresh(page: Page) {
	await page.getByRole("link", { name: "CRM" }).first().click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("CRM");
	const disconnect = page.locator("[data-crm-disconnect-link]");
	if (await disconnect.count()) {
		// The page may still be swapping in, which closes a dialog opened on it: open it again.
		await expect(async () => {
			await disconnect.click();
			await page
				.getByRole("alertdialog", { name: /^Disconnect / })
				.getByRole("button", { name: /^Disconnect / })
				.click({ timeout: 5_000 });
		}).toPass({ timeout: 30_000 });
		await expect(page.locator('[data-crm-status="none"]')).toBeVisible();
	}
}

async function signIn(page: Page) {
	await page.goto("/admin");
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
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
	const { user, course, enrollment } = await enrolledPerson(stamp, email);
	await fetch(`${HUBSPOT}/__fake/contacts`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ email, firstname: "Casey" }),
	});

	await signIn(page);
	await crmPageFresh(page);
	await page.getByRole("button", { name: "Connect HubSpot" }).click();
	// HubSpot's consent page (the stand-in's), then back.
	await page.getByRole("link", { name: "Connect app" }).click();
	await expect(page).toHaveURL(/\/admin\/crm\?crm=connected$/);
	await expect(page.locator("[data-crm-came-back]")).toContainText("HubSpot is connected");
	await expect(page.locator("[data-crm-status]")).toHaveAttribute("data-crm-status", "active");

	// The first run starts at once and fills in the contact.
	await expect
		.poll(async () => (await contact(email))?.monopane_courses_enrolled, { timeout: 60_000 })
		.toBe("1");
	// The page follows the run on its own, with no reload (#798).
	await expect(page.locator('[data-crm-count="sent"]')).not.toContainText(": 0", {
		timeout: 45_000,
	});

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
	await expect(page.locator("[data-admin-user-crm]")).toContainText("their record there");
});

test("an admin connects a Salesforce sandbox, and a person's completion reaches their Contact and its enrolment record", async ({
	page,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD && SALESFORCE);
	test.skip(
		!configured && process.env.CRM_TEST !== "required",
		"Needs the API and admin settings and SALESFORCE_URL",
	);
	expect(configured, "CRM_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	// A person, in a published course, whose Contact is in Salesforce already.
	const stamp = `sf${Date.now().toString(36)}${process.pid}`;
	const email = `crm-${stamp}@acme-crm.dev`;
	const { user, enrollment } = await enrolledPerson(stamp, email);
	await fetch(`${SALESFORCE}/__fake/records`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ type: "Contact", Email: email, LastName: "Example" }),
	});
	const theirs = async () =>
		(await salesforce("Contact")).find((row) => row.Email === email) ?? null;
	const record = async () =>
		(await salesforce("Academy_Enrollment__c")).find(
			(row) => row.Enrollment_Id__c === enrollment.id,
		) ?? null;

	await signIn(page);
	await crmPageFresh(page);
	const card = page.locator("[data-crm-salesforce]");
	await expect(card).toContainText("A Salesforce administrator connects");
	await card.getByLabel("Sandbox").check();
	await card.getByRole("button", { name: "Connect Salesforce" }).click();
	// Salesforce's consent page (the stand-in's sandbox login), then back.
	await page.getByRole("link", { name: "Allow" }).click();
	await expect(page).toHaveURL(/\/admin\/crm\?crm=connected$/);
	await expect(page.locator("[data-crm-came-back]")).toContainText("Salesforce is connected");
	await expect(page.locator("[data-crm-account]")).toContainText("sandbox");
	// The first run makes Monopane's fields in the org; another starts at once to send everyone.
	await page.getByRole("button", { name: "Send everyone again" }).click();
	await expect
		.poll(async () => (await theirs())?.Academy_Courses_Enrolled__c, { timeout: 90_000 })
		.toBe(1);
	expect((await record())?.Status__c).toBe("active");

	await api("PATCH", `/enrollments/${enrollment.id}`, { status: "completed" });
	await page.getByRole("button", { name: "Send everyone again" }).click();
	await expect.poll(async () => (await record())?.Status__c, { timeout: 90_000 }).toBe("completed");
	expect((await theirs())?.Academy_Courses_Completed__c).toBe(1);

	await page.goto(`/admin/users/${user.id}`);
	await expect(page.locator("[data-admin-user-crm]")).toContainText("their record there");

	// People in: a Contact of an Account of this type becomes a person, with its company.
	const made = async (type: string, fields: Record<string, unknown>) =>
		(await (
			await fetch(`${SALESFORCE}/__fake/records`, {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({ type, ...fields }),
			})
		).json()) as { Id: string };
	const group = await made("Account", { Name: `Group ${stamp}`, Type: stamp });
	const company = await made("Account", {
		Name: `Company ${stamp}`,
		ParentId: group.Id,
		Type: stamp,
	});
	const newcomer = await made("Contact", {
		Email: `in-${stamp}@acme-crm.dev`,
		LastName: "Newcomer",
		Title: "Buyer",
		AccountId: company.Id,
	});
	await page.getByRole("link", { name: "CRM" }).first().click();
	const settings = page.locator("[data-crm-settings]");
	await settings.getByRole("button", { name: "Save" }).click();
	await expect(page.getByText("Settings saved. They apply from the next send.")).toBeVisible();
	await settings.getByLabel("Add people from Salesforce").check();
	await expect(settings.getByLabel("Field name in Salesforce")).toHaveAttribute("required", "");
	await expect(settings.getByLabel("Value it must have")).toHaveAttribute("required", "");
	await settings.getByLabel("Whose field").selectOption("Account");
	await settings.getByLabel("Field name in Salesforce").fill("Type");
	await settings.getByLabel("Value it must have").fill(stamp);
	await settings.getByLabel("Extra field 1: whose").selectOption("Account");
	await settings.getByLabel("Extra field 1: name in Salesforce").fill("Type");
	await settings.getByLabel("Extra field 1: kept as").fill("accountType");
	await settings.getByRole("button", { name: "Save" }).click();
	// The attribute is the saved page's: what is typed or ticked sets only the property (#1311).
	await expect(settings.getByLabel("Value it must have")).toHaveAttribute("value", stamp);
	await page.getByRole("button", { name: "Send everyone again" }).click();
	await expect
		.poll(
			async () =>
				(await api("GET", `/users?externalId=${encodeURIComponent(`salesforce:${newcomer.Id}`)}`))
					.data?.[0] as unknown as { company?: string; parentCompany?: string } | undefined,
			{ timeout: 90_000 },
		)
		.toMatchObject({
			company: `Company ${stamp}`,
			parentCompany: `Group ${stamp}`,
			title: "Buyer",
			metadata: { accountType: stamp },
		});

	// People in from a Contact list view instead: its Contacts come in by Salesforce's own criteria.
	const viewed = await made("Contact", {
		Email: `view-${stamp}@acme-crm.dev`,
		LastName: "Viewed",
		Department: `Academy ${stamp}`,
	});
	await fetch(`${SALESFORCE}/__fake/list-views`, {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ label: `Academy ${stamp}`, where: `Department = 'Academy ${stamp}'` }),
	});
	await page.reload();
	await settings.getByLabel("Who comes in").selectOption({ label: `List view: Academy ${stamp}` });
	await expect(settings.getByLabel("Field name in Salesforce")).not.toHaveAttribute("required", "");
	await settings.getByRole("button", { name: "Save" }).click();
	// The saved page's own choice, as above: the first save's toast may still show after the reload.
	await expect(settings.getByLabel("Who comes in").locator("option[selected]")).toHaveText(
		`List view: Academy ${stamp}`,
	);
	await page.getByRole("button", { name: "Send everyone again" }).click();
	await expect
		.poll(
			async () =>
				(await api("GET", `/users?externalId=${encodeURIComponent(`salesforce:${viewed.Id}`)}`))
					.data?.[0] as unknown as { deactivatedAt?: string | null } | undefined,
			{ timeout: 90_000 },
		)
		.toMatchObject({ deactivatedAt: null });
});

test("an academy uses its organization's Salesforce, and what it writes names the academy", async ({
	page,
}) => {
	const configured = Boolean(API && KEY && PROJECT && EMAIL && PASSWORD && SALESFORCE);
	test.skip(
		!configured && process.env.CRM_TEST !== "required",
		"Needs the API and admin settings and SALESFORCE_URL",
	);
	expect(configured, "CRM_TEST=required, but the settings above are missing").toBe(true);
	test.setTimeout(240_000);

	const stamp = `org${Date.now().toString(36)}${process.pid}`;
	const email = `crm-${stamp}@acme-crm.dev`;
	const { enrollment } = await enrolledPerson(stamp, email);
	const person = (await (
		await fetch(`${SALESFORCE}/__fake/records`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ type: "Contact", Email: email, LastName: "Example" }),
		})
	).json()) as { Id: string };

	await signIn(page);
	// Frees the sandbox org the test before connected to this academy alone.
	await crmPageFresh(page);

	// The organization's connection, made as its owner makes it in Monopane's console.
	const login = (await (
		await fetch(`${API}/auth/login`, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
		})
	).json()) as { token: string };
	const asOwner = async (path: string, method = "GET", body?: unknown) =>
		fetch(`${API}${path}`, {
			method,
			headers: { Authorization: `Bearer ${login.token}`, "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		});
	const { organizationId } = (await (await asOwner(`/projects/${PROJECT}`)).json()) as {
		organizationId: string;
	};
	const shared = `/organizations/${organizationId}/crm-connection`;
	const { url } = (await (
		await asOwner(`${shared}/authorize`, "POST", { provider: "salesforce", environment: "sandbox" })
	).json()) as { url: string };
	const allow = (
		(await (await fetch(url)).text()).match(/href="([^"]+)">Allow/)?.[1] ?? ""
	).replace(/&amp;/g, "&");
	const back = await fetch(new URL(allow, url), { redirect: "manual" });
	expect(back.headers.get("location")).toContain("crm=connected");

	try {
		await page.reload();
		const offered = page.locator("[data-crm-shared]");
		await expect(offered).toContainText("sandbox");
		await offered.getByRole("button", { name: "Use your organization's Salesforce" }).click();
		await expect(page.locator("[data-crm-shared-in-use]")).toBeVisible();

		// Its first run makes the organization's own object and fields; the next sends everyone.
		const member = async () =>
			(await salesforce("Academy_Member__c")).find((row) => row.Contact__c === person.Id) ?? null;
		await expect(async () => {
			await page.getByRole("button", { name: "Send everyone again" }).click();
			await expect.poll(member, { timeout: 20_000 }).not.toBeNull();
		}).toPass({ timeout: 150_000 });
		const academy = (await member())?.Academy__c;
		expect(academy).toBeTruthy();
		const record = (await salesforce("Academy_Enrollment__c")).find(
			(row) => row.Enrollment_Id__c === enrollment.id,
		);
		expect(record?.Academy__c).toBe(academy);
	} finally {
		// Turned off here, then disconnected from the organization.
		await crmPageFresh(page);
		expect((await asOwner(shared, "DELETE")).status).toBe(204);
	}
});
