import { afterEach, describe, expect, it, vi } from "vitest";
import { adminsPage, isRole } from "../../src/lib/admin/admins";
import type { AdminApi } from "../../src/lib/admin/api";
import {
	activityPage,
	courseOutlinePage,
	newCoursePage,
	useModulePage,
} from "../../src/lib/admin/content";
import { crmPage, crmPeoplePage } from "../../src/lib/admin/crm";
import {
	courseDispatchesPage,
	dispatchLimitsPage,
	dispatchLtiPage,
	projectDispatchesPage,
} from "../../src/lib/admin/dispatches";
import { importPage, newPersonPage } from "../../src/lib/admin/people";
import { platformPage } from "../../src/lib/admin/platforms";
import { coursePreviewPage, lessonPreviewPage } from "../../src/lib/admin/preview";
import { completionsCsv } from "../../src/lib/admin/reports";
import { importView, settingsPage } from "../../src/lib/admin/settings";
import { findPerson, reportCsv, rulesPage } from "../../src/lib/admin/training";
import { quizAttempts, usersPage } from "../../src/lib/admin/users";
import { linesIn, workFacts, workPage } from "../../src/lib/admin/work";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

/**
 * Admin pages run against a stand-in Monopane (admin-harness.ts): what each
 * sends, and what it shows, after a form or a refusal.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const sent = (calls: { method: string; path: string }[], method: string) =>
	calls.filter((call) => call.method === method).map((call) => call.path);

describe("Import brand on the Settings page", () => {
	const FOUND = {
		domain: "knak.com",
		url: "https://knak.com/",
		proposal: {
			color: "#abd000",
			colorScheme: "dark",
			font: "plus-jakarta-sans",
			radius: 0.5,
			tint: 0,
			logoUrl: "https://knak.com/images/logo.svg",
			name: "Knak",
			reasons: {
				color: "The fill of “Watch a Demo”, the main button in the website's header.",
				colorScheme: "The website's page is dark (#19191b), so your site is dark for everyone.",
				font: "The website sets its text in Telegraf; Monopane does not offer it yet, and Plus Jakarta Sans is the nearest one it has.",
				radius: "The corners of the website's main button (8px).",
				tint: "The website's greys are neutral.",
				logoUrl: "The logo in the website's header, as it shows on its page.",
				name: "The name the website gives itself.",
			},
			sources: {
				color: { type: "page" },
				colorScheme: { type: "page" },
				font: { type: "page" },
				radius: { type: "page" },
				tint: { type: "page" },
				logoUrl: { type: "model" },
				name: { type: "page" },
			},
		},
		typeface: { heading: "Telegraf", body: "Telegraf" },
		navigation: {
			links: [
				{ label: "Platform", url: "https://knak.com/platform/" },
				{ label: "Pricing", url: "https://knak.com/pricing/" },
				{ label: "Bad", url: "javascript:alert(1)" },
			],
			action: { label: "Watch a Demo", url: "https://info.knak.com/demo-page.html" },
		},
		checked: true,
	};
	const SETTINGS = {
		look: {
			color: null,
			colorScheme: "auto",
			font: null,
			radius: null,
			tint: null,
			logoUrl: null,
			iconUrl: "https://acme.com/icon.png",
		},
		words: { name: "Academy", heading: "Hello", text: null, termsUrl: null, privacyUrl: null },
		navigation: { links: [], action: null },
		features: {
			catalog: true,
			paths: false,
			selling: true,
			certificates: true,
			userConnector: false,
			dispatches: false,
			accessCodes: true,
		},
		signIn: { emailLink: true, singleSignOn: true },
		isDraft: false,
		hasDraft: false,
		updatedAt: null,
		previewUrl: "https://acme-git-preview.monopane.dev",
	};

	/** Monopane's newest import, `ago` seconds after it started, ended `ended` seconds after that. */
	const job = (status: string, ago: number, more: Record<string, unknown> = {}) => ({
		id: "job_1",
		type: "brand_import",
		status,
		payload: { domain: "knak.com" },
		result: null,
		error: null,
		createdAt: new Date(Date.now() - ago * 1000).toISOString(),
		completedAt:
			status === "pending" || status === "running"
				? null
				: new Date(Date.now() - ago * 1000 + 30_000).toISOString(),
		...more,
	});
	const settingsWith = async (newest: unknown, updatedAt: string | null = null) => {
		const calls = monopane(
			{
				"GET /branding": { color: null, colorScheme: "auto", updatedAt },
				"GET /jobs": list(newest ? [newest] : []),
			},
			["project.branding.manage"],
		);
		const result = await settingsPage(adminPage("/admin/settings"));
		return { calls, data: result.data };
	};

	it("starts the import as a job, which carries on if the person leaves, and changes nothing", async () => {
		const calls = monopane({ "POST /branding/import": job("pending", 0) }, [
			"project.branding.manage",
		]);
		const result = await settingsPage(
			adminPage("/admin/settings", { form: { do: "import", address: "knak.com" } }),
		);
		expect(calls.find((c) => c.method === "POST")?.body).toEqual({
			address: "knak.com",
			background: true,
		});
		expect(location(result)).toBe("/admin/settings#import");
		expect(sent(calls, "PUT")).toEqual([]);
	});

	it("shows the newest import while it runs, counted from when it started", async () => {
		const { calls, data } = await settingsWith(job("running", 12));
		expect(calls.find((c) => c.path === "/jobs")?.query.get("type")).toBe("brand_import");
		expect(data?.importing?.domain).toBe("knak.com");
		expect(data?.importing?.seconds).toBeGreaterThanOrEqual(12);
		expect(data?.importAddress).toBe("knak.com");
		expect(data?.imported).toBe(null);
	});

	it("says an import still running after two minutes stopped before it finished", async () => {
		const { data } = await settingsWith(job("running", 300));
		expect(data?.importing).toBe(null);
		expect(data?.importFailed).toBe(
			"The import of knak.com stopped before it finished. Try again.",
		);
	});

	it("says why the newest import found nothing, in plain words only", async () => {
		const why =
			"knak.com turned away the browser Monopane opened it with, as some sites do with automated visitors. Set the branding by hand instead.";
		expect((await settingsWith(job("failed", 40, { error: why }))).data?.importFailed).toBe(why);
		const raw = await settingsWith(
			job("failed", 40, { error: "renderPage failed for job_k3j4h5g6f7" }),
		);
		expect(raw.data?.importFailed).toBe(
			"knak.com could not be read. Try again, or set the branding by hand.",
		);
	});

	it("no longer shows an import a day old, or one the settings changed after", async () => {
		const old = await settingsWith(job("completed", 2 * 24 * 60 * 60, { result: FOUND }));
		expect(old.data?.imported).toBe(null);
		const applied = await settingsWith(
			job("completed", 600, { result: FOUND }),
			new Date(Date.now() - 60_000).toISOString(),
		);
		expect(applied.data?.imported).toBe(null);
		expect(applied.data?.importFailed).toBe(null);
	});

	it("shows what the newest import found and where it came from", async () => {
		const { calls, data } = await settingsWith(job("completed", 60, { result: FOUND }));
		expect(sent(calls, "PUT")).toEqual([]);
		const imported = data?.imported;
		expect(imported?.rows.find((r) => r.name === "Main colour")).toMatchObject({
			value: "#abd000",
			swatch: "#abd000",
			source: "Read from your website",
		});
		expect(imported?.rows.find((r) => r.name === "Typeface")?.value).toBe(
			"Plus Jakarta Sans, for your Telegraf",
		);
		expect(imported?.rows.find((r) => r.name === "Logo")?.source).toBe(
			"Chosen from a screenshot of your website",
		);
		expect(imported?.rows.find((r) => r.name === "Light or dark")?.value).toBe("Always dark");
		// Only https links reach the page.
		expect(imported?.links.map((l) => l.label)).toEqual(["Platform", "Pricing"]);
		expect(imported?.preview).toMatchObject({ dark: true, color: "#abd000", onColor: "#000000" });
		expect(imported?.fields).toMatchObject({
			"look.color": "#abd000",
			"look.colorScheme": "dark",
			"navigation.links.1.label": "Pricing",
			"navigation.action.url": "https://info.knak.com/demo-page.html",
		});
	});

	it("shows a template academy the preview of its stylesheet, and only the simple values (#698)", () => {
		const source = {
			previewUrl: "https://acme-dpl12345.monopane.dev",
			diff: "+\t--brand: #3a1fd1;",
		};
		const imported = importView({ ...FOUND, source } as never, true);
		expect(imported.source).toEqual(source);
		expect(imported.rows.map((r) => r.name)).toEqual(["Light or dark", "Logo", "Name"]);
		expect(Object.keys(imported.fields).filter((name) => name.startsWith("look."))).toEqual([
			"look.colorScheme",
			"look.logoUrl",
		]);
		// Not an https address: no link to it.
		expect(
			importView({ ...FOUND, source: { ...source, previewUrl: "javascript:x" } } as never, true)
				.source,
		).toBe(null);
		expect(importView({ ...FOUND, source } as never).source).toBe(null);
	});

	it("shows a dark site's colour as dark mode's, and its header in it (#636)", async () => {
		const found = {
			...FOUND,
			proposal: {
				...FOUND.proposal,
				color: "#058df5",
				darkColor: "#abd000",
				reasons: { ...FOUND.proposal.reasons, darkColor: "The site is dark." },
				sources: { ...FOUND.proposal.sources, darkColor: { type: "page" } },
			},
		};
		const imported = (await settingsWith(job("completed", 60, { result: found }))).data?.imported;
		expect(imported?.rows.find((r) => r.name === "Dark mode colour")).toMatchObject({
			value: "#abd000",
			swatch: "#abd000",
			reason: "The site is dark.",
		});
		expect(imported?.rows.find((r) => r.name === "Main colour")?.value).toBe("#058df5");
		expect(imported?.preview).toMatchObject({ dark: true, color: "#abd000", onColor: "#000000" });
		expect(imported?.fields).toMatchObject({
			"look.color": "#058df5",
			"look.darkColor": "#abd000",
		});
		// None proposed: no row, and the field is left empty.
		const none = (await settingsWith(job("completed", 60, { result: FOUND }))).data?.imported;
		expect(none?.rows.some((r) => r.name === "Dark mode colour")).toBe(false);
		expect(none?.fields["look.darkColor"]).toBe("");
	});

	it("shows the logo on the header's colour when one was found (#672)", async () => {
		const found = {
			...FOUND,
			proposal: {
				...FOUND.proposal,
				headerColor: "#4d148c",
				reasons: { ...FOUND.proposal.reasons, headerColor: "The bar the logo sits on." },
				sources: { ...FOUND.proposal.sources, headerColor: { type: "page" } },
			},
		};
		const imported = (await settingsWith(job("completed", 60, { result: found }))).data?.imported;
		expect(imported?.rows.find((r) => r.name === "Header colour")).toMatchObject({
			value: "#4d148c",
			swatch: "#4d148c",
			reason: "The bar the logo sits on.",
		});
		expect(imported?.preview).toMatchObject({ header: "#4d148c", onHeader: "#ffffff" });
		expect(imported?.fields["look.headerColor"]).toBe("#4d148c");
		// None proposed: no row, the header as the page, and the field left empty.
		const none = (await settingsWith(job("completed", 60, { result: FOUND }))).data?.imported;
		expect(none?.rows.some((r) => r.name === "Header colour")).toBe(false);
		expect(none?.preview).toMatchObject({ header: null, onHeader: null });
		expect(none?.fields["look.headerColor"]).toBe("");
		// Anything but #rrggbb is dropped before it reaches a style.
		const bad = { ...found, proposal: { ...found.proposal, headerColor: "red;}" } };
		expect(
			(await settingsWith(job("completed", 60, { result: bad }))).data?.imported?.preview.header,
		).toBe(null);
	});

	it("says why a website could not be read, and keeps the settings as they are", async () => {
		monopane({
			"GET /branding": { color: "#2f4bdb", font: "inter", name: "Acme Academy", updatedAt: null },
			"POST /branding/import": refusal(
				422,
				"acme.com turned away the browser Monopane opened it with, as some sites do with automated visitors. Set the branding by hand instead.",
			),
		});
		const result = await settingsPage(
			adminPage("/admin/settings", { form: { do: "import", address: "acme.com" } }),
		);
		expect(result.data?.error).toContain("turned away the browser");
		expect(result.data?.imported).toBe(null);
		expect(result.data?.values).toMatchObject({
			"look.color": "#2f4bdb",
			"words.name": "Acme Academy",
		});
	});

	it("draws every language ticked again when Monopane refuses a save", async () => {
		monopane({
			"GET /template-settings": SETTINGS,
			"PUT /template-settings": new Response(
				JSON.stringify({
					error: {
						code: "VALIDATION_ERROR",
						message: "Offer the site's own language too",
						details: {
							fields: [{ field: "words.languages", message: "Offer the site's own language too" }],
						},
					},
				}),
				{ status: 422, headers: { "Content-Type": "application/json" } },
			),
		});
		const context = adminPage("/admin/settings", { config: { template: "academy" } as never });
		const form = new FormData();
		form.set("do", "save");
		form.set("words.language", "es");
		for (const tag of ["en", "de", "fr"]) form.append("words.languages", tag);
		(context as { request: Request }).request = new Request(context.url, {
			method: "POST",
			body: form,
		});
		const result = await settingsPage(context);
		expect(result.data?.errors["words.languages"]).toBe("Offer the site's own language too");
		expect(result.data?.values["words.language"]).toBe("es");
		expect(result.data?.values["words.languages"]).toBe("en,de,fr");
	});

	it("applies it to a template's draft, links included, keeping the rest of the draft", async () => {
		const calls = monopane({
			"GET /template-settings": SETTINGS,
			"PUT /template-settings": SETTINGS,
		});
		const fields: Record<string, string> = {
			do: "import-apply",
			"look.color": "#abd000",
			"look.colorScheme": "dark",
			"look.font": "plus-jakarta-sans",
			"look.radius": "0.5",
			"look.tint": "0",
			"look.logoUrl": "https://knak.com/images/logo.svg",
			"words.name": "Knak",
			"navigation.links.0.label": "Platform",
			"navigation.links.0.url": "https://knak.com/platform/",
			"navigation.action.label": "Watch a Demo",
			"navigation.action.url": "https://info.knak.com/demo-page.html",
		};
		const result = await settingsPage(
			adminPage("/admin/settings", { form: fields, config: { template: "academy" } as never }),
		);
		const put = calls.find((c) => c.method === "PUT");
		expect(put?.query.get("preview")).toBe("true");
		expect(put?.body).toMatchObject({
			// The colours, typeface and corners are the academy's stylesheet's (#698).
			look: {
				color: null,
				font: null,
				colorScheme: "dark",
				radius: null,
				logoUrl: "https://knak.com/images/logo.svg",
				iconUrl: "https://acme.com/icon.png",
			},
			words: { name: "Knak", heading: "Hello" },
			navigation: {
				links: [{ label: "Platform", url: "https://knak.com/platform/" }],
				action: { label: "Watch a Demo", url: "https://info.knak.com/demo-page.html" },
			},
			features: { paths: false },
		});
		expect(location(result)).toContain("/admin/settings");
	});

	it("applies the look and the name to the branding of an academy run as its own code, keeping what was not found", async () => {
		const calls = monopane({
			"GET /branding": {
				color: "#111111",
				logoUrl: "https://acme.com/logo.svg",
				name: "Old",
				updatedAt: null,
			},
			"PUT /branding": {},
		});
		await settingsPage(
			adminPage("/admin/settings", {
				form: {
					do: "import-apply",
					"look.color": "#abd000",
					"look.colorScheme": "dark",
					"words.name": "Knak",
				},
			}),
		);
		expect(calls.find((c) => c.method === "PUT")?.body).toMatchObject({
			color: "#abd000",
			colorScheme: "dark",
			name: "Knak",
			// No logo was found: the academy's own stays.
			logoUrl: "https://acme.com/logo.svg",
		});
	});

	it("puts it in the form to edit first", async () => {
		monopane({
			"GET /branding": { color: "#2f4bdb", colorScheme: "auto", name: "Acme", updatedAt: null },
		});
		const result = await settingsPage(
			adminPage("/admin/settings", {
				form: {
					do: "import-edit",
					"look.color": "#abd000",
					"look.colorScheme": "dark",
					"words.name": "Knak",
				},
			}),
		);
		expect(result.data?.values).toMatchObject({
			"look.color": "#abd000",
			"look.colorScheme": "dark",
			"words.name": "Knak",
		});
	});
});
describe("a person's work details", () => {
	const ann = { id: "usr_ann", email: "ann@acme.com", managerId: "usr_lee" };
	const save = (manager: string, more: Record<string, string> = {}) =>
		workPage(
			adminPage("/admin/users/usr_ann/work", {
				params: { userId: "usr_ann" },
				form: { do: "save-work", title: "Lead", manager, ...more },
			}),
		);

	it("show their company, a link to its people, and save it with its parent company", async () => {
		const calls = monopane(
			{ "GET /users/usr_ann": { ...ann, managerId: null }, "PATCH /users/usr_ann": ann },
			["project.users.write"],
		);
		await save("", { company: "Acme Retail", parentCompany: "Acme" });
		expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({
			company: "Acme Retail",
			parentCompany: "Acme",
		});
		const { adminApi } = await import("../../src/lib/admin/api");
		const api = adminApi(adminPage("/admin").locals.config, { token: "t", expires: 0 });
		const work = await workFacts(api, {
			...ann,
			externalId: "x",
			displayName: "Ann",
			managerId: null,
			company: "Acme Retail",
			parentCompany: "Acme",
		});
		expect(work.facts).toEqual([
			{ name: "Company", value: "Acme Retail" },
			{ name: "Parent company", value: "Acme" },
		]);
		expect(work.company).toEqual({
			name: "Acme Retail",
			href: "/admin/users?company=Acme%20Retail",
		});
	});

	it("save the language of the academy's emails to them, one the academy offers or none", async () => {
		const calls = monopane(
			{ "GET /users/usr_ann": { ...ann, managerId: null }, "PATCH /users/usr_ann": ann },
			["project.users.write"],
		);
		await save("", { language: "fr" });
		expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ language: "fr" });
		await save("", { language: "" });
		expect(calls.filter((call) => call.method === "PATCH")[1]?.body).toMatchObject({
			language: null,
		});
		const refused = await save("", { language: "xx" });
		expect(refused.data?.error).toBe("Choose one of the site's languages.");
	});

	it("keep a manager who has no email address when the field was left as it was", async () => {
		const calls = monopane(
			{
				"GET /users/usr_ann": ann,
				"GET /users/usr_lee": { id: "usr_lee", email: null, externalId: "dispatch:d:42" },
				"PATCH /users/usr_ann": ann,
			},
			["project.users.write"],
		);
		await save("");
		const patch = calls.find((call) => call.method === "PATCH");
		expect(patch?.body).toMatchObject({ title: "Lead" });
		expect(patch?.body).not.toHaveProperty("managerId");
	});

	it("remove a manager who has no email address when No manager is ticked", async () => {
		const calls = monopane(
			{
				"GET /users/usr_ann": ann,
				"GET /users/usr_lee": { id: "usr_lee", email: null, externalId: "dispatch:d:42" },
				"PATCH /users/usr_ann": ann,
			},
			["project.users.write"],
		);
		await save("", { noManager: "on" });
		expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ managerId: null });
	});

	it("still remove a manager whose address was cleared", async () => {
		const calls = monopane(
			{
				"GET /users/usr_ann": ann,
				"GET /users/usr_lee": { id: "usr_lee", email: "lee@acme.com" },
				"PATCH /users/usr_ann": ann,
			},
			["project.users.write"],
		);
		await save("");
		expect(calls.find((call) => call.method === "PATCH")?.body).toMatchObject({ managerId: null });
	});
});

