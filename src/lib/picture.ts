/**
 * Pictures kept with Monopane, at the size a page shows them. A picture
 * uploaded to Monopane is served from the project's content address at
 * `/f/<key>/<name>`, which also answers it at a width (`w`, one of
 * PICTURE_WIDTHS), cropped to an aspect ratio (`ar`) around its focal point
 * (`focus=x,y`, each 0 to 1 in tenths; the middle without one), in AVIF or WebP when
 * the browser takes it. A picture kept anywhere else is used as it is.
 */

export const PICTURE_WIDTHS = [320, 640, 960, 1280, 1920] as const;

/** PNG, JPEG and WebP are made smaller; GIF and AVIF are served as they are. */
const KEPT = /^\/f\/[0-9a-f]{32}\/[^/]+\.(png|jpg|webp)$/;

function kept(url: string): URL | null {
	try {
		const parsed = new URL(url);
		return KEPT.test(parsed.pathname) ? parsed : null;
	} catch {
		return null;
	}
}

/**
 * The `srcset` of a picture kept with Monopane, every width, cropped to
 * `ratio` when one is given; undefined for any other picture.
 */
export function pictureSrcset(url: string, ratio?: "16:9"): string | undefined {
	const parsed = kept(url);
	if (!parsed) return undefined;
	return PICTURE_WIDTHS.map((width) => {
		const at = new URL(parsed);
		at.searchParams.set("w", String(width));
		if (ratio) at.searchParams.set("ar", ratio);
		return `${at} ${width}w`;
	}).join(", ");
}

/** Where a cover can keep in view when it is cropped: `x,y`, or "" for the middle. */
export const FOCUS_CHOICES = [
	{ value: "", label: "The middle" },
	{ value: "0.5,0", label: "The top" },
	{ value: "0.5,1", label: "The bottom" },
	{ value: "0,0.5", label: "The left" },
	{ value: "1,0.5", label: "The right" },
	{ value: "0,0", label: "The top left" },
	{ value: "1,0", label: "The top right" },
	{ value: "0,1", label: "The bottom left" },
	{ value: "1,1", label: "The bottom right" },
] as const;

/** A kept picture's focal point (`x,y`), "" for the middle; null for a picture kept elsewhere. */
export function pictureFocus(url: string): string | null {
	const parsed = kept(url);
	return parsed ? (parsed.searchParams.get("focus") ?? "") : null;
}

/** A kept picture's address with this focal point ("" for the middle); any other as it is. */
export function withFocus(url: string, focus: string): string {
	const parsed = kept(url);
	if (!parsed || !/^((0|1|0\.\d),(0|1|0\.\d))?$/.test(focus)) return url;
	const address = `${parsed.origin}${parsed.pathname}`;
	return focus ? `${address}?focus=${focus}` : address;
}
