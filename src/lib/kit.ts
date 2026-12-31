import shipped from "../brand/kit.json";
import { courseHash } from "./covers";

/**
 * What makes the academy look made for its company, from src/brand/kit.json:
 * the art at the top of the home page, the shape and the looks of the covers
 * of courses without a picture, and the colours of the header, the footer and
 * the headings. Monopane's Import brand draws it from the company's website,
 * checks it and writes the file whole; as the file ships (`{}`) there is none,
 * and the academy is drawn from its colours alone.
 */

interface Schemes {
	light: string;
	dark: string;
}

export interface Kit {
	/** Where the art sits: beside the words, behind them, or above them. */
	layout?: "side" | "behind" | "band";
	/** What the words and the art are on. */
	ground?: Schemes;
	/** The art's colours: --art-1, --art-2 and so on in it. */
	colours?: Schemes[];
	/** The art, an <svg>. */
	art?: string;
	/** The covers' one shape, an <svg> 400 by 400 painted with --cover-1 to 3 and --cover-ground. */
	cover?: string;
	/** Each a cover of 800 by 450: its ground, the shape's colours, and where the shape's centre goes. */
	looks?: {
		ground: string;
		colours: string[];
		x: number;
		y: number;
		scale: number;
		rotate: number;
	}[];
	/** By look: whether the logo can be seen on its ground. */
	logoShows?: boolean[];
	/** What the header and the footer are filled with, for the logo to be seen on. */
	header?: string;
	footer?: string;
	/** The headings' colour in light and in dark; null keeps the text's. */
	ink?: { light: string | null; dark: string | null };
	/** The logo it was made with, and the company's name when the logo writes it out. */
	logo?: { url: string; spells: string | null };
}

export const KIT = shipped as Kit;

/** Whether the academy's logo is the one the kit was made with: one changed since may not show. */
export function sameLogo(logoUrl: string | null | undefined, kit: Kit = KIT): boolean {
	return (kit.logo?.url ?? null) === (logoUrl ?? null);
}

/** The colour the header or the footer is filled with. */
export function fillOf(
	part: "header" | "footer",
	logoUrl: string | null | undefined,
	kit: Kit = KIT,
): string | null {
	return sameLogo(logoUrl, kit) ? (kit[part] ?? null) : null;
}

/** The headings' colours, for the style of <html>; empty when the kit has none. */
export function inkStyle(kit: Kit = KIT): string {
	const { light, dark } = kit.ink ?? {};
	return [light && `--brand-ink: ${light}`, dark && `--brand-ink-dark: ${dark}`]
		.filter(Boolean)
		.join("; ");
}

/** The art's colours in one scheme, as CSS; --brand-header has the words drawn to read on it. */
export function artStyle(scheme: "light" | "dark", kit: Kit = KIT): string {
	const ground = kit.ground?.[scheme];
	return [
		`--brand-header:${ground}`,
		`--hero-ground:${ground}`,
		...(kit.colours ?? []).map((colour, i) => `--art-${i + 1}:${colour[scheme]}`),
	].join(";");
}

export interface DrawnCover {
	ground: string;
	/** White or black, whichever reads on the ground. */
	ink: string;
	/** The shape in its colours and its place, on 800 by 450. */
	shape: string;
	/** The middle of the shape, across. */
	x: number;
	logoShows: boolean;
}

/** White or black, whichever reads on a colour: at least 4.5:1 (the stylesheet's rule for a button). */
function inkOn(hex: string): string {
	const [r, g, b] = [1, 3, 5].map((i) => {
		const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
		return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	}) as [number, number, number];
	return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.179 ? "#ffffff" : "#000000";
}

/** A course's cover, the same wherever the course is shown; null when the kit has no drawing. */
export function drawnCover(id: string, kit: Kit = KIT): DrawnCover | null {
	const { cover, looks } = kit;
	if (!cover || !looks?.length) return null;
	const hash = courseHash(id);
	const at = hash % looks.length;
	const look = looks[at] as NonNullable<Kit["looks"]>[number];
	// At one of three sizes, so fewer covers on a page are the same: closer up,
	// or further off for a look so close already that it would be one flat colour.
	const size = [1, 1.3, 1.6][(hash >>> 8) % 3] as number;
	const scale = look.scale > 3 ? look.scale / size : look.scale * size;
	const painted = cover.replace(/var\(--cover-(\w+)\)/g, (_, name) =>
		name === "ground" ? look.ground : (look.colours[Number(name) - 1] ?? "none"),
	);
	return {
		ground: look.ground,
		ink: inkOn(look.ground),
		shape: `<g transform="translate(${look.x} ${look.y}) rotate(${look.rotate}) scale(${scale.toFixed(2)}) translate(-200 -200)">${painted}</g>`,
		x: look.x,
		logoShows: kit.logoShows?.[at] ?? false,
	};
}

/**
 * The site's name as it stands beside its logo. A logo that writes the
 * company's name out has nothing beside it, or the Academy of a site named
 * "<Company> Academy", not the name again; `hidden` is for a screen reader,
 * which is told the whole name. Any other name is shown whole.
 */
export function besideLogo(
	name: string,
	logoUrl: string | null | undefined,
	kit: Kit = KIT,
): { hidden: string; shown: string } {
	// "Craft&Commerce" on the logo is "Craft & Commerce".
	const letters = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
	const company = name.replace(/\s+academy$/i, "");
	const spelled = letters(kit.logo?.spells ?? "");
	return spelled && letters(company) === spelled && sameLogo(logoUrl, kit)
		? { hidden: `${company} `, shown: name.slice(company.length).trim() }
		: { hidden: "", shown: name };
}
