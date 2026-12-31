import { expect, test } from "@playwright/test";

/**
 * The academy run by Monopane from a template (src/lib/settings.ts): its
 * settings, changed through Monopane's API, show on the next pages with no
 * build; a draft shows only on the preview copy; and what is turned off is
 * gone.
 *
 * It needs, or it is skipped (TEMPLATE_TEST=required fails instead):
 *
 * - TEMPLATE_SITE_URL: this build run with MONOPANE_TEMPLATE=academy;
 * - TEMPLATE_PREVIEW_URL: the same with MONOPANE_DEPLOYMENT_TARGET=preview too;
 * - MONOPANE_API_URL, MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY: a
 *   project made from the template, and a key that may change its settings.
 *
 * It puts the project's settings back as it found them.
 */

const SITE = process.env.TEMPLATE_SITE_URL ?? "";
const PREVIEW = process.env.TEMPLATE_PREVIEW_URL ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/+$/, "");
const API_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT_ID = process.env.MONOPANE_PROJECT_ID ?? "";
const REQUIRED = process.env.TEMPLATE_TEST === "required";

const missing = [
	["TEMPLATE_SITE_URL", SITE],
	["TEMPLATE_PREVIEW_URL", PREVIEW],
	["MONOPANE_PROJECT_ID", PROJECT_ID],
	["MONOPANE_SETUP_API_KEY", API_KEY],
]
	.filter(([, value]) => !value)
	.map(([name]) => name);

type Settings = Record<string, Record<string, unknown>>;