describe("a client's training lead on People, Admins", () => {
	const KAI = {
		userId: "usr_kai",
		role: "recipient",
		company: "Acme",
		displayName: "Kai",
		email: null,
	};
	const stand = () =>
		monopane(
			{
				"GET /admin-roles": list([KAI]),
				"GET /companies": list(["Acme", "Globex"]),
				"PUT /users/usr_kai/admin-role": KAI,
			},
			["project.admin_roles.manage"],
		);

	it("chooses the company from the academy's, and refuses one it does not have", async () => {
		const calls = stand();
		const page = await adminsPage(adminPage("/admin/users/admins?change=usr_kai"));
		expect(page.data?.companies).toEqual(["Acme", "Globex"]);
		expect(page.data?.change?.userId).toBe("usr_kai");

		const refused = await adminsPage(
			adminPage("/admin/users/admins", {
				form: {
					do: "change-role",
					user: "usr_kai",
					role: "recipient",
					company: "acme ltd",
					current: "Acme",
				},
			}),
		);
		expect(refused.data?.error).toBe("Choose one of the companies here.");
		// The change form stays open with what was sent; the add form keeps its own.
		expect(refused.data?.change?.userId).toBe("usr_kai");
		expect(refused.data?.changeValues.company).toBe("acme ltd");
		expect(refused.data?.values).toEqual({ role: "editor" });
		expect(sent(calls, "PUT")).toEqual([]);
	});

	it("changes the company on the row, clears it, and drops it for another role", async () => {
		const calls = stand();
		for (const [role, company] of [
			["recipient", "Globex"],
			["recipient", ""],
			["viewer", "Globex"],
		]) {
			const done = await adminsPage(
				adminPage("/admin/users/admins", {
					form: { do: "change-role", user: "usr_kai", role, company, current: "Acme" },
				}),
			);
			expect(location(done)).toMatch(/^\/admin\/users\/admins\?done=/);
		}
		expect(calls.filter((call) => call.method === "PUT").map((call) => call.body)).toEqual([
			{ role: "recipient", company: "Globex" },
			{ role: "recipient", company: null },
			{ role: "viewer" },
		]);
	});
});

