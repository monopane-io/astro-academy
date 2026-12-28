import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";

/**
 * The brand (src/lib/brand.ts, the top of src/styles/global.css).
 *
 * First, the colours worked out from it: for a very light, a very dark and a
 * few ordinary brand colours, in light and dark, the text on a filled button,
 * a link and the progress bar must stay readable (WCAG: 4.5:1 for text, 3:1
 * for the bar), and a grey brand's button must stand out from the page; the
 * same for a colour of its own in dark mode (--brand-dark, #636), and for
 * everything in a header filled with a colour of its own (--brand-header,
 * #672). These run against the built stylesheet (`npm run build` first), in a real browser,
 * since only a browser works the colours out.
 *
 * Then, with Monopane's API at hand (MONOPANE_API_URL, MONOPANE_PROJECT_ID and
 * a key that may change the branding, MONOPANE_SETUP_API_KEY), that branding
 * set in Monopane restyles the running site on the next page, with no
 * redeploy, and that unsetting it brings the default look back.
 */

const BRANDS = {
	"very light": "#fafafa",
	"very dark": "#0a0a0a",
	yellow: "#ffe600",
	"light blue": "#00a3ff",
	red: "#e4002b",
	"mid grey": "#7a7a7a",
	default: "#0e6b5c",
	"dark navy": "#0b1f4d",
};

function builtStylesheet(): string {
	const dir = join(process.cwd(), "dist", "client", "_astro");
	let files: string[];
	try {
		files = readdirSync(dir).filter((file) => file.endsWith(".css"));
	} catch {
		throw new Error("No built stylesheet in dist/client/_astro: run `npm run build` first.");
	}
	return files.map((file) => readFileSync(join(dir, file), "utf8")).join("\n");
}

type Rgb = [number, number, number];

