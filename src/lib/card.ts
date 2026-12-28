import text from "@fontsource/inter/files/inter-latin-700-normal.woff?inline";
import heading from "@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff?inline";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import resvg from "@resvg/resvg-wasm/index_bg.wasm?module";
import layout from "satori/layout.wasm?module";
import satori, { init } from "satori/standalone";
import theme from "../styles/global.css?raw";
import { FONTS } from "./brand";
import { type Cover, coverOf, declared } from "./covers";
import { cached } from "./monopane";

/**
 * A page's social card: the picture shown where its link is shared, 1200 by
 * 630 pixels. It is drawn from the same parts as a course's cover
 * (src/lib/covers.ts): the cover's colour, the logo cropped large off the
 * edge (or the academy's first letter), the logo beside the academy's name,
 * and the page's title, set in a serif when the academy's headings are.
 * Satori lays it out and resvg draws it, both as WebAssembly, so it is made
 * on the server with nothing else to call.
 */

export interface Card {
	title: string;
	name: string;
	cover: Cover;
	/** The academy's logo, an https address; null for none. */
	logoUrl: string | null;
	serif: boolean;
}

const WIDTH = 1200;
const HEIGHT = 630;
/** The longest the logo may take to arrive: the card is drawn without it after. */
const LOGO_MS = 3000;
/**
 * How long the logo is remembered, or that there was none to draw: past the
 * first, the card still uses it while it is fetched again behind the reply.
 */
const LOGO_SECONDS = 300;
const LOGO_STALE_SECONDS = 3000;
/** The last logo drawn: kept when fetching it again fails, as one slow answer would lose it. */
let last: { url: string; logo: string } | null = null;

/** Each WebAssembly module started once; one whose start failed is tried again by the next card. */
const starts: (Promise<unknown> | null)[] = [null, null];
const started = () =>
	Promise.all(
		[() => init(layout), () => initWasm(resvg)].map((start, i) => {
			starts[i] ??= start().catch((error) => {
				starts[i] = null;
				throw error;
			});
			return starts[i];
		}),
	);

const bytes = (dataUrl: string) =>
	Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0)).buffer;
const FACES = [
	{ name: "heading", data: bytes(heading), weight: 600 as const, style: "normal" as const },
	{ name: "text", data: bytes(text), weight: 700 as const, style: "normal" as const },
];

/**
 * What kind of picture a logo is, by its first bytes, when the card can draw
 * it: PNG, JPEG or SVG. resvg draws no WebP or GIF, so those get the letter.
 */
function drawable(body: Uint8Array, said: string): string | null {
	const starts = (...b: number[]) => b.every((byte, i) => body[i] === byte);
	if (starts(0x89, 0x50, 0x4e, 0x47)) return "image/png";
	if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
	const head = new TextDecoder().decode(body.subarray(0, 64)).trimStart();
	return said === "image/svg+xml" && head.startsWith("<") ? said : null;
}

/** The logo as a data address the card can draw, or null when it cannot be had or drawn. */
async function logoOf(url: string): Promise<string | null> {
	try {
		// Named, as many image hosts refuse a request that is not.
		const res = await fetch(url, {
			headers: { "User-Agent": "academy-social-card" },
			signal: AbortSignal.timeout(LOGO_MS),
		});
		const said = res.headers.get("Content-Type")?.split(";")[0]?.trim() ?? "";
		if (!res.ok) return null;
		const body = new Uint8Array(await res.arrayBuffer());
		const type = drawable(body, said);
		if (!type || body.length > 1_000_000) return null;
		let binary = "";
		for (let i = 0; i < body.length; i += 0x8000) {
			binary += String.fromCharCode(...body.subarray(i, i + 0x8000));
		}
		return `data:${type};base64,${btoa(binary)}`;
	} catch {
		return null;
	}
}

type Node = { type: string; props: Record<string, unknown> };
const box = (style: Record<string, unknown>, children?: unknown): Node => ({
	type: "div",
	props: { style, children },
});

/**
 * The card as a PNG. A logo that fails to draw leaves the card with the
 * letter instead, rather than without a card.
 */
export async function renderCard(card: Card): Promise<Uint8Array> {
	const { logoUrl } = card;
	const read = async (url: string) => (await logoOf(url)) ?? (last?.url === url ? last.logo : null);
	const [logo] = await Promise.all([
		logoUrl &&
			cached(`card-logo:${logoUrl}`, () => read(logoUrl), LOGO_SECONDS, LOGO_STALE_SECONDS),
		started(),
	]);
	if (logoUrl && logo) last = { url: logoUrl, logo };
	try {
		return await draw(card, logo);
	} catch (error) {
		if (!logo) throw error;
		return draw(card, null);
	}
}

async function draw(card: Card, logo: string | null): Promise<Uint8Array> {
	const face = card.serif ? "heading" : "text";
	const tree = box(
		{
			width: WIDTH,
			height: HEIGHT,
			display: "flex",
			position: "relative",
			overflow: "hidden",
			backgroundColor: card.cover.ground,
			color: card.cover.ink,
		},
		[
			logo
				? {
						type: "img",
						props: {
							src: logo,
							style: { position: "absolute", left: 660, top: -100, height: 830 },
						},
					}
				: box(
						{
							position: "absolute",
							left: 700,
							top: -170,
							fontSize: 860,
							fontFamily: face,
							color: card.cover.mark,
						},
						card.name.trim().charAt(0),
					),
			box(
				{
					display: "flex",
					flexDirection: "column",
					justifyContent: "space-between",
					width: 720,
					height: HEIGHT,
					padding: 64,
				},
				[
					box(
						{ display: "flex", alignItems: "center", gap: 16, fontFamily: "text", fontSize: 30 },
						[
							...(logo
								? [{ type: "img", props: { src: logo, style: { height: 40, flexShrink: 0 } } }]
								: []),
							box({ display: "flex" }, card.name),
						],
					),
					box(
						{
							display: "flex",
							fontFamily: face,
							fontSize: card.title.length > 60 ? 56 : 68,
							lineHeight: 1.1,
						},
						card.title.length > 120 ? `${card.title.slice(0, 119)}…` : card.title,
					),
				],
			),
		],
	);
	const svg = await satori(tree as never, {
		width: WIDTH,
		height: HEIGHT,
		fonts: FACES,
		// The tree above is written against the layout defaults of before satori 0.38.
		legacyCompatibility: { display: "flex", boxSizing: "border-box", position: "relative" },
	});
	return new Resvg(svg, { fitTo: { mode: "width", value: WIDTH } }).render().asPng();
}

/**
 * The card of a page with this title, as a reply: on the cover colour of
 * `seed` (a course's or a path's ID), in the academy's look. Its headings are a serif
 * when the stylesheet's heading face is one, or its text's face is.
 */
export async function cardReply(
	locals: App.Locals,
	title: string,
	seed: string,
): Promise<Response> {
	const { brand, config } = locals;
	const values = declared(theme);
	const face = values["--brand-heading-font"] ?? "";
	const own = brand?.font ? FONTS[brand.font] : (values["--brand-font"] ?? "");
	const png = await renderCard({
		title,
		name: config.siteName,
		cover: coverOf(seed, theme, brand?.color ?? null, brand?.colorScheme === "dark"),
		logoUrl: brand?.logoUrl ?? null,
		serif: /serif|lora|georgia/i.test(face.includes("var(--brand-font)") ? own : face),
	});
	return new Response(png as Uint8Array<ArrayBuffer>, { headers: { "Content-Type": "image/png" } });
}