describe("a new Recipient below the Business plan", () => {
	it("is refused with Monopane's own sentence, in plain words", async () => {
		const why =
			"A customer's own login to download packages needs the Business plan or higher; this organization is on Pro.";
		monopane(
			{
				"GET /admin-roles": list([]),
				"GET /companies": list([]),
				"GET /users": list([{ id: "usr_kai", email: "kai@acme.dev" }]),
				"PUT /users/usr_kai/admin-role": refusal(402, why),
			},
			["project.admin_roles.manage"],
		);
		const page = await adminsPage(
			adminPage("/admin/users/admins", {
				form: { do: "add-admin", email: "kai@acme.dev", role: "recipient" },
			}),
		);
		expect(page.data?.error).toBe(why);
		expect(page.data?.values.role).toBe("recipient");
	});
});

describe("a client company's people", () => {
	it("are the people of that name, linked to its reports, its sign-in of the same name and its admins", async () => {
		const calls = monopane(
			{
				"GET /courses": list([]),
				"GET /users": list([]),
				"GET /sso/connections": list([
					{ id: "ssc_other", name: "Other" },
					{ id: "ssc_acme", name: "acme" },
				]),
				"GET /admin-roles": list([
					{
						userId: "usr_kai",
						role: "recipient",
						company: "Acme",
						displayName: "Kai",
						email: null,
					},
					{
						userId: "usr_lee",
						role: "recipient",
						company: "Other",
						displayName: "Lee",
						email: null,
					},
					{ userId: "usr_max", role: "admin", company: null, displayName: "Max", email: null },
					{
						userId: "usr_old",
						role: "recipient",
						company: "Acme",
						displayName: "Old",
						email: null,
						deactivated: true,
					},
				]),
			},
			["project.sso.read", "project.admin_roles.read"],
		);
		const result = await usersPage(adminPage("/admin/users?company=Acme"));
		expect(calls.find((call) => call.path === "/users")?.query.get("company")).toBe("Acme");
		expect(result.data?.company).toEqual({
			name: "Acme",
			clearHref: "/admin/users",
			reportsHref: "/admin/reports?company=Acme",
			signInHref: "/admin/users/single-sign-on/ssc_acme",
			admins: [{ name: "Kai", href: "/admin/users/usr_kai" }],
		});
	});

	it("leave out the sign-in and admins for someone who may not see them", async () => {
		const calls = monopane({ "GET /courses": list([]), "GET /users": list([]) });
		const result = await usersPage(adminPage("/admin/users?company=Acme"));
		expect(calls.some((call) => call.path === "/sso/connections")).toBe(false);
		expect(calls.some((call) => call.path === "/admin-roles")).toBe(false);
		expect(result.data?.company).toMatchObject({ signInHref: null, admins: [] });
	});
});