/** Luminance as WCAG defines it, of an sRGB colour (0 to 255 per channel). */
function luminance([r, g, b]: Rgb): number {
	const linear = (v: number) => {
		const c = v / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	};
	return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function contrast(a: Rgb, b: Rgb): number {
	const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
	return (hi + 0.05) / (lo + 0.05);
}

/**
 * The colours the page shows for the brand's button, its text, a link, the
 * progress bar and the page itself, as sRGB: each is drawn on a canvas and
 * read back, so whatever form the browser computed it in is what is measured.
 * The bar is filled with --color-primary (`.meter` in global.css); a browser
 * does not report the colour of the bar inside a <progress>, so a box filled
 * the same way stands in for it.
 */
async function colours(page: Page) {
	return page.evaluate(() => {
		const canvas = document.createElement("canvas");
		canvas.width = canvas.height = 1;
		const context = canvas.getContext("2d", { willReadFrequently: true });
		if (!context) throw new Error("No canvas");
		const rgb = (css: string): [number, number, number] => {
			context.clearRect(0, 0, 1, 1);
			context.fillStyle = "#010203";
			context.fillStyle = css;
			context.fillRect(0, 0, 1, 1);
			const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
			return [r, g, b];
		};
		const style = (selector: string) => {
			const element = document.querySelector(selector);
			if (!element) throw new Error(`No ${selector}`);
			return getComputedStyle(element);
		};
		return {
			page: rgb(style("body").backgroundColor),
			ground: rgb(style("[data-ground]").backgroundColor),
			button: rgb(style("[data-button]").backgroundColor),
			buttonText: rgb(style("[data-button]").color),
			link: rgb(style("[data-link]").color),
			bar: rgb(style("[data-bar]").backgroundColor),
			mark: rgb(style("[data-mark]").backgroundColor),
			markText: rgb(style("[data-mark]").color),
			text: rgb(style("[data-ground]").color),
		};
	});
}

/** The pieces `colours` measures, on a page with the built stylesheet and `style` on <html>. */
function sample(css: string, style: string, inside = (body: string) => body): string {
	return `<!doctype html><html style="${style}"><head><style>${css}</style></head>
		<body class="bg-background text-foreground">${inside(`
			<div class="bg-background text-foreground" data-ground>
				<button data-button class="bg-brand text-brand-foreground">Enrol</button>
				<a data-link class="text-primary" href="#">A link</a>
				<div data-bar style="background-color: var(--color-primary); height: 8px"></div>
				<span data-mark class="bg-mark text-mark-foreground">AB12-CD34</span>
			</div>`)}
		</body></html>`;
}

/** Light and dark mode's main colours that are hard to put text on. */
const DARK_PAIRS = {
	"blue, then yellow": ["#058df5", "#ffe600"],
	"near-black, then near-white": ["#0a0a0a", "#fafafa"],
	"near-white, then near-black": ["#fafafa", "#0a0a0a"],
	"yellow, then dark navy": ["#ffe600", "#0b1f4d"],
};

test.describe("the colours worked out from the brand", () => {
	let css = "";
	test.beforeAll(() => {
		css = builtStylesheet();
	});

	for (const scheme of ["light", "dark"] as const) {
		for (const [name, [brand, dark]] of Object.entries(DARK_PAIRS)) {
			test(`stay readable with dark mode's own colour (${name}) in ${scheme}`, async ({ page }) => {
				await page.emulateMedia({ colorScheme: scheme });
				await page.setContent(sample(css, `--brand: ${brand}; --brand-dark: ${dark}`));
				const shown = await colours(page);
				expect(contrast(shown.button, shown.buttonText), "button text").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.link, shown.page), "link").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.bar, shown.page), "progress bar").toBeGreaterThanOrEqual(3);
			});
		}

		test(`are the same in ${scheme} without dark mode's own colour as with it set to the main one`, async ({
			page,
		}) => {
			await page.emulateMedia({ colorScheme: scheme });
			for (const brand of Object.values(BRANDS)) {
				await page.setContent(sample(css, `--brand: ${brand}`));
				const without = await colours(page);
				await page.setContent(sample(css, `--brand: ${brand}; --brand-dark: ${brand}`));
				expect(await colours(page), brand).toEqual(without);
			}
		});
	}

	test("fill buttons blue in light and lime in dark, on a near-neutral black page (#636)", async ({
		page,
	}) => {
		const style = "--brand: #058df5; --brand-dark: #abd000; --brand-tint: 0";
		await page.emulateMedia({ colorScheme: "light" });
		await page.setContent(sample(css, style));
		const light = await colours(page);
		near(light.button, [5, 141, 245]);
		// White on this blue is 3.4:1, under the 4.5:1 text needs: so the text is black.
		expect(light.buttonText).toEqual([0, 0, 0]);

		await page.emulateMedia({ colorScheme: "dark" });
		await page.setContent(sample(css, style));
		const dark = await colours(page);
		near(dark.button, [171, 208, 0]);
		expect(dark.buttonText).toEqual([0, 0, 0]);
		const [r, g, b] = dark.page;
		expect(Math.max(r, g, b) - Math.min(r, g, b), "a neutral page").toBeLessThanOrEqual(2);
		expect(Math.max(r, g, b), "a dark page").toBeLessThan(40);

		// The light mode's colour alone keeps dark mode blue.
		await page.setContent(sample(css, "--brand: #058df5"));
		near((await colours(page)).button, [5, 141, 245]);
	});

	test("draw a sample in its own scheme inside a page of the other (the admin preview)", async ({
		page,
	}) => {
		const style = "--brand: #058df5; --brand-dark: #abd000";
		for (const [reader, scheme] of [
			["light", "dark"],
			["dark", "light"],
		] as const) {
			await page.emulateMedia({ colorScheme: scheme });
			await page.setContent(sample(css, style));
			const whole = await colours(page);
			await page.emulateMedia({ colorScheme: reader });
			await page.setContent(
				sample(css, "", (body) => `<div data-scheme="${scheme}" style="${style}">${body}</div>`),
			);
			// All but the page around the sample, which is the reader's.
			const { page: _around, ...inside } = await colours(page);
			const { page: _page, ...alone } = whole;
			expect(inside, `${scheme} inside ${reader}`).toEqual(alone);
		}
	});

	for (const scheme of ["light", "dark"] as const) {
		for (const [name, brand] of Object.entries(BRANDS)) {
			test(`stay readable for a ${name} brand (${brand}) in ${scheme}`, async ({ page }) => {
				await page.emulateMedia({ colorScheme: scheme });
				await page.setContent(sample(css, `--brand: ${brand}`));
				const shown = await colours(page);
				expect(contrast(shown.button, shown.buttonText), "button text").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.link, shown.page), "link").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.bar, shown.page), "progress bar").toBeGreaterThanOrEqual(3);
				// The demo notice and a certificate's code are the brand's, never a fixed yellow (#1158).
				expect(contrast(shown.mark, shown.markText), "certificate code").toBeGreaterThanOrEqual(
					4.5,
				);
				expect(shown.mark, "certificate code").not.toEqual([255, 204, 51]);
				// A page ground Import brand wrote, however dark, stays light enough for text.
				await page.setContent(sample(css, `--brand: ${brand}; --brand-ground: #e8e0d0`));
				const grounded = await colours(page);
				expect(contrast(grounded.text, grounded.page), "text on the ground").toBeGreaterThanOrEqual(
					4.5,
				);
				// A grey brand fills its button so it stands out (in dark, a near-black
				// brand used to come out a dull mid-grey).
				if (name === "very dark" || name === "very light" || name === "mid grey") {
					expect(contrast(shown.button, shown.page), "button on the page").toBeGreaterThanOrEqual(
						3,
					);
				}
			});
		}
	}

	// A header filled with a colour of its own (#672): its text, the menu's (a
	// card inside it), the current page's on its shade and an avatar's.
	for (const scheme of ["light", "dark"] as const) {
		for (const [name, fill] of Object.entries({
			...BRANDS,
			purple: "#4d148c",
			orange: "#ff6200",
		})) {
			test(`keep a ${name} header (${fill}) readable in ${scheme}`, async ({ page }) => {
				await page.emulateMedia({ colorScheme: scheme });
				await page.setContent(`<!doctype html><html style="--brand-header: ${fill}"><head><style>${css}</style></head>
					<body class="bg-background text-foreground">
						<header data-header-fill class="bg-background" data-h>
							<span class="text-foreground" data-h-text>Courses</span>
							<span class="text-muted-foreground" data-h-muted>Pricing</span>
							<span style="background-color: var(--color-muted); color: var(--color-foreground)" data-h-current>Paths</span>
							<span class="bg-card text-foreground" data-h-card>Sign out</span>
							<span style="background-color: var(--color-primary-soft); color: var(--color-primary)" data-h-avatar>AB</span>
						</header>
					</body></html>`);
				const shown = await page.evaluate(() => {
					const canvas = document.createElement("canvas");
					canvas.width = canvas.height = 1;
					const context = canvas.getContext("2d", { willReadFrequently: true });
					if (!context) throw new Error("No canvas");
					const rgb = (css: string): [number, number, number] => {
						context.clearRect(0, 0, 1, 1);
						context.fillStyle = "#010203";
						context.fillStyle = css;
						context.fillRect(0, 0, 1, 1);
						const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data;
						return [r, g, b];
					};
					const of = (name: string) => {
						const element = document.querySelector(`[data-${name}]`);
						if (!element) throw new Error(`No ${name}`);
						const style = getComputedStyle(element);
						return { ground: rgb(style.backgroundColor), text: rgb(style.color) };
					};
					return {
						header: of("h").ground,
						text: of("h-text").text,
						muted: of("h-muted").text,
						current: of("h-current"),
						card: of("h-card"),
						avatar: of("h-avatar"),
					};
				});
				near(shown.header, [1, 3, 5].map((i) => Number.parseInt(fill.slice(i, i + 2), 16)) as Rgb);
				expect(contrast(shown.text, shown.header), "text").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.muted, shown.header), "quiet text").toBeGreaterThanOrEqual(4.5);
				expect(
					contrast(shown.current.text, shown.current.ground),
					"current page",
				).toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.card.text, shown.card.ground), "menu").toBeGreaterThanOrEqual(4.5);
				expect(contrast(shown.avatar.text, shown.avatar.ground), "avatar").toBeGreaterThanOrEqual(
					4.5,
				);
			});
		}
	}

	test("are the stylesheet's own when no brand is set", async ({ page }) => {
		await page.setContent(sample(css, ""));
		const shown = await colours(page);
		// #0e6b5c, give or take the rounding of a colour worked out in oklch.
		shown.button.forEach((channel, i) => {
			expect(Math.abs(channel - ([14, 107, 92][i] ?? 0))).toBeLessThanOrEqual(1);
		});
		expect(shown.buttonText).toEqual([255, 255, 255]);
	});
});

