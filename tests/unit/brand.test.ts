import { describe, expect, it } from "vitest";
import { NO_BRAND, brandFromSettings, brandStyle, mergeBrand, toBrand } from "../../src/lib/brand";

describe("the brand", () => {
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
	});

	it("takes Monopane's value where it sets one, else the site's setting", () => {
		const settings = brandFromSettings({
			BRAND_COLOR: "#112233",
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