describe("finding the person training is assigned to", () => {
	const searching = (data: unknown[]) =>
		({ get: async () => ({ data, nextCursor: null, hasMore: false }) }) as unknown as AdminApi;

	it("is never someone whose address only holds the one typed", async () => {
		const joann = { id: "usr_jo", email: "joann@acme.com", externalId: "demo:joann@acme.com" };
		expect(await findPerson(searching([joann]), "ann@acme.com")).toBeUndefined();
	});

	it("is the exact address, the reference, or the reference that holds the address", async () => {
		const ann = { id: "usr_ann", email: "Ann@acme.com", externalId: "sso:x:1" };
		expect(await findPerson(searching([ann]), "ann@acme.com")).toBe(ann);
		expect(await findPerson(searching([ann]), "sso:x:1")).toBe(ann);
		const demo = { id: "usr_d", email: null, externalId: "demo:ann@acme.com" };
		expect(await findPerson(searching([demo]), "ann@acme.com")).toBe(demo);
	});

	it("asks for enough people to find the exact one among many like it", async () => {
		const calls = monopane({ "GET /users": list([]) });
		const { adminApi } = await import("../../src/lib/admin/api");
		const api = adminApi(adminPage("/admin").locals.config, { token: "t", expires: 0 });
		await findPerson(api, "ann@acme.com");
		expect(calls[0]?.query.get("limit")).toBe("100");
	});
});

describe("Publish everything", () => {
	const answers = {
		"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "published" },
		"GET /courses/crs_1/modules": list([
			{ id: "mod_old", courseIds: ["crs_1"], title: "Old", status: "archived", position: 0 },
		]),
		"GET /activities": list([]),
		"GET /courses/crs_1/lessons": list([
			{ id: "lsn_1", title: "One", status: "published", moduleId: null, position: 0 },
		]),
		"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
		"GET /courses/crs_1/checks": { ready: true, findings: [] },
		"POST /courses/crs_1/publish": {},
	};
	const EDITOR = ["project.content.write"];

	it("publishes the course and everything in it in one request", async () => {
		const calls = monopane(answers, EDITOR);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", {
				params: { courseId: "crs_1" },
				form: { do: "publish-all", confirm: "yes" },
			}),
		);
		expect(location(result)).toMatch(/^\/admin\/courses\/crs_1\?done=/);
		expect(sent(calls, "POST")).toEqual(["/courses/crs_1/publish"]);
		expect(sent(calls, "PATCH")).toEqual([]);
	});

	it("publishes nothing, and takes nothing down, unless it was confirmed in its dialog", async () => {
		const forms: Record<string, string>[] = [
			{ do: "publish-all" },
			{ do: "toggle-course", status: "published" },
		];
		for (const form of forms) {
			const calls = monopane(answers, EDITOR);
			const result = await courseOutlinePage(
				adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" }, form }),
			);
			expect(result.data?.error).toMatch(/^Confirm /);
			expect([...sent(calls, "POST"), ...sent(calls, "PATCH")]).toEqual([]);
		}
	});

	it("takes the course down once confirmed", async () => {
		const calls = monopane({ ...answers, "PATCH /courses/crs_1": {} }, EDITOR);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", {
				params: { courseId: "crs_1" },
				form: { do: "toggle-course", status: "published", confirm: "yes" },
			}),
		);
		expect(decodeURIComponent(location(result) ?? "")).toContain("Course moved back to draft");
		expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ status: "draft" });
	});

	it("is offered for a draft activity in a course otherwise published", async () => {
		monopane(
			{
				...answers,
				"GET /courses/crs_1/checks": {
					ready: true,
					findings: [
						{
							code: "draft",
							severity: "warning",
							kind: "activity",
							id: "act_1",
							title: "A",
							lessonId: "lsn_1",
						},
					],
				},
			},
			EDITOR,
		);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.drafts).toEqual([{ title: "A", kind: "activity" }]);
	});

	it("is not offered for a course whose only unpublished parts are archived", async () => {
		monopane(answers, EDITOR);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.drafts).toEqual([]);
	});

	it("lists what to look at before publishing, in plain words", async () => {
		monopane({
			...answers,
			"GET /courses/crs_1/checks": {
				ready: false,
				findings: [
					{ code: "draft", severity: "warning", kind: "lesson", id: "lsn_1", title: "One" },
					{
						code: "draft",
						severity: "warning",
						kind: "activity",
						id: "act_1",
						title: "A",
						lessonId: "lsn_1",
					},
					{ code: "no_cover", severity: "warning", kind: "course", id: "crs_1", title: "Course" },
					{
						code: "empty_reading",
						severity: "error",
						kind: "activity",
						id: "act_1",
						title: "A",
						lessonId: "lsn_1",
					},
					{
						code: "untranslated",
						severity: "warning",
						kind: "lesson",
						id: "lsn_1",
						title: "One",
						language: "fr",
					},
					{
						code: "untranslated",
						severity: "warning",
						kind: "course",
						id: "crs_1",
						title: "Course",
						language: "fr",
					},
					{
						code: "changed_since_translated",
						severity: "warning",
						kind: "activity",
						id: "act_1",
						title: "A",
						lessonId: "lsn_1",
						language: "fr",
					},
				],
			},
		});
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.checks).toEqual([
			{
				title: "One",
				meta: "Not published yet, so learners do not see it.",
				href: "/admin/courses/crs_1/lessons/lsn_1",
			},
			{
				title: "A",
				meta: "Not published yet, so learners do not see it.",
				href: "/admin/courses/crs_1/lessons/lsn_1/activities/act_1",
			},
			{
				title: "Course",
				meta: "The course has no cover picture.",
				href: "/admin/courses/crs_1/details",
			},
			{
				title: "A",
				meta: "This reading has no text.",
				href: "/admin/courses/crs_1/lessons/lsn_1/activities/act_1",
			},
			{
				title: "French",
				meta: "2 parts not translated, 1 part changed since translated",
				href: "/admin/courses/crs_1/translations/fr",
			},
		]);
	});
});