/** Within one step of each channel: a colour worked out in oklch rounds. */
function near(shown: Rgb, want: Rgb) {
	shown.forEach((channel, i) => {
		expect(Math.abs(channel - (want[i] ?? 0)), `${shown} is ${want}`).toBeLessThanOrEqual(1);
	});
}

const API = process.env.MONOPANE_API_URL ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";

async function setBranding(body: Record<string, unknown>) {
	const response = await fetch(`${API.replace(/\/+$/, "")}/projects/${PROJECT}/branding`, {
		method: "PUT",
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
	expect(response.status, await response.clone().text()).toBe(200);
}

test.describe("branding set in Monopane", () => {
	test.skip(
		!API || !PROJECT || !KEY,
		"Needs MONOPANE_API_URL, MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY",
	);
	test.describe.configure({ mode: "serial" });

	test.afterAll(async () => {
		if (API && PROJECT && KEY) await setBranding({});
	});

	test("restyles the site on the next page, and unsetting it brings the default back", async ({
		page,
	}) => {
		await setBranding({});
		await page.goto("/");
		const root = page.locator("html");
		await expect(root).not.toHaveAttribute("style");
		await expect(page.locator("[data-brand-logo]")).toHaveCount(0);

		await setBranding({
			color: "#e4002b",
			darkColor: "#abd000",
			font: "inter",
			radius: 1,
			logoUrl: "https://logo.example.com/mark.svg",
			name: "Brand <b>Test</b> & Co",
		});
		// No redeploy: the site reads it on each request (kept a few seconds, and a
		// signed-out page may itself be kept a few seconds more).
		await expect(async () => {
			await page.goto("/");
			await expect(root).toHaveAttribute("style", /--brand: #e4002b/, { timeout: 1000 });
		}).toPass({ timeout: 30_000 });
		await expect(root).toHaveAttribute("style", /--brand-dark: #abd000/);
		await expect(root).toHaveAttribute("style", /--brand-font: "Inter Variable"/);
		await expect(root).toHaveAttribute("style", /--brand-radius: 1rem/);
		const header = page.getByRole("banner");
		// No header colour: the header is the page's own.
		await expect(header).not.toHaveAttribute("data-header-fill");
		// The name is text: what looks like markup in it is shown, not obeyed.
		const home = header.getByRole("link", { name: "Brand <b>Test</b> & Co" });
		await expect(home).toBeVisible();
		await expect(home.locator("[data-brand-logo]")).toHaveAttribute(
			"src",
			"https://logo.example.com/mark.svg",
		);
		await expect(header.locator("b")).toHaveCount(0);
		expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain(
			"Inter Variable",
		);
		await expect(page).toHaveTitle(/Brand <b>Test<\/b> & Co/);

		// The browser's bar is the page's own background, light and dark.
		for (const colorScheme of ["light", "dark"] as const) {
			await page.emulateMedia({ colorScheme });
			const meta = page.locator(
				`meta[name="theme-color"][media="(prefers-color-scheme: ${colorScheme})"]`,
			);
			const [shown, said] = await page.evaluate(
				(content) => {
					const context = document.createElement("canvas").getContext("2d");
					if (!context) throw new Error("No canvas");
					return [getComputedStyle(document.body).backgroundColor, content].map((css) => {
						context.fillStyle = css;
						context.fillRect(0, 0, 1, 1);
						return [...context.getImageData(0, 0, 1, 1).data];
					});
				},
				(await meta.getAttribute("content")) ?? "",
			);
			shown?.forEach((channel, i) => {
				expect(Math.abs(channel - (said?.[i] ?? -9)), colorScheme).toBeLessThanOrEqual(1);
			});
		}

		// A square logo moves nothing as it arrives: its room is kept for it.
		let arrive = () => {};
		const held = new Promise<void>((resolve) => {
			arrive = resolve;
		});
		await page.route("https://logo.example.com/**", async (route) => {
			await held;
			await route.fulfill({
				contentType: "image/svg+xml",
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>',
			});
		});
		await page.goto("/", { waitUntil: "domcontentloaded" });
		const name = home.locator("span");
		const before = await name.boundingBox();
		arrive();
		await expect
			.poll(() => home.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth))
			.toBeGreaterThan(0);
		expect((await name.boundingBox())?.x).toBe(before?.x);
		await page.unrouteAll();

		// A long logo beside the name fits a 390 px phone, header and footer alike,
		// and is the large crop on a course without a picture (#1158).
		await page.route("https://logo.example.com/**", (route) =>
			route.fulfill({
				contentType: "image/svg+xml",
				body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="60"><rect width="480" height="60"/></svg>',
			}),
		);
		const wide = page.viewportSize();
		await page.setViewportSize({ width: 390, height: 780 });
		await page.goto("/");
		expect(
			await page.evaluate(
				() => document.documentElement.scrollWidth - document.documentElement.clientWidth,
			),
		).toBe(0);
		for (const part of [header, page.getByRole("contentinfo")]) {
			const logo = await part.locator("[data-brand-logo]").first().boundingBox();
			expect(logo && logo.x >= 0 && logo.x + logo.width <= 390, "logo inside the window").toBe(
				true,
			);
			await expect(part.getByText("Brand <b>Test</b> & Co").first()).toBeVisible();
		}
		await expect(page.locator("[data-cover] img").first()).toHaveAttribute(
			"src",
			"https://logo.example.com/mark.svg",
		);
		if (wide) await page.setViewportSize(wide);
		await page.unrouteAll();

		// A header colour (#672) fills the header, its words in white on purple.
		await setBranding({ headerColor: "#4d148c" });
		await expect(async () => {
			await page.goto("/");
			await expect(header).toHaveAttribute("data-header-fill", "", { timeout: 1000 });
		}).toPass({ timeout: 30_000 });
		await expect(root).toHaveAttribute("style", /--brand-header: #4d148c/);
		await expect(header).toHaveCSS("background-color", "rgb(77, 20, 140)");
		// Read through a canvas: the browser may report a worked-out colour in another form.
		const linkText = await header.getByRole("link", { name: "Courses" }).evaluate((element) => {
			const context = document.createElement("canvas").getContext("2d");
			if (!context) throw new Error("No canvas");
			context.fillStyle = getComputedStyle(element).color;
			context.fillRect(0, 0, 1, 1);
			return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
		});
		expect(linkText).toEqual([255, 255, 255]);

		await setBranding({});
		await expect(async () => {
			await page.goto("/");
			await expect(root).not.toHaveAttribute("style", { timeout: 1000 });
		}).toPass({ timeout: 30_000 });
		await expect(page.locator("[data-brand-logo]")).toHaveCount(0);
	});

	test("let the reader choose System, Light or Dark, kept in the browser, unless the brand fixes it (#702)", async ({
		page,
	}) => {
		await setBranding({});
		await page.emulateMedia({ colorScheme: "light" });
		const root = page.locator("html");
		const footer = page.getByRole("contentinfo");
		const choice = (name: string) =>
			footer.getByRole("group", { name: "Theme" }).getByRole("button", { name });
		await expect(async () => {
			await page.goto("/");
			await expect(choice("System")).toHaveAttribute("aria-pressed", "true", { timeout: 1000 });
		}).toPass({ timeout: 30_000 });
		await expect(root).not.toHaveAttribute("data-scheme");

		await choice("Dark").focus();
		await page.keyboard.press("Enter");
		await expect(root).toHaveAttribute("data-scheme", "dark");
		await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
		await expect(choice("System")).toHaveAttribute("aria-pressed", "false");
		// The browser's bar is dark too, whatever the system says.
		const bars = page.locator('meta[name="theme-color"]');
		const dark = await bars.first().getAttribute("data-dark");
		await expect(bars.first()).toHaveAttribute("content", dark ?? "");
		await expect(bars.last()).toHaveAttribute("content", dark ?? "");
		const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
		const darkBackground = await background();

		// Another page through the router, then a reload: still dark, from the first paint.
		await page.locator('main a[href^="/courses/"]').first().click();
		await page.waitForURL("**/courses/**");
		await expect(root).toHaveAttribute("data-scheme", "dark");
		expect(await background()).toBe(darkBackground);
		const reloaded = await page.reload();
		await expect(root).toHaveAttribute("data-scheme", "dark");
		await expect(choice("Dark")).toHaveAttribute("aria-pressed", "true");
		// Kept in the browser only: no cookie, so the page stays cacheable.
		expect(reloaded?.headers()["set-cookie"]).toBeUndefined();
		expect(await page.context().cookies()).toEqual([]);

		await choice("System").click();
		await expect(root).not.toHaveAttribute("data-scheme");
		expect(await page.evaluate(() => localStorage.getItem("scheme"))).toBeNull();

		// A brand that fixes the scheme: no switch, and a choice kept earlier is not used.
		await page.evaluate(() => localStorage.setItem("scheme", "light"));
		await setBranding({ colorScheme: "dark" });
		await expect(async () => {
			await page.goto("/");
			await expect(root).toHaveAttribute("data-scheme", "dark", { timeout: 1000 });
		}).toPass({ timeout: 30_000 });
		await expect(footer.getByRole("group", { name: "Theme" })).toHaveCount(0);
		await page.reload();
		await expect(root).toHaveAttribute("data-scheme", "dark");
		await setBranding({});
	});
});
