import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { COVERS, coverIndex, coverOf, declared } from "../../src/lib/covers";

// Without the colours Import brand wrote, so the tests pass in an academy that has its own look.
const shipped = readFileSync(
	new URL("../../src/styles/global.css", import.meta.url),
	"utf8",
).replace(/(--brand-cover-\d:)[^;]*;/g, "$1 auto;");

/** WCAG contrast of two #rrggbb. */
function contrast(a: string, b: string): number {
	const lum = (hex: string) => {
		const [r, g, bl] = [1, 3, 5].map((i) => {
			const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
			return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
		}) as [number, number, number];
		return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
	};
	const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
	return (x + 0.05) / (y + 0.05);
}

describe("course covers (#1158)", () => {
	it("gives a course the same colour whatever the list's order, and spreads courses over all five", () => {
		const ids = Array.from({ length: 40 }, (_, i) => `crs_${i}`);
		const first = ids.map(coverIndex);
		expect([...ids].reverse().map(coverIndex)).toEqual([...first].reverse());
		expect(new Set(first).size).toBe(COVERS);
	});

	it("draws an academy that never imported its brand on pale tints of its own main colour", () => {
		expect(declared(shipped)["--brand-cover-1"]).toBe("auto");
		const covers = Array.from({ length: 20 }, (_, i) => coverOf(`c${i}`, shipped, null));
		expect(new Set(covers.map((c) => c.ground)).size).toBe(COVERS);
		for (const cover of covers) {
			expect(contrast(cover.ink, cover.ground)).toBeGreaterThanOrEqual(4.5);
			expect(cover.ground).not.toBe("#ffcc33");
		}
		// An academy that is always dark gets deep ones, so a white logo shows on them.
		for (let i = 0; i < 20; i++) {
			const cover = coverOf(`c${i}`, shipped, null, true);
			expect(contrast("#ffffff", cover.ground), cover.ground).toBeGreaterThanOrEqual(4.5);
			expect(contrast(cover.ink, cover.ground)).toBeGreaterThanOrEqual(4.5);
		}
		// A main colour set in Monopane wins over the file's.
		expect(coverOf("c1", shipped, "#e4002b").ground).not.toBe(coverOf("c1", shipped, null).ground);
	});

	it("uses the colours Import brand wrote, readable on pale and deep ones alike", () => {
		const imported = `${shipped}\n:root {\n\t--brand-cover-1: #ebc9b7;\n\t--brand-cover-2: #bcd1ca;\n\t--brand-cover-3: #cbcadb;\n\t--brand-cover-4: #dedcd1;\n\t--brand-cover-5: #262628;\n}\n`;
		const grounds = new Set(
			Array.from({ length: 30 }, (_, i) => coverOf(`c${i}`, imported, null).ground),
		);
		expect(grounds).toEqual(new Set(["#ebc9b7", "#bcd1ca", "#cbcadb", "#dedcd1", "#262628"]));
		for (let i = 0; i < 30; i++) {
			const cover = coverOf(`c${i}`, imported, null);
			expect(contrast(cover.ink, cover.ground), cover.ground).toBeGreaterThanOrEqual(4.5);
		}
	});
});