describe("a saved activity", () => {
	const reading = {
		id: "act_1",
		type: "reading",
		title: "Read",
		status: "published",
		position: 0,
		config: { content: "Text" },
	};
	const save = (status: string) => {
		const calls = monopane({
			"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status },
			"GET /courses/crs_1/lessons/lsn_1": {
				id: "lsn_1",
				title: "Lesson",
				status: "published",
				moduleId: null,
			},
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([reading]),
			"PATCH /courses/crs_1/lessons/lsn_1/activities/act_1": reading,
		});
		return activityPage(
			adminPage("/admin/courses/crs_1/lessons/lsn_1/activities/act_1", {
				params: { courseId: "crs_1", lessonId: "lsn_1", activityId: "act_1" },
				form: { title: "Read", content: "New text" },
			}),
		).then((result) => ({
			calls,
			done: new URL(location(result) ?? "", "http://x").searchParams.get("done"),
		}));
	};

	it("says learners see the change now when they do", async () => {
		expect((await save("published")).done).toBe("Reading saved. Learners see the change now.");
	});

	it("says only that it was saved while the course is a draft", async () => {
		expect((await save("draft")).done).toBe("Reading saved");
	});
});

describe("uploading a video to its activity", () => {
	const post = (form: Record<string, string | File>, checked: unknown = READY) => {
		const calls = monopane({
			"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "draft" },
			"GET /courses/crs_1/lessons/lsn_1": {
				id: "lsn_1",
				title: "Lesson",
				status: "draft",
				moduleId: null,
			},
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([]),
			"POST /uploads": { upload: { id: "upl_1" }, uploadUrl: "https://upload.example.com/v" },
			"PUT ": undefined, // the file, to the upload address
			"POST /uploads/upl_1/complete": checked,
			"POST /courses/crs_1/lessons/lsn_1/activities": { id: "act_1", type: "video" },
		});
		return activityPage(
			adminPage("/admin/courses/crs_1/lessons/lsn_1/activities/new?type=video", {
				params: { courseId: "crs_1", lessonId: "lsn_1", activityId: "new" },
				form,
			}),
		).then((result) => ({ calls, result }));
	};
	const READY = { id: "upl_1", kind: "video", url: "https://c.example/f/k/tour.mp4" };
	const FORM = { do: "add-activity", type: "video", title: "Tour", url: "", uploadId: "upl_1" };

	it("hands the page's script an address for an MP4 of the lesson, and refuses another kind", async () => {
		const { calls, result } = await post({
			do: "video-address",
			fileName: "tour.mp4",
			size: "2048",
		});
		expect(await result.response?.json()).toEqual({
			uploadId: "upl_1",
			uploadUrl: "https://upload.example.com/v",
			headers: {},
		});
		expect(calls.find((call) => call.path === "/uploads")?.body).toEqual({
			name: "tour.mp4",
			contentType: "video/mp4",
			size: 2048,
			purpose: "lesson",
			lessonId: "lsn_1",
		});
		const mov = await post({ do: "video-address", fileName: "tour.mov", size: "2048" });
		expect(mov.result.response?.status).toBe(400);
		expect(mov.calls.some((call) => call.path === "/uploads")).toBe(false);
	});

	it("has Monopane check the file, whose address becomes the activity's", async () => {
		const { calls } = await post(FORM);
		const made = calls.find((call) => call.method === "POST" && call.path.endsWith("/activities"));
		expect(made?.body).toMatchObject({ type: "video", config: { url: READY.url } });
	});

	it("says why a file is refused and makes nothing, and keeps the address when the rest is", async () => {
		const refused = await post(FORM, refusal(422, "This video is HEVC (H.265)."));
		expect(refused.result.data?.error).toContain("HEVC");
		expect(refused.result.data?.values.title).toBe("Tour");
		expect(
			refused.calls.some((call) => call.path.endsWith("/activities") && call.method === "POST"),
		).toBe(false);
		const chapters = await post({ ...FORM, chapters: "not a time" });
		expect(chapters.result.data?.error).toBeTruthy();
		expect(chapters.result.data?.values.url).toBe(READY.url);
	});

	it("keeps a caption file, in place of the one in its language", async () => {
		const VTT = { id: "upl_1", kind: "captions", url: "https://c.example/f/k/en.vtt" };
		const fields = {
			do: "add-activity",
			type: "video",
			title: "Tour",
			url: "https://cdn.example.com/a.mp4",
			captions: "EN https://cdn.example.com/old.vtt\nfr https://cdn.example.com/fr.vtt",
			captionLanguage: "en",
			captionFile: new File(["WEBVTT\n"], "en.vtt"),
		};
		const { calls } = await post(fields, VTT);
		expect(calls.find((call) => call.path === "/uploads")?.body).toMatchObject({
			contentType: "text/vtt",
			purpose: "lesson",
			lessonId: "lsn_1",
		});
		const made = calls.find((call) => call.method === "POST" && call.path.endsWith("/activities"));
		expect(made?.body).toMatchObject({
			config: {
				captions: [
					{ language: "en", url: VTT.url },
					{ language: "fr", url: "https://cdn.example.com/fr.vtt" },
				],
			},
		});
		for (const [change, why] of [
			[{ captionFile: new File(["1\n"], "en.srt") }, /WebVTT/],
			[{ captionLanguage: "" }, /language/],
			[{ captionLanguage: "English" }, /language/],
		] as const) {
			const refused = await post({ ...fields, ...change }, VTT);
			expect(refused.result.data?.error).toMatch(why);
			expect(refused.calls.some((call) => call.path === "/uploads")).toBe(false);
		}
	});
});

