import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "../../src");

function astroFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return astroFiles(path);
		return entry.name.endsWith(".astro") ? [path] : [];
	});
}

describe("text around a link or other element", () => {
	// Astro keeps the line break between a closing tag and the text after it,
	// so a comma or full stop on the next line shows with a space before it:
	// "Open the preview , then save them".
	it("puts no punctuation at the start of the line after a closing tag", () => {
		const found = astroFiles(SRC).flatMap((file) =>
			[...readFileSync(file, "utf8").matchAll(/<\/[A-Za-z]+>\n[ \t]*([,.;:!?][^\n]*)/g)].map(
				(match) => `${relative(SRC, file)}: ${match[1]}`,
			),
		);
		expect(found).toEqual([]);
	});
});
