import { describe, expect, it } from "vitest";
import {
	NO_BRAND,
	brandFromSettings,
	brandStyle,
	mergeBrand,
	themeColors,
	toBrand,
	withoutLook,
} from "../../src/lib/brand";

describe("the brand", () => {
	it("keeps only light or dark, the logo and the name for an academy with its own look (#698)", () => {
		const set = toBrand({
			color: "#058df5",
			font: "inter",
			radius: 1,
			colorScheme: "dark",
			logoUrl: "https://acme.com/logo.svg",
			name: "Acme",
		});
		expect(brandStyle(withoutLook(set))).toBe("");
		expect(withoutLook(set)).toMatchObject({
			colorScheme: "dark",
			logoUrl: "https://acme.com/logo.svg",
			name: "Acme",
		});
	});

	it("sets nothing when nothing is set, so the stylesheet's own look stays", () => {
		expect(brandStyle(NO_BRAND)).toBe("");
		expect(brandStyle(toBrand({}))).toBe("");
		expect(brandStyle(brandFromSettings({}))).toBe("");
	});

	it("sets the four values the stylesheet reads", () => {
		const brand = toBrand({ color: "#E4002B", font: "inter", radius: 1, tint: 0.01 });
		expect(brandStyle(brand)).toBe(
			'--brand: #e4002b; --brand-font: "Inter Variable"; --brand-radius: 1rem; --brand-tint: 0.01',
		);
		expect(brandStyle(toBrand({ radius: 0, tint: 0 }))).toBe(
			"--brand-radius: 0rem; --brand-tint: 0",
		);
		// Dark mode's own colour (#636): only when set; else dark is worked out from --brand.
		expect(brandStyle(toBrand({ color: "#058df5", darkColor: "#ABD000" }))).toBe(
			"--brand: #058df5; --brand-dark: #abd000",
		);
		expect(brandStyle(toBrand({ darkColor: "lime; color: red" }))).toBe("");
		// The header's own colour (#672), likewise.
		expect(brandStyle(toBrand({ headerColor: "#4D148C" }))).toBe("--brand-header: #4d148c");
		expect(brandStyle(toBrand({ headerColor: "purple; color: red" }))).toBe("");
	});

	it("takes Monopane's value where it sets one, else the site's setting", () => {
		const settings = brandFromSettings({
			BRAND_COLOR: "#112233",
			BRAND_DARK: "#ABD000",
			BRAND_HEADER: "#4D148C",
			BRAND_FONT: "lora",
			BRAND_RADIUS: "0.25",
			BRAND_LOGO_URL: "https://example.com/a.svg",
			BRAND_COLOR_SCHEME: "dark",
		});
		const merged = mergeBrand(
			settings,
			toBrand({ color: "#445566", name: "Acme", colorScheme: "auto" }),
		);
		expect(merged).toEqual({
			color: "#445566",
			darkColor: "#abd000",
			headerColor: "#4d148c",
			// "auto" from Monopane is no setting: the site's own stays.
			colorScheme: "dark",
			font: "lora",
			radius: 0.25,
			tint: null,
			logoUrl: "https://example.com/a.svg",
			name: "Acme",
		});
	});

	it("drops a value that could carry CSS or markup, whatever its source", () => {
		const hostile = {
			color: "#123456; } body { display: none",
			font: 'inter"; } * { color: red',
			radius: "1rem; background: url(https://evil.example/x)",
			tint: "0.01) } html { display:none",
			logoUrl: "javascript:alert(1)",
			name: "\u0000",
			colorScheme: "dark; } html { display:none",
		};
		expect(toBrand(hostile)).toEqual(NO_BRAND);
		expect(brandStyle(toBrand(hostile))).toBe("");
		expect(
			brandFromSettings({
				BRAND_COLOR: "red",
				BRAND_FONT: "Comic Sans MS",
				BRAND_RADIUS: "-1",
				BRAND_TINT: "1",
				BRAND_LOGO_URL: "http://example.com/logo.png",
			}),
		).toEqual(NO_BRAND);
		for (const logoUrl of [
			"data:image/svg+xml,<svg onload=alert(1)>",
			"https://user:secret@example.com/logo.png",
			"//example.com/logo.png",
			`https://example.com/${"a".repeat(3000)}`,
		]) {
			expect(toBrand({ logoUrl }).logoUrl, logoUrl).toBeNull();
		}
		// A brand handed straight to brandStyle is checked again there.
		expect(brandStyle({ ...NO_BRAND, color: "red;}" } as never)).toBe("");
		expect(brandStyle({ ...NO_BRAND, font: "__proto__" } as never)).toBe("");
	});

	it("keeps a name as text: markup is escaped where it is shown, control characters go", () => {
		expect(toBrand({ name: "  <b>Acme</b>\n & Co  " }).name).toBe("<b>Acme</b> & Co");
		expect(toBrand({ name: "x".repeat(80) }).name).toHaveLength(60);
	});
});

describe("the browser's theme colour", () => {
	it("is a plain grey without a brand colour", () => {
		expect(themeColors(null)).toEqual({
			light: "oklch(0.988 0.0000 0.00)",
			dark: "oklch(0.19 0.0000 0.00)",
		});
	});

	it("carries the brand's hue, no more of it than the tint", () => {
		// #ff0000 is oklch(0.628 0.2577 29.23).
		expect(themeColors(toBrand({ color: "#ff0000", tint: 0.01 }))).toEqual({
			light: "oklch(0.988 0.0100 29.23)",
			dark: "oklch(0.19 0.0200 29.23)",
		});
	});

	it("takes dark's hue from dark mode's own colour, where set (#679)", () => {
		const dark = "oklch(0.19 0.0200 29.23)";
		const both = themeColors(toBrand({ color: "#058df5", darkColor: "#ff0000", tint: 0.01 }));
		expect(both.dark).toBe(dark);
		expect(both.light).not.toContain("29.23");
		expect(themeColors(toBrand({ darkColor: "#ff0000", tint: 0.01 }))).toEqual({
			light: "oklch(0.988 0.0000 0.00)",
			dark,
		});
	});

	it("is the same either way for a brand that keeps one scheme", () => {
		const kept = themeColors(toBrand({ colorScheme: "dark" }));
		expect(kept.light).toBe(kept.dark);
		expect(kept.light).toContain("0.19");
	});
});