describe("deleting a quiz's only question", () => {
	it("is refused, and the quiz's form shows the quiz as it is", async () => {
		const quiz = {
			id: "act_1",
			type: "quiz",
			title: "Check",
			status: "draft",
			position: 0,
			config: {
				passingThreshold: 0.8,
				questions: [{ id: "q_1", type: "fill_in_blank", text: "?" }],
			},
		};
		monopane({
			"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "draft" },
			"GET /courses/crs_1/lessons/lsn_1": {
				id: "lsn_1",
				title: "Lesson",
				status: "draft",
				moduleId: null,
			},
			"GET /courses/crs_1/modules": list([]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([quiz]),
		});
		const result = await activityPage(
			adminPage("/admin/courses/crs_1/lessons/lsn_1/activities/act_1", {
				params: { courseId: "crs_1", lessonId: "lsn_1", activityId: "act_1" },
				form: { do: "delete-question", questionId: "q_1" },
			}),
		);
		expect(result.data?.error).toMatch(/at least one question/);
		expect(result.data?.values).toMatchObject({ title: "Check", passPercent: "80" });
	});
});

describe("deleting a module", () => {
	it("is refused while a lesson is in it, though the page offered it", async () => {
		const calls = monopane({
			"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "draft" },
			"GET /courses/crs_1/modules": list([
				{ id: "mod_1", courseIds: ["crs_1"], title: "One", status: "draft", position: 0 },
			]),
			"GET /activities": list([]),
			"GET /courses/crs_1/lessons": list([
				{
					id: "lsn_1",
					title: "Added in another tab",
					status: "draft",
					moduleId: "mod_1",
					position: 0,
				},
			]),
			"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
			"GET /courses/crs_1/checks": { ready: true, findings: [] },
			"DELETE /courses/crs_1/modules/mod_1": undefined,
		});
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", {
				params: { courseId: "crs_1" },
				form: { do: "delete-module", id: "mod_1" },
			}),
		);
		expect(sent(calls, "DELETE")).toEqual([]);
		expect(result.data?.error).toMatch(/lessons/);
	});
});

describe("taking a shared module out of a course (#978)", () => {
	const modules = list([
		{ id: "mod_1", courseIds: ["crs_1"], title: "Own", status: "draft", position: 0 },
		{ id: "mod_2", courseIds: ["crs_2", "crs_1"], title: "Shared", status: "draft", position: 1 },
	]);

	it("sends the other modules, and says where it stays", async () => {
		const calls = monopane(
			{
				"GET /courses/crs_1/modules": modules,
				"GET /courses/crs_1/lessons": list([]),
				"GET /courses": list([{ id: "crs_2", title: "Induction", status: "draft" }]),
				"PUT /courses/crs_1/modules": list([]),
			},
			["project.content.write"],
		);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", {
				params: { courseId: "crs_1" },
				form: { do: "detach-module", id: "mod_2" },
			}),
		);
		expect(calls.find((call) => call.method === "PUT")?.body).toEqual({ moduleIds: ["mod_1"] });
		expect(decodeURIComponent(location(result) ?? "")).toContain(
			"Module taken out of this course. It stays in Induction.",
		);
	});

	it("still shows the course when the other courses' names cannot be read (#1130)", async () => {
		monopane(
			{
				"GET /courses/crs_1": { id: "crs_1", title: "Safety", slug: "safety", status: "draft" },
				"GET /courses/crs_1/modules": modules,
				"GET /courses/crs_1/lessons": list([]),
				"GET /courses/crs_1/stats": { totalEnrollments: 0, completedEnrollments: 0 },
				"GET /courses/crs_1/checks": { ready: true, findings: [] },
				"GET /activities": list([]),
				"GET /courses": refusal(500, "Something went wrong."),
			},
			["project.content.write"],
		);
		const result = await courseOutlinePage(
			adminPage("/admin/courses/crs_1", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.sections.map((section) => section.module?.elsewhere)).toEqual([
			[],
			["another course"],
		]);
	});
});

describe("a course's preview", () => {
	const course = { id: "crs_1", title: "Course", slug: "course", status: "published", tags: [] };

	it("leaves out the lessons of an archived module, as learners' pages do", async () => {
		monopane({
			"GET /courses/crs_1": course,
			"GET /courses/crs_1/modules": list([
				{ id: "mod_old", title: "Old material", status: "archived", position: 0 },
			]),
			"GET /activities": list([]),
			"GET /courses/crs_1/lessons": list([
				{
					id: "lsn_old",
					title: "Hidden lesson",
					status: "published",
					moduleId: "mod_old",
					position: 0,
				},
				{ id: "lsn_1", title: "Shown lesson", status: "published", moduleId: null, position: 1 },
			]),
		});
		const result = await coursePreviewPage(
			adminPage("/admin/courses/crs_1/preview", { params: { courseId: "crs_1" } }),
		);
		const shown = JSON.stringify(result.data?.outline);
		expect(shown).toContain("Shown lesson");
		expect(shown).not.toContain("Hidden lesson");
		expect(result.data?.startHref).toBe("/admin/courses/crs_1/preview/lsn_1");
	});

	it("says drafts are shown for a lesson in a draft module", async () => {
		monopane({
			"GET /courses/crs_1": course,
			"GET /courses/crs_1/modules": list([
				{ id: "mod_1", title: "Coming soon", status: "draft", position: 0 },
			]),
			"GET /activities": list([]),
			"GET /courses/crs_1/lessons": list([
				{ id: "lsn_1", title: "Lesson", status: "published", moduleId: "mod_1", position: 0 },
			]),
			"GET /courses/crs_1/lessons/lsn_1/activities": list([]),
		});
		const result = await lessonPreviewPage(
			adminPage("/admin/courses/crs_1/preview/lsn_1", {
				params: { courseId: "crs_1", lessonId: "lsn_1" },
			}),
		);
		expect(result.data?.hasDrafts).toBe(true);
	});
});

describe("a CSV Monopane refuses", () => {
	it("sends the admin back to the report with the reason, not to an error page", async () => {
		monopane({
			"GET /completions": refusal(403, "Your role does not let you read this."),
			"GET /compliance": refusal(422, "Something in it is not accepted."),
		});
		const completions = await completionsCsv(adminPage("/admin/reports/completions.csv"));
		expect(completions.status).toBe(303);
		expect(completions.headers.get("Location")).toMatch(/^\/admin\/reports\?error=Your%20role/);
		const training = await reportCsv(adminPage("/admin/training/report.csv?asOf=2026-01-01"));
		expect(training.status).toBe(303);
		expect(training.headers.get("Location")).toMatch(/^\/admin\/training\?error=/);
	});
});

describe("a quiz's attempts on a person's page", () => {
	const enrollment = {
		id: "enr_1",
		courseId: "crs_1",
		status: "active",
		enrolledAt: "2026-12-01T00:00:00Z",
		completedAt: null,
	};
	const submitted = [
		{
			enrollmentId: "enr_1",
			activityId: "act_quiz",
			passed: false,
			createdAt: "2026-12-02T00:00:00Z",
		},
	];
	const quizzes = new Map([
		["act_quiz", { id: "act_quiz", type: "quiz", title: "Check", config: { maxAttempts: 2 } }],
	]);

	it("offers Reset attempts only to someone who may give them back", () => {
		const [viewer] = quizAttempts(enrollment as never, submitted, quizzes, "Course", false);
		expect(viewer?.usedLabel).toBe("1 of 2 used");
		expect(viewer?.canReset).toBe(false);
		const [editor] = quizAttempts(enrollment as never, submitted, quizzes, "Course", true);
		expect(editor?.canReset).toBe(true);
	});
});

