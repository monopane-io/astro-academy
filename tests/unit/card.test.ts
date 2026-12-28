import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

// The card's two WebAssembly modules come as Workers import them (`?module`);
// in Node they are compiled from the same files.
const wasm = (path: string) => ({
	default: new WebAssembly.Module(readFileSync(createRequire(import.meta.url).resolve(path))),
});
vi.mock("@resvg/resvg-wasm/index_bg.wasm?module", () => wasm("@resvg/resvg-wasm/index_bg.wasm"));
vi.mock("satori/layout.wasm?module", () => wasm("satori/layout.wasm"));

const { renderCard } = await import("../../src/lib/card");

const card = {
	title: "A tour of this academy",
	name: "Academy",
	cover: { ground: "#e8efe9", mark: "#2f5a4c", ink: "#1a2620" },
	serif: false,
};
/** A logo address that answers with these bytes, as this type. */
function logo(body: Uint8Array<ArrayBuffer>, type: string) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(body, { headers: { "Content-Type": type } })),
	);
	return "https://example.dev/logo";
}
// A 1×1 WebP, the kind resvg cannot draw.
const WEBP = Uint8Array.from(
	atob("UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA="),
	(c) => c.charCodeAt(0),
);
const SVG = new TextEncoder().encode(
	'<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><rect width="40" height="40" fill="#c00"/></svg>',
);

afterEach(() => vi.unstubAllGlobals());

describe("social cards (#1158)", () => {
	it("draws the letter for a logo it cannot draw, as for no logo at all", async () => {
		const none = await renderCard({ ...card, logoUrl: null });
		expect(Buffer.from(none.subarray(1, 4)).toString()).toBe("PNG");
		const webp = await renderCard({ ...card, logoUrl: logo(WEBP, "image/webp") });
		expect(Buffer.from(webp)).toEqual(Buffer.from(none));
		// Named a PNG, it is still a WebP.
		const misnamed = await renderCard({ ...card, logoUrl: logo(WEBP, "image/png") });
		expect(Buffer.from(misnamed)).toEqual(Buffer.from(none));
	});

	it("draws a logo it can, and still gives a card when drawing it fails", async () => {
		const none = await renderCard({ ...card, logoUrl: null });
		const drawn = await renderCard({ ...card, logoUrl: logo(SVG, "image/svg+xml") });
		expect(Buffer.from(drawn)).not.toEqual(Buffer.from(none));
		// An SVG that is not one: the drawing fails, and the card has the letter.
		const broken = new TextEncoder().encode("<svg");
		const fallen = await renderCard({ ...card, logoUrl: logo(broken, "image/svg+xml") });
		expect(Buffer.from(fallen)).toEqual(Buffer.from(none));
	});

	it("keeps the last line of a long title on the card (#1195)", async () => {
		const draw = (end: string) =>
			renderCard({
				...card,
				title: `A rather long course title that has to wrap ${end}`,
				logoUrl: null,
			});
		expect(Buffer.from(await draw("onto a second line"))).not.toEqual(
			Buffer.from(await draw("onto a second page")),
		);
	});
});