async function settings(method = "GET", body?: unknown, query = ""): Promise<Response> {
	return fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings${query}`, {
		method,
		headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
}

/** The parts of an answer that PUT takes back. */
function document(answer: Settings): Settings {
	return {
		look: answer.look,
		words: answer.words,
		header: answer.header,
		navigation: answer.navigation,
		features: answer.features,
		signIn: answer.signIn,
	};
}

let original: Settings;

test.describe("an academy run from a template", () => {
	test.skip(!REQUIRED && missing.length > 0, `${missing.join(", ")} not set`);

	test.beforeAll(async () => {
		if (missing.length > 0)
			throw new Error(`TEMPLATE_TEST=required, but ${missing.join(", ")} not set`);
		const answer = await settings();
		expect(answer.status, await answer.clone().text()).toBe(200);
		original = document((await answer.json()) as Settings);
	});

	test.afterAll(async () => {
		if (!original) return;
		await fetch(`${API_URL}/projects/${PROJECT_ID}/template-settings/draft`, {
			method: "DELETE",
			headers: { Authorization: `Bearer ${API_KEY}` },
		});
		await settings("PUT", original);
	});

	test("shows its settings at once, and a draft only on its preview address", async ({
		browser,
	}) => {
		const saved = await settings("PUT", {
			...original,
			words: {
				...original.words,
				name: "Template Training",
				heading: "Learn with the template",
				text: "Courses for our customers.",
				termsUrl: "https://example.com/terms",
			},
			features: { ...original.features, catalog: true, paths: false },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);

		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		// Kept a few seconds by the academy: the next pages show it.
		await expect(async () => {
			await page.goto("/");
			await expect(page.getByRole("heading", { level: 1 })).toHaveText("Learn with the template");
		}).toPass({ timeout: 30_000 });
		// The name is in the header twice: beside the logo, and in the phone's menu.
		await expect(page.getByRole("banner").getByText("Template Training").first()).toBeVisible();
		// Under the heading, and again in the footer.
		await expect(page.getByText("Courses for our customers.").first()).toBeVisible();
		await expect(page.getByRole("contentinfo").locator("[data-terms-link]")).toHaveAttribute(
			"href",
			"https://example.com/terms",
		);
		await expect(page.locator("[data-paths-list]")).toHaveCount(0);

		// A draft: the preview copy shows it, the academy's own address does not.
		const draft = await settings(
			"PUT",
			{ ...document((await saved.json()) as Settings), words: { heading: "A draft heading" } },
			"?preview=true",
		);
		expect(draft.status, await draft.clone().text()).toBe(200);
		const preview = await (await browser.newContext({ baseURL: PREVIEW })).newPage();
		await expect(async () => {
			await preview.goto("/");
			await expect(preview.getByRole("heading", { level: 1 })).toHaveText("A draft heading");
		}).toPass({ timeout: 30_000 });
		await page.goto("/");
		await expect(page.getByRole("heading", { level: 1 })).toHaveText("Learn with the template");
	});

	test("turns the catalogue off, for people and for agents", async ({ browser }) => {
		const saved = await settings("PUT", {
			...original,
			features: { ...original.features, catalog: false },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		await expect(async () => {
			await page.goto("/");
			await expect(page.locator("[data-no-catalog]")).toBeVisible();
		}).toPass({ timeout: 30_000 });
		await expect(page.getByRole("heading", { name: "Courses", exact: true })).toHaveCount(0);
		// No search either (#604), for people or for agents.
		await expect(page.getByRole("search")).toHaveCount(0);
		expect((await page.request.get("/catalog.json")).status()).toBe(404);
		expect((await page.request.get("/search.json?q=tour")).status()).toBe(404);
	});

	test("keeps the academy dark or light for everyone, or follows each reader (#637)", async ({
		browser,
	}) => {
		/** The page's ground as sRGB, and the scheme <html> carries. */
		const ground = async (scheme: "light" | "dark") => {
			const context = await browser.newContext({ baseURL: SITE, colorScheme: scheme });
			const page = await context.newPage();
			await page.goto("/");
			const read = await page.evaluate(() => {
				// `window.document`: this file names a function `document`.
				const canvas = window.document.createElement("canvas");
				canvas.width = canvas.height = 1;
				const c = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
				c.fillStyle = getComputedStyle(window.document.body).backgroundColor;
				c.fillRect(0, 0, 1, 1);
				const [r = 0, g = 0, b = 0] = c.getImageData(0, 0, 1, 1).data;
				return {
					light: (r + g + b) / 3 > 128,
					attribute: window.document.documentElement.dataset.scheme ?? null,
				};
			});
			await context.close();
			return read;
		};
		const set = async (colorScheme: string) => {
			const saved = await settings("PUT", { ...original, look: { ...original.look, colorScheme } });
			expect(saved.status, await saved.clone().text()).toBe(200);
		};

		await set("dark");
		await expect(async () => {
			// A reader whose own setting is light still gets the dark academy.
			expect(await ground("light")).toEqual({ light: false, attribute: "dark" });
		}).toPass({ timeout: 30_000 });
		expect(await ground("dark")).toEqual({ light: false, attribute: "dark" });

		await set("light");
		await expect(async () => {
			expect(await ground("dark")).toEqual({ light: true, attribute: "light" });
		}).toPass({ timeout: 30_000 });

		await set("auto");
		await expect(async () => {
			expect(await ground("dark")).toEqual({ light: false, attribute: null });
		}).toPass({ timeout: 30_000 });
		expect(await ground("light")).toEqual({ light: true, attribute: null });
	});

	test("shows the company's links in the header, and in the phone's menu (#637)", async ({
		browser,
	}) => {
		const saved = await settings("PUT", {
			...original,
			navigation: {
				links: [
					{ label: "Platform", url: "https://example.com/platform/" },
					{ label: "Pricing", url: "https://example.com/pricing/" },
				],
				action: { label: "Get a demo", url: "https://example.com/demo" },
			},
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		const refused = await settings("PUT", {
			...original,
			navigation: { links: [{ label: "Plain", url: "http://example.com/" }], action: null },
		});
		expect(refused.status).toBe(422);

		const desktop = await (
			await browser.newContext({ baseURL: SITE, viewport: { width: 1280, height: 800 } })
		).newPage();
		await expect(async () => {
			await desktop.goto("/");
			await expect(
				desktop.getByRole("navigation", { name: "Company" }).getByRole("link", { name: "Pricing" }),
			).toHaveAttribute("href", "https://example.com/pricing/");
		}).toPass({ timeout: 30_000 });
		await expect(
			desktop.getByRole("banner").getByRole("link", { name: "Platform" }).first(),
		).toBeVisible();
		await expect(desktop.locator("[data-company-action]").first()).toHaveAttribute(
			"href",
			"https://example.com/demo",
		);

		const phone = await (
			await browser.newContext({ baseURL: SITE, viewport: { width: 390, height: 844 } })
		).newPage();
		await phone.goto("/");
		await phone.getByRole("button", { name: "Menu", exact: true }).click();
		const menu = phone.locator("[data-drawer]:popover-open");
		await expect(menu.getByRole("link", { name: "Pricing" })).toBeVisible();
		await expect(menu.getByRole("link", { name: "Get a demo" })).toBeVisible();

		// None set: nothing shows.
		const cleared = await settings("PUT", { ...original, navigation: { links: [], action: null } });
		expect(cleared.status).toBe(200);
		await expect(async () => {
			await desktop.goto("/");
			await expect(desktop.locator("[data-company-links]")).toHaveCount(0);
		}).toPass({ timeout: 30_000 });
		await expect(desktop.locator("[data-company-action]")).toHaveCount(0);
	});

	test("floats its header over the page, on a wide window and a phone, light and dark (#640)", async ({
		browser,
	}) => {
		const saved = await settings("PUT", {
			...original,
			header: { style: "floating" },
			navigation: {
				links: [{ label: "Pricing", url: "https://example.com/pricing/" }],
				action: { label: "Get a demo", url: "https://example.com/demo" },
			},
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		expect(((await saved.json()) as Settings).header).toEqual({ style: "floating" });

		for (const colorScheme of ["light", "dark"] as const) {
			const desktop = await (
				await browser.newContext({
					baseURL: SITE,
					colorScheme,
					viewport: { width: 1280, height: 800 },
				})
			).newPage();
			const header = desktop.getByRole("banner");
			await expect(async () => {
				await desktop.goto("/");
				await expect(header).toHaveAttribute("data-header-style", "floating", { timeout: 1000 });
			}).toPass({ timeout: 30_000 });
			// The bar is inset from the page's edges, rounded, and drawn on the
			// page's own ground, see-through: light on light, dark on dark.
			const bar = header.locator(":scope > div");
			const box = await bar.boundingBox();
			expect(box?.x ?? 0).toBeGreaterThan(0);
			const look = await bar.evaluate((el) => {
				const style = getComputedStyle(el);
				const canvas = window.document.createElement("canvas");
				canvas.width = canvas.height = 1;
				const c = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
				c.fillStyle = style.backgroundColor;
				c.fillRect(0, 0, 1, 1);
				const [r = 0, g = 0, b = 0, a = 0] = c.getImageData(0, 0, 1, 1).data;
				return {
					radius: Number.parseFloat(style.borderTopLeftRadius),
					light: (r + g + b) / 3 > 128,
					seeThrough: a < 255,
				};
			});
			expect(look).toEqual({
				radius: expect.any(Number),
				light: colorScheme === "light",
				seeThrough: true,
			});
			expect(look.radius).toBeGreaterThan(0);
			await expect(header.getByRole("link", { name: "Courses" })).toBeVisible();
			await expect(
				header.getByRole("navigation", { name: "Company" }).getByRole("link", { name: "Pricing" }),
			).toBeVisible();
			await expect(header.locator("[data-company-action]").first()).toBeVisible();

			// On a phone, the menu button is reached and opened with the keyboard.
			const phone = await (
				await browser.newContext({
					baseURL: SITE,
					colorScheme,
					viewport: { width: 390, height: 844 },
				})
			).newPage();
			await phone.goto("/");
			await expect(phone.getByRole("banner")).toHaveAttribute("data-header-style", "floating");
			const menuButton = phone.getByRole("button", { name: "Menu", exact: true });
			for (let i = 0; i < 20; i++) {
				if (await menuButton.evaluate((el) => el === window.document.activeElement)) break;
				await phone.keyboard.press("Tab");
			}
			await expect(menuButton).toBeFocused();
			await phone.keyboard.press("Enter");
			const menu = phone.locator("[data-drawer]:popover-open");
			await expect(menu.getByRole("link", { name: "Pricing" })).toBeVisible();
			await expect(menu.getByRole("link", { name: "Get a demo" })).toBeVisible();
			await phone.keyboard.press("Tab");
			expect(await menu.evaluate((el) => el.contains(window.document.activeElement))).toBe(true);
			await desktop.context().close();
			await phone.context().close();
		}

		// Back to the bar: the full width of the page.
		const bar = await settings("PUT", { ...original, header: { style: "bar" } });
		expect(bar.status).toBe(200);
		const page = await (
			await browser.newContext({ baseURL: SITE, viewport: { width: 1280, height: 800 } })
		).newPage();
		await expect(async () => {
			await page.goto("/");
			await expect(page.getByRole("banner")).toHaveAttribute("data-header-style", "bar", {
				timeout: 1000,
			});
		}).toPass({ timeout: 30_000 });
		expect((await page.getByRole("banner").boundingBox())?.x).toBe(0);
	});

	test("asks everyone to sign in once closed, and takes them where they were going (#1025)", async ({
		browser,
	}) => {
		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		const user = await fetch(`${API_URL}/projects/${PROJECT_ID}/users`, {
			method: "POST",
			headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
			body: JSON.stringify({
				externalId: `e2e-closed-${Date.now()}`,
				email: `e2e-closed-${Date.now()}@example.dev`,
				displayName: "Closed Tester",
			}),
		});
		expect(user.status, await user.clone().text()).toBe(201);
		const { id } = (await user.json()) as { id: string };
		const saved = await settings("PUT", {
			...original,
			signIn: { ...original.signIn, access: "signed_in" },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		try {
			await expect(async () => {
				const home = await page.request.get("/", { maxRedirects: 0 });
				expect(home.status()).toBe(303);
			}).toPass({ timeout: 30_000 });
			// Every address the academy's code answers, files for agents and an unknown one included.
			for (const path of [
				"/",
				"/my-learning",
				"/llms.txt",
				"/catalog.json",
				"/search.json?q=tour",
				"/no-such-page",
			]) {
				const answer = await page.request.get(path, { maxRedirects: 0 });
				expect(answer.status(), path).toBe(303);
				expect(answer.headers().location, path).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
				expect(answer.headers()["cache-control"], path).toBe("private, no-store");
				expect(answer.headers()["x-robots-tag"], path).toBe("noindex");
				expect(await answer.text(), path).toBe("");
			}
			// The sign-in stays open, unlisted; so does a certificate's check page.
			const signIn = await page.request.get("/sign-in");
			expect(signIn.status()).toBe(200);
			expect(signIn.headers()["x-robots-tag"]).toBe("noindex");
			expect(
				(await page.request.get("/credentials/no-such-code", { maxRedirects: 0 })).status(),
			).toBe(404);

			// A known person signs in and lands on the page they first asked for.
			await page.goto("/my-learning");
			await expect(page).toHaveURL(/\/sign-in\?next=%2Fmy-learning$/);
			const tokens = await fetch(`${API_URL}/projects/${PROJECT_ID}/users/${id}/token`, {
				method: "POST",
				headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
				body: JSON.stringify({ expiresIn: 300 }),
			});
			expect(tokens.status, await tokens.clone().text()).toBe(200);
			const { token } = (await tokens.json()) as { token: string };
			const signed = await page.request.post("/auth/token", {
				form: { token, next: new URL(page.url()).searchParams.get("next") ?? "" },
				maxRedirects: 0,
			});
			expect(signed.status()).toBe(303);
			expect(signed.headers().location).toMatch(/\/my-learning$/);
			await page.goto("/my-learning");
			await expect(page).toHaveURL(/\/my-learning$/);
			await expect(page.locator("[data-signed-in-as]").first()).toContainText("Closed Tester");
		} finally {
			await settings("PUT", original);
			await fetch(`${API_URL}/projects/${PROJECT_ID}/users/${id}`, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${API_KEY}` },
			});
		}
	});

	test("lets in only people invited: a known person signs in, anyone else does not (#1025)", async ({
		browser,
	}) => {
		const page = await (await browser.newContext({ baseURL: SITE })).newPage();
		const stamp = Date.now();
		const user = await fetch(`${API_URL}/projects/${PROJECT_ID}/users`, {
			method: "POST",
			headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
			body: JSON.stringify({
				externalId: `e2e-invited-${stamp}`,
				email: `e2e-invited-${stamp}@example.dev`,
				displayName: "Invited Tester",
			}),
		});
		expect(user.status, await user.clone().text()).toBe(201);
		const { id } = (await user.json()) as { id: string };
		const saved = await settings("PUT", {
			...original,
			signIn: { ...original.signIn, access: "invited" },
		});
		expect(saved.status, await saved.clone().text()).toBe(200);
		try {
			// The academy keeps its settings five seconds, and the test before this
			// one closed it as signed_in, which redirects alike: wait them out.
			await page.waitForTimeout(6_000);
			// A signed-out visitor is sent to sign in.
			await expect(async () => {
				const home = await page.request.get("/", { maxRedirects: 0 });
				expect(home.status()).toBe(303);
				expect(home.headers().location).toBe("/sign-in?next=%2F");
			}).toPass({ timeout: 30_000 });

			// Someone it does not know is not let in, and no user is made.
			const stranger = `e2e-stranger-${stamp}@example.dev`;
			await page.goto("/sign-in?next=%2Fmy-learning");
			const strangerName = `Stranger ${stamp}`;
			await page.getByLabel("Your name").fill(strangerName);
			await page.getByLabel("Email address").fill(stranger);
			await page.getByRole("button", { name: "Sign in", exact: true }).click();
			// This copy signs in by the demo form, which signs in at once: an unknown
			// person is told the academy is by invitation. (By email, the form says
			// "check your email" and sends nothing: docs/decisions.md.)
			await expect(page.locator('[data-signed-out="not-invited"]')).toBeVisible();
			expect(
				(await page.request.get("/my-learning", { maxRedirects: 0 })).headers().location,
			).toMatch(/^\/sign-in/);
			const made = await fetch(
				`${API_URL}/projects/${PROJECT_ID}/users?q=${encodeURIComponent(strangerName)}`,
				{ headers: { Authorization: `Bearer ${API_KEY}` } },
			);
			expect(((await made.json()) as { data: unknown[] }).data).toEqual([]);

			// A person it knows signs in and lands where they were going.
			const tokens = await fetch(`${API_URL}/projects/${PROJECT_ID}/users/${id}/token`, {
				method: "POST",
				headers: { Authorization: `Bearer ${API_KEY}`, "Content-Type": "application/json" },
				body: JSON.stringify({ expiresIn: 300 }),
			});
			expect(tokens.status, await tokens.clone().text()).toBe(200);
			const { token } = (await tokens.json()) as { token: string };
			const signed = await page.request.post("/auth/token", {
				form: { token, next: "/my-learning" },
				maxRedirects: 0,
			});
			expect(signed.status()).toBe(303);
			expect(signed.headers().location).toMatch(/\/my-learning$/);
			await page.goto("/my-learning");
			await expect(page.locator("[data-signed-in-as]").first()).toContainText("Invited Tester");
		} finally {
			await settings("PUT", original);
			await fetch(`${API_URL}/projects/${PROJECT_ID}/users/${id}`, {
				method: "DELETE",
				headers: { Authorization: `Bearer ${API_KEY}` },
			});
		}
	});

	test("refuses a bad setting, naming the field", async () => {
		const refused = await settings("PUT", { look: { color: "blue" } });
		expect(refused.status).toBe(422);
		const body = (await refused.json()) as { error: { details: { fields: { field: string }[] } } };
		expect(body.error.details.fields.map((f) => f.field)).toEqual(["look.color"]);
	});
});