describe("an LMS registration form that was refused", () => {
	const registration = {
		issuer: "https://lms.example.com",
		clientId: "abc",
		deploymentIds: [],
		authLoginUrl: "https://lms.example.com/auth",
		authTokenUrl: null,
		jwksUrl: "https://lms.example.com/jwks",
		requireStorage: true,
		method: "manual",
	};

	it("shows a box the admin unticked as unticked", async () => {
		monopane({
			"PATCH /lti/platforms/plt_1": refusal(400, "That keyset address cannot be reached."),
			"GET /lti/platforms/plt_1": {
				id: "plt_1",
				name: "Their LMS",
				registration,
				tool: { loginUrl: "l", launchUrl: "l", jwksUrl: "j", deepLinkingUrl: "d" },
				dispatchCount: 0,
			},
		});
		const result = await platformPage(
			adminPage("/admin/platforms/plt_1", {
				params: { platformId: "plt_1" },
				form: { do: "register-platform", issuer: registration.issuer, jwksUrl: "https://bad" },
			}),
		);
		expect(result.data?.error).toBe("That keyset address cannot be reached.");
		expect(result.data?.values.jwksUrl).toBe("https://bad");
		expect(result.data?.values.requireStorage ?? "").toBe("");
	});

	it("keeps the stored registration in its form when another form on the page was refused", async () => {
		monopane({
			"PATCH /dispatches/dsp_1": refusal(503, "Try again."),
			"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "published" },
			"GET /dispatches/dsp_1": { id: "dsp_1", courseId: "crs_1", name: "Their LMS" },
			"GET /dispatches/dsp_1/lti": {
				registration,
				tool: { loginUrl: "l", launchUrl: "l", jwksUrl: "j", deepLinkingUrl: "d" },
				contexts: [],
				ltiPlatformId: "plt_1",
			},
			"GET /lti/platforms": list([]),
		});
		const result = await dispatchLtiPage(
			adminPage("/admin/courses/crs_1/dispatches/dsp_1/lti", {
				params: { courseId: "crs_1", dispatchId: "dsp_1" },
				form: { do: "take-off-platform" },
			}),
		);
		expect(result.data?.values).toMatchObject({
			issuer: "https://lms.example.com",
			clientId: "abc",
			requireStorage: "on",
		});
	});
});

describe("making a dispatch on a plan without them (#1407)", () => {
	it("shows the API's sentence and keeps what was typed", async () => {
		const sentence =
			"Sending courses to another LMS needs the Pro plan or higher; this organization is on Hobby.";
		const calls = monopane(
			{
				"GET /courses/crs_1": {
					id: "crs_1",
					title: "Course",
					slug: "course",
					status: "published",
				},
				"GET /dispatches": list([]),
				"GET /lti/platforms": list([]),
				"POST /dispatches": refusal(402, sentence, "PLAN_REQUIRED"),
			},
			["project.dispatches.manage"],
		);
		const result = await courseDispatchesPage(
			adminPage("/admin/courses/crs_1/dispatches", {
				params: { courseId: "crs_1" },
				form: { name: "Their LMS" },
			}),
		);
		expect(result.response).toBeUndefined();
		expect(result.data?.error).toBe(sentence);
		expect(result.data?.values).toMatchObject({ name: "Their LMS" });
		expect(result.data?.dispatches).toEqual([]);
		expect(calls.filter((call) => call.method === "POST")).toHaveLength(1);
	});
});

describe("a dispatch's limits", () => {
	const MANAGE = ["project.dispatches.manage"];
	const answers = {
		"GET /courses/crs_1": { id: "crs_1", title: "Course", slug: "course", status: "published" },
		"GET /dispatches/dsp_1": {
			id: "dsp_1",
			courseId: "crs_1",
			name: "Acme",
			maxUsers: 50,
			userCount: 12,
			expiresAt: "2027-06-30T09:15:00.000Z",
			allowedOrigins: [],
		},
	};
	const page = (form?: Record<string, string>) =>
		dispatchLimitsPage(
			adminPage("/admin/courses/crs_1/dispatches/dsp_1/limits", {
				params: { courseId: "crs_1", dispatchId: "dsp_1" },
				form,
			}),
		);

	it("sends only what was changed, and null for a limit that was cleared", async () => {
		const calls = monopane({ ...answers, "PATCH /dispatches/dsp_1": {} }, MANAGE);
		const { values } = (await page()).data ?? {};
		expect(values).toMatchObject({ name: "Acme", maxUsers: "50", endsOn: "2027-06-30" });
		const saved = await page({ ...values, maxUsers: "" });
		expect(location(saved)).toMatch(/^\/admin\/courses\/crs_1\/dispatches\?done=/);
		expect(calls.find((call) => call.method === "PATCH")?.body).toEqual({ maxUsers: null });
	});

	it("keeps what was typed when the save is refused", async () => {
		monopane({ ...answers, "PATCH /dispatches/dsp_1": refusal(503, "Try again.") }, MANAGE);
		const result = await page({ name: "Acme Ltd", nameWas: "Acme" });
		expect(result.data?.error).toBe("Try again.");
		expect(result.data?.values.name).toBe("Acme Ltd");
	});

	it("is not shown to someone who may not manage dispatches", async () => {
		monopane(answers);
		expect(location(await page())).toBe("/admin/courses/crs_1/dispatches");
	});
});

describe("the training rules page", () => {
	it("sends an admin whose sign-in ended to sign in, while naming a rule's manager", async () => {
		monopane({
			"GET /assignment-rules": list([
				{
					id: "rul_1",
					audience: { kind: "hr", field: "managerId", value: "usr_lee" },
					courseId: "crs_1",
					dueDays: 30,
				},
			]),
			"GET /users": refusal(401, "The token has ended."),
		});
		const result = await rulesPage(adminPage("/admin/training/rules"));
		expect(location(result)).toMatch(/^\/admin\/sign-in\?next=/);
	});
});

describe("adding someone who is here already", () => {
	it("does not invite them while their access is ended, as their own page does not", async () => {
		const calls = monopane(
			{
				"POST /users": refusal(409, "That reference is taken."),
				"GET /users": list([
					{
						id: "usr_ann",
						email: "ann@acme.com",
						externalId: "demo:ann@acme.com",
						deactivatedAt: "2026-11-01T00:00:00Z",
					},
				]),
				"GET /courses": list([]),
				"GET /paths": list([]),
			},
			["project.users.write"],
		);
		const result = await newPersonPage(
			adminPage("/admin/users/new", { form: { email: "ann@acme.com", invite: "on" } }),
		);
		expect(result.data?.error).toBe("Make them active again before inviting them.");
		expect(sent(calls, "POST")).toEqual(["/users"]);
	});
});

describe("a file of people whose enrolling was refused", () => {
	it("still says who was added", async () => {
		monopane(
			{
				"POST /users/import": {
					created: [{ id: "usr_ann", externalId: "demo:ann@acme.com" }],
					failed: [],
				},
				"POST /courses/crs_1/enrollments/bulk": refusal(404, "That course is not there any more."),
				"GET /courses": list([{ id: "crs_1", title: "Safety", status: "published" }]),
				"GET /paths": list([]),
			},
			["project.users.write"],
		);
		const file = new File(["email\nann@acme.com\n"], "people.csv", { type: "text/csv" });
		const result = await importPage(
			adminPage("/admin/users/import", { form: { file, target: "course:crs_1" } }),
		);
		expect(result.data?.outcome).toMatchObject({
			added: 1,
			enrolled: 0,
			notEnrolled: [{ line: null, text: "That course is not there any more." }],
		});
	});
});

