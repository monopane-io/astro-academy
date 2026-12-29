/**
 * Course covers and social cards, drawn by rule rather than by hand. A
 * course without a picture is drawn on one of five colours, chosen by its
 * ID so it keeps its colour whatever the list's order or its title, with a large crop
 * of the academy's logo (or its name's first letter) running off the edge.
 *
 * The five colours are `--brand-cover-1` to `--brand-cover-5` in
 * src/styles/global.css, written as #rrggbb (Monopane's Import brand writes
 * the company's own there). Any that is not a #rrggbb (`auto`, as the file
 * ships) is worked out from the main colour: five pale tints of it, or deep ones
 * when the academy is always dark, so a logo made for a dark ground shows. They
 * are read here, from the file itself, because a social card is drawn on
 * the server, where no stylesheet applies.
 *
 * This file has no imports on purpose, so it can be tested anywhere.
 */

/** How many colours covers are drawn on. */
export const COVERS = 5;

/** The academy's main colour as global.css ships it. */
const SHIPPED = "#0e6b5c";

/** Lightness and the most chroma of each tint of the main colour, in OKLCH. */
const TINTS: [number, number][] = [
	[0.93, 0.05],
	[0.96, 0.03],
	[0.89, 0.06],
	[0.95, 0.015],
	[0.91, 0.035],
];
/** The same for an academy that is always dark. */
const DEEP: [number, number][] = [
	[0.32, 0.06],
	[0.27, 0.04],
	[0.36, 0.07],
	[0.24, 0.02],
	[0.3, 0.05],
];

const HEX = /^#[0-9a-f]{6}$/i;

/** The last value each custom property gets in a stylesheet, as written. */
export function declared(css: string): Record<string, string> {
	const values: Record<string, string> = {};
	for (const [, name, value] of css.matchAll(/(--[\w-]+)\s*:\s*([^;{}]*);/g)) {
		values[name as string] = (value as string).trim();
	}
	return values;
}

/** Which of the colours a course is drawn on: the same for the same ID. */
export function coverIndex(id: string): number {
	return courseHash(id) % COVERS;
}

/** A number from a course's ID, spread evenly: what its cover is chosen by. */
export function courseHash(id: string): number {
	let hash = 2166136261;
	for (const char of id) hash = Math.imul(hash ^ (char.codePointAt(0) ?? 0), 16777619);
	return hash >>> 0;
}

/** A #rrggbb as OKLCH. */
function oklch(hex: string): [number, number, number] {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
	const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
	const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
	const x = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
	const y = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
	return [
		0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
		Math.hypot(x, y),
		(Math.atan2(y, x) * 180) / Math.PI,
	];
}

/** OKLCH as a #rrggbb, each channel clipped to what a screen shows. */
function hex(l: number, c: number, h: number): string {
	const a = c * Math.cos((h * Math.PI) / 180);
	const b = c * Math.sin((h * Math.PI) / 180);
	const L = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
	const M = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
	const S = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
	return `#${[
		4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S,
		-1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S,
		-0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S,
	]
		.map((v) => {
			const s = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
			return Math.round(Math.min(1, Math.max(0, s)) * 255)
				.toString(16)
				.padStart(2, "0");
		})
		.join("")}`;
}

export interface Cover {
	/** What it is drawn on. */
	ground: string;
	/** A letter drawn on it, and text set on it: deep on a pale ground, pale on a deep one. */
	mark: string;
	ink: string;
}

/**
 * A course's cover colours, from the stylesheet's text, the main colour the
 * brand sets (null: the stylesheet's own `--brand`) and whether the academy
 * is always dark.
 */
export function coverOf(id: string, css: string, brandColor: string | null, dark = false): Cover {
	const values = declared(css);
	const main = brandColor ?? (HEX.test(values["--brand"] ?? "") ? values["--brand"] : SHIPPED);
	const i = coverIndex(id);
	const own = values[`--brand-cover-${i + 1}`] ?? "";
	const [, chroma, hue] = oklch(main as string);
	const [tl, tc] = (dark ? DEEP : TINTS)[i] as [number, number];
	const ground = HEX.test(own) ? own.toLowerCase() : hex(tl, Math.min(chroma, tc), hue);
	const [l, c, h] = oklch(ground);
	const pale = l > 0.6;
	return {
		ground,
		// A grey ground keeps a grey letter.
		mark: hex(pale ? 0.42 : 0.88, c < 0.01 ? c : Math.min(Math.max(c * 4, 0.06), 0.15), h),
		ink: hex(pale ? 0.2 : 0.97, Math.min(c, 0.02), h),
	};
}
