import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../src/lib/config";

// The card's two WebAssembly modules come as Workers import them (`?module`);
// in Node they are compiled from the same files.
const wasm = (path: string) => ({
	default: new WebAssembly.Module(readFileSync(createRequire(import.meta.url).resolve(path))),
});
vi.mock("@resvg/resvg-wasm/index_bg.wasm?module", () => wasm("@resvg/resvg-wasm/index_bg.wasm"));
vi.mock("satori/layout.wasm?module", () => wasm("satori/layout.wasm"));

const { renderCard } = await import("../../src/lib/card");
const { configure } = await import("../../src/lib/monopane");
configure({ apiKey: "mpk_live_card", projectId: "prj_card" } as Config);

const card = {
	title: "A tour of this academy",
	name: "Academy",
	cover: { ground: "#e8efe9", mark: "#2f5a4c", ink: "#1a2620" },
	serif: false,
};
let logos = 0;
/** A logo address of its own that answers with these bytes, as this type. */
function logo(body: Uint8Array<ArrayBuffer>, type: string) {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () => new Response(body, { headers: { "Content-Type": type } })),
	);
	return `https://example.dev/logo-${++logos}`;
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

	it("waits once for a logo whose server never answers, not at every card", async () => {
		const none = await renderCard({ ...card, logoUrl: null });
		const asked = vi.fn(
			(_: string, { signal }: { signal: AbortSignal }) =>
				new Promise((_, reject) =>
					signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
				),
		);
		vi.stubGlobal("fetch", asked);
		const logoUrl = "https://browsers-only.example.dev/logo.png";
		expect(Buffer.from(await renderCard({ ...card, logoUrl }))).toEqual(Buffer.from(none));
		// Another page's card, with the same logo.
		await renderCard({ ...card, title: "Another course", logoUrl });
		expect(asked).toHaveBeenCalledTimes(1);
	});

	it("keeps the logo it has when fetching it again fails", async () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		const logoUrl = logo(SVG, "image/svg+xml");
		const drawn = await renderCard({ ...card, logoUrl });
		const fails = vi.fn(async () => new Response("", { status: 503 }));
		vi.stubGlobal("fetch", fails);
		vi.setSystemTime(Date.now() + 301_000);
		// The first starts the new fetch behind its reply; the second comes after it.
		await renderCard({ ...card, logoUrl });
		expect(fails).toHaveBeenCalledTimes(1);
		expect(Buffer.from(await renderCard({ ...card, logoUrl }))).toEqual(Buffer.from(drawn));
		vi.useRealTimers();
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

	it("draws the company's shape in place of the logo, and the short name only beside a logo", async () => {
		const none = await renderCard({ ...card, logoUrl: null });
		const shape =
			'<svg xmlns="http://www.w3.org/2000/svg" width="480" height="630" viewBox="0 0 343 450"><path fill="#cc0000" d="M0 0H343V450Z"/></svg>';
		expect(Buffer.from(await renderCard({ ...card, shape, logoUrl: null }))).not.toEqual(
			Buffer.from(none),
		);
		expect(Buffer.from(await renderCard({ ...card, short: "Other", logoUrl: null }))).toEqual(
			Buffer.from(none),
		);
		const beside = { ...card, logoUrl: logo(SVG, "image/svg+xml") };
		expect(Buffer.from(await renderCard({ ...beside, short: "Other" }))).not.toEqual(
			Buffer.from(await renderCard(beside)),
		);
	});

	it("leaves out a title its typefaces have no letters for, and keeps an accented one", async () => {
		const draw = async (title: string) =>
			Buffer.from(await renderCard({ ...card, title, logoUrl: null }));
		const without = await draw("");
		expect(await draw("学习入门")).toEqual(without);
		expect(await draw("Łódź")).toEqual(without);
		expect(await draw("L’été à Montréal")).not.toEqual(without);
	});
});