describe.each([
	["hubspot", "HubSpot"],
	["salesforce", "Salesforce"],
])("the CRM page with %s connected", (provider, name) => {
	const none = { sent: 0, pending: 0, notFound: 0, noEmail: 0, failed: 0, due: 0, several: 0 };
	const RAN = "2026-12-11T17:20:00.000Z";
	async function shown(changes: Record<string, unknown>, counts = {}) {
		monopane(
			{
				"GET /crm-connection": {
					provider,
					state: "active",
					stoppedReason: null,
					account: { id: "1", name: "Acme" },
					connectedBy: null,
					sandbox: false,
					createdAt: "2026-12-11T16:00:00.000Z",
					lastRunAt: RAN,
					lastSentAt: null,
					settings: { createContacts: false, linkCompaniesByDomain: true },
					counts: { ...none, ...counts },
					properties: { contact: [], company: [] },
					...changes,
				},
			},
			["project.crm.read"],
		);
		return (await crmPage(adminPage("/admin/crm"))).data?.connection;
	}

	it("says the first send is to come before the first run", async () => {
		const page = await shown({ lastRunAt: null });
		expect(page).toMatchObject({ stateLabel: "Starting", lastSent: "Not yet" });
		expect(page?.note).toContain("within a few minutes");
	});

	it("says there is nobody to send, and what happens next, after a run with no people", async () => {
		const page = await shown({});
		expect(page).toMatchObject({ stateLabel: "Nobody to send", lastSent: "Nobody so far" });
		expect(page?.note).toContain(`The connection to ${name} works`);
		expect(page?.note).toContain("sent by themselves");
	});

	it("says Sending while people wait, also those sent before, and from a Monopane without `due`", async () => {
		expect(await shown({}, { pending: 2, due: 2 })).toMatchObject({ stateLabel: "Sending" });
		expect(await shown({ lastSentAt: RAN }, { sent: 2, due: 2 })).toMatchObject({
			stateLabel: "Sending",
		});
		expect(await shown({}, { pending: 2, due: undefined })).toMatchObject({
			stateLabel: "Sending",
		});
	});

	it("says Up to date when everyone was dealt with", async () => {
		expect(await shown({ lastSentAt: RAN }, { sent: 2, notFound: 1 })).toMatchObject({
			stateLabel: "Up to date",
			note: null,
		});
	});

	it("says nobody was matched, and points at the setting only when it would help", async () => {
		const page = await shown({}, { notFound: 2, noEmail: 1 });
		expect(page).toMatchObject({ stateLabel: "Nobody matched", lastSent: "Nobody so far" });
		expect(page?.note).toContain("The counts below say why");
		expect(page?.note).toContain('Turn on "Add people who are not in your CRM"');
		expect((await shown({}, { noEmail: 1 }))?.note).not.toContain("Add people");
	});

	it("says some were not updated when the CRM refused them", async () => {
		expect(await shown({ lastSentAt: RAN }, { sent: 2, failed: 1 })).toMatchObject({
			stateLabel: "Some not updated",
		});
	});

	it("says Waiting while the CRM's daily allowance holds the sync", async () => {
		expect(await shown({ stoppedReason: "Until tomorrow" }, { due: 2 })).toMatchObject({
			stateLabel: "Waiting",
			problem: "Until tomorrow",
		});
	});

	it("keeps a connection that is not sending as it was", async () => {
		expect(await shown({ state: "needs_reconnect" })).toMatchObject({
			stateLabel: "Needs reconnecting",
			note: null,
		});
		expect(await shown({ state: "stopped" })).toMatchObject({ stateLabel: "Stopped", note: null });
	});
});

describe("the CRM people page", () => {
	it("goes back to the CRM page when HubSpot was disconnected after the link was made", async () => {
		monopane({ "GET /crm-connection/people": refusal(404, "CRM connection not found") }, [
			"project.crm.read",
		]);
		const result = await crmPeoplePage(adminPage("/admin/crm/people?state=failed"));
		expect(location(result)).toBe("/admin/crm");
	});
});

describe("an admin's role, from the form", () => {
	it("is one of the roles, never a name every object has", () => {
		expect(isRole("viewer")).toBe(true);
		expect(isRole("toString")).toBe(false);
		expect(isRole("constructor")).toBe(false);
	});
});

describe("a file sent back for its changes to be made", () => {
	it("counts its people, not the line break at its end", () => {
		// A browser sends a form's line breaks as CRLF.
		expect(linesIn("email,title\r\nann@acme.com,Lead\r\n")).toBe(1);
		expect(linesIn("email,title\nann@acme.com,Lead")).toBe(1);
	});
});

describe("Use a module from another course (#993)", () => {
	it("offers the other courses' modules from one list of the academy's modules (#1130)", async () => {
		const course = (id: string, more = {}) => ({ id, title: id, status: "published", ...more });
		const module = (id: string, homeCourseId: string) => ({ id, title: id, homeCourseId });
		const calls = monopane({
			"GET /courses/crs_1": course("crs_1"),
			"GET /courses": list([
				course("crs_1"),
				course("crs_2"),
				course("crs_3", { sharedFrom: "x" }),
			]),
			"GET /courses/crs_1/modules": list([module("mod_used", "crs_2")]),
			"GET /courses/crs_1/lessons": list([]),
			"GET /modules": list([
				module("mod_1", "crs_2"),
				module("mod_used", "crs_2"),
				module("mod_own", "crs_1"),
				module("mod_copy", "crs_3"),
			]),
		});
		const result = await useModulePage(
			adminPage("/admin/courses/crs_1/modules/use", { params: { courseId: "crs_1" } }),
		);
		expect(result.data?.choices).toEqual([{ id: "mod_1", title: "mod_1 (crs_2)" }]);
		expect(calls.some((call) => call.path.startsWith("/courses/crs_2"))).toBe(false);
	});
});

describe("a Recipient, who sees only Dispatches (#1206)", () => {
	const RECIPIENT = ["project.read", "project.dispatches.read", "project.dispatches.download"];
	const refused = refusal(403, "A recipient sees only the courses sent to their learning system");

	it("is sent to Dispatches from any other page, whether Monopane refuses its reads or it has none", async () => {
		monopane({ "GET /users": () => refused.clone() }, RECIPIENT);
		expect(location(await usersPage(adminPage("/admin/users")))).toBe("/admin/dispatches");
		expect(location(await newCoursePage(adminPage("/admin/courses/new")))).toBe(
			"/admin/dispatches",
		);
	});

	it("sees each dispatch with its course, though not the LMS platforms", async () => {
		const dispatch = {
			id: "dsp_1",
			courseId: "crs_1",
			courseTitle: "Safety",
			name: "Acme",
			state: "active",
			maxUsers: null,
			expiresAt: null,
			userCount: 0,
			launchCount: 0,
			lastLaunchAt: null,
			lti: null,
			ltiPlatformId: null,
		};
		monopane(
			{ "GET /dispatches": list([dispatch]), "GET /lti/platforms": () => refused.clone() },
			RECIPIENT,
		);
		const result = await projectDispatchesPage(adminPage("/admin/dispatches"));
		expect(result.data?.dispatches).toMatchObject([{ name: "Acme", course: "Safety" }]);
		expect(result.data?.dispatches[0]?.packages).toHaveLength(2);

		// With the academy's Dispatches turned off too, though it is gone for anyone else.
		const off = adminPage("/admin/dispatches");
		off.locals.settings.features.dispatches = false;
		expect((await projectDispatchesPage(off)).data?.dispatches).toHaveLength(1);
		monopane({ "GET /dispatches": list([dispatch]) }, ["project.content.read"]);
		expect((await projectDispatchesPage(off)).response?.status).toBe(404);
	});

	it("leaves a company's training lead, and a viewer, where they are", async () => {
		for (const may of [[...RECIPIENT, "project.users.read"], ["project.content.read"]]) {
			monopane({}, may);
			expect((await newCoursePage(adminPage("/admin/courses/new"))).data).toBeDefined();
		}
	});
});
