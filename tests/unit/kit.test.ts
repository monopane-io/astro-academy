import { describe, expect, it } from "vitest";
import { type Kit, artStyle, besideLogo, drawnCover, fillOf, inkStyle } from "../../src/lib/kit";

const LOGO = "https://cdn.example.dev/logo.svg";
const kit: Kit = {
	layout: "side",
	ground: { light: "#ffffff", dark: "#101010" },
	colours: [{ light: "#0e6b5c", dark: "#66ccbb" }],
	art: "<svg></svg>",
	cover: '<svg><path fill="var(--cover-1)" stroke="var(--cover-ground)" d="M0 0"/></svg>',
	looks: Array.from({ length: 8 }, (_, i) => ({
		ground: `#${String(i).repeat(6)}`,
		colours: [`#a${i}a${i}a${i}`, "#ffffff", "#000000"],
		x: 100 * i,
		y: 0,
		scale: 1,
		rotate: 0,
	})),
	logoShows: [true, true, true, true, false, false, false, false],
	header: "#0b2a4a",
	footer: "#101418",
	ink: { light: "#141413", dark: null },
	logo: { url: LOGO, spells: "ACME" },
};

describe("the company's kit", () => {
	it("gives a course one look by its ID, whatever the list's order, and uses all eight, each at three sizes", () => {
		const ids = Array.from({ length: 80 }, (_, i) => `crs_${i}`);
		const covers = ids.map((id) => drawnCover(id, kit));
		expect([...ids].reverse().map((id) => drawnCover(id, kit))).toEqual([...covers].reverse());
		expect(new Set(covers.map((c) => c?.ground)).size).toBe(8);
		expect(new Set(covers.map((c) => c?.shape)).size).toBeGreaterThan(20);
		for (const cover of covers) {
			// Its colours are written in: a social card is drawn where no stylesheet applies.
			expect(cover?.shape).not.toContain("var(");
			expect(cover?.shape).toContain(`stroke="${cover?.ground}"`);
		}
		expect(drawnCover("crs_1", {})).toBe(null);
	});

	it('has "Academy" beside a logo that writes the company\'s name, and any other name whole', () => {
		expect(besideLogo("Acme Academy", LOGO, kit)).toEqual({ hidden: "Acme ", shown: "Academy" });
		expect(besideLogo("Acme", LOGO, kit)).toEqual({ hidden: "Acme ", shown: "Academy" });
		const spaced = { ...kit, logo: { url: LOGO, spells: "Craft&Commerce" } };
		expect(besideLogo("Craft & Commerce Academy", LOGO, spaced)).toEqual({
			hidden: "Craft & Commerce ",
			shown: "Academy",
		});
		// A name of the company's own choosing.
		for (const name of ["Acme University", "The Acme Academy", "Learn at Acme"]) {
			expect(besideLogo(name, LOGO, kit)).toEqual({ hidden: "", shown: name });
		}
		// Only a mark, no logo, or another since.
		const mark = { ...kit, logo: { url: LOGO, spells: null } };
		expect(besideLogo("Acme Academy", LOGO, mark).shown).toBe("Acme Academy");
		expect(besideLogo("Acme Academy", null, kit).shown).toBe("Acme Academy");
		expect(besideLogo("Acme Academy", "https://x.example.dev/new.png", kit).shown).toBe(
			"Acme Academy",
		);
	});

	it("fills the header and the footer only for the logo they were chosen with", () => {
		expect(fillOf("header", LOGO, kit)).toBe("#0b2a4a");
		expect(fillOf("footer", "https://x.example.dev/new.png", kit)).toBe(null);
		expect(fillOf("footer", null, { footer: "#101418" })).toBe("#101418");
		expect(fillOf("footer", null, {})).toBe(null);
	});

	it("writes its colours as the stylesheet reads them, and none as it ships", () => {
		expect(artStyle("dark", kit)).toBe(
			"--brand-header:#101010;--hero-ground:#101010;--art-1:#66ccbb",
		);
		expect(inkStyle(kit)).toBe("--brand-ink: #141413");
		expect(inkStyle()).toBe("");
	});
});
