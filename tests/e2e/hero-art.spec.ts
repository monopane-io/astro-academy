import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { type Page, expect, test } from "@playwright/test";

/**
 * The company's art around the Hero (src/components/blocks/HeroArt.astro) and
 * the catalogue's last row, on the built stylesheet (`npm run build` first).
 * The art here is stripes of black, white and red over the whole drawing, the
 * worst any could be: the words must read on every pixel behind them wherever
 * the art sits, in light and dark, on a phone and in a wide window. Measured
 * on the page's own picture, since only that shows what lies behind a word.
 */

const dir = join(process.cwd(), "dist", "client", "_astro");
const styles = () =>
	readdirSync(dir)
		.filter((file) => file.endsWith(".css"))
		.map((file) => readFileSync(join(dir, file), "utf8"))
		.join("\n");

const SIZES = { side: [720, 560], behind: [1440, 560], band: [1440, 280] } as const;
const stripes = ([width, height]: readonly [number, number]) =>
	`<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice">${Array.from(
		{ length: 48 },
		(_, i) =>
			`<rect x="${(i * width) / 48}" width="${width / 48}" height="${height}" fill="${["#000000", "#ffffff", "#cc0000"][i % 3]}"/>`,
	).join("")}</svg>`;

/** The Hero as it is drawn inside HeroArt, with a long heading and a path of courses. */
const hero = (layout: keyof typeof SIZES, ground: string) => `
<div class="hero-art" data-art="${layout}" data-header-fill style="--brand-header:${ground};--hero-ground:${ground}">
	<div class="hero-drawing" aria-hidden="true">${stripes(SIZES[layout])}</div>
	<div class="border-border border-b bg-brand">
		<div class="mx-auto grid max-w-page items-center gap-8 px-4 py-10 sm:px-6 sm:py-16">
			<div>
				<h1 class="max-w-prose text-display text-brand">Learn to create connected experiences through creative, digital and media innovation</h1>
				<p class="mt-4 max-w-prose whitespace-pre-line text-pretty text-base text-muted-foreground sm:text-lg/relaxed">Short courses on the craft behind live experiences, campaigns and the work that links them.</p>
				<div class="mt-4 flex flex-wrap gap-4 sm:mt-6"><div>
					<ol class="track-row"><li data-track="done"><a href="#a"></a></li><li data-track="todo"><a href="#b"></a></li></ol>
					<p class="mt-3 text-muted-foreground text-sm">1 of 5 courses completed</p>
				</div></div>
			</div>
		</div>
	</div>
</div>`;

/** The least contrast of each line of text with a pixel behind it. */
async function leastContrast(page: Page): Promise<number[]> {
	const lines = await page.evaluate(() =>
		[...document.querySelectorAll("h1, p")].flatMap((el) => {
			const range = document.createRange();
			range.selectNodeContents(el);
			const color = getComputedStyle(el).color;
			return [...range.getClientRects()].map(({ x, y, width, height }) => ({
				x: Math.max(0, Math.floor(x)),
				y: Math.floor(y),
				width: Math.ceil(width),
				height: Math.ceil(height),
				color,
			}));
		}),
	);
	await page.addStyleTag({ content: "h1, p { color: transparent !important }" });
	const png = (await page.screenshot({ fullPage: true })).toString("base64");
	return page.evaluate(
		async ({ png, lines }) => {
			const bytes = Uint8Array.from(atob(png), (c) => c.charCodeAt(0));
			const picture = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
			const canvas = new OffscreenCanvas(picture.width, picture.height);
			const context = canvas.getContext("2d") as OffscreenCanvasRenderingContext2D;
			const luminance = (rgb: ArrayLike<number>) => {
				const [r, g, b] = [0, 1, 2].map((i) => {
					const c = (rgb[i] as number) / 255;
					return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
				}) as [number, number, number];
				return 0.2126 * r + 0.7152 * g + 0.0722 * b;
			};
			return lines.map(({ x, y, width, height, color }) => {
				// The text's colour as the browser draws it, whatever notation it is written in.
				context.fillStyle = color;
				context.fillRect(0, 0, 1, 1);
				const ink = luminance(context.getImageData(0, 0, 1, 1).data);
				context.drawImage(picture, 0, 0);
				const { data } = context.getImageData(x, y, width, height);
				let least = 21;
				for (let i = 0; i < data.length; i += 4) {
					const behind = luminance(data.subarray(i, i + 3));
					const ratio = (Math.max(ink, behind) + 0.05) / (Math.min(ink, behind) + 0.05);
					least = Math.min(least, ratio);
				}
				return least;
			});
		},
		{ png, lines },
	);
}

for (const layout of ["side", "behind", "band"] as const) {
	for (const [scheme, ground] of [
		["light", "#f4f1ec"],
		["dark", "#141414"],
	] as const) {
		for (const width of [390, 1024, 1440]) {
			test(`words read with the art ${layout}, ${scheme}, ${width} px`, async ({ page }) => {
				await page.setViewportSize({ width, height: 900 });
				await page.setContent(
					`<!doctype html><html data-scheme="${scheme}" style="--brand-ink:#cc0000;--brand-ink-dark:#cc0000"><head><style>${styles()}</style></head><body>${hero(layout, ground)}</body></html>`,
				);
				// The art is there to be read against.
				expect((await page.locator(".hero-drawing svg").boundingBox())?.height).toBeGreaterThan(
					190,
				);
				const measured = await leastContrast(page);
				expect(measured.length).toBeGreaterThanOrEqual(4);
				for (const least of measured) expect(least).toBeGreaterThanOrEqual(4.5);
				// Nothing makes the page wider than the window.
				expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
			});
		}
	}
}

test("the first course takes two places only when that fills the last row", async ({ page }) => {
	const tiles = (n: number) =>
		`<ul class="course-grid mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">${'<li class="flex flex-col"><div class="aspect-[16/9] w-full"></div><div class="flex flex-1 flex-col p-4"><h3>A course</h3><div class="mt-auto pt-4">15 min</div></div></li>'.repeat(n)}</ul>`;
	for (const [width, across] of [
		[1280, 3],
		[800, 2],
		[390, 1],
	] as const) {
		await page.setViewportSize({ width, height: 900 });
		for (let n = 1; n <= 9; n++) {
			await page.setContent(`<style>${styles()}</style>${tiles(n)}`);
			const first = await page.evaluate(() => {
				const [one] = document.querySelectorAll(".course-grid > li");
				return getComputedStyle(one as Element).gridColumnStart;
			});
			// The words stand together, however tall the tile beside them is.
			const apart = await page.evaluate(() => {
				const [title, facts] = document.querySelectorAll(".course-grid h3, .course-grid .mt-auto");
				return (
					(facts as Element).getBoundingClientRect().top -
					(title as Element).getBoundingClientRect().bottom
				);
			});
			expect(apart, `${n} courses, ${across} across`).toBeLessThan(2);
			const wide = across > 1 && n > 1 && (across === 3 ? n % 3 === 2 : n % 2 === 1);
			expect(first, `${n} courses, ${across} across`).toBe(wide ? "span 2" : "auto");
		}
	}
});
