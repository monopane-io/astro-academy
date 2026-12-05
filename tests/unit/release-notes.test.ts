import { describe, expect, it } from "vitest";
import { unplainWords } from "../../src/lib/admin/plain-words";
import { RELEASE_NOTES, recentChanges } from "../../src/lib/release-notes";

/**
 * The release notes the admin area's Overview shows when Monopane runs the
 * academy from a template: in order, dated, and in words the people who
 * run an academy read.
 */
describe("the release notes", () => {
	it("are dated, newest first", () => {
		expect(RELEASE_NOTES.length).toBeGreaterThan(0);
		let previous = "9999-12-31";
		for (const note of RELEASE_NOTES) {
			expect(note.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
			expect(Number.isNaN(Date.parse(note.date))).toBe(false);
			expect(note.date <= previous, `${note.date} comes after ${previous}`).toBe(true);
			previous = note.date;
			expect(note.changes.length).toBeGreaterThan(0);
		}
	});

	it("are plain words: sentences, no code, addresses or API terms", () => {
		for (const note of RELEASE_NOTES) {
			for (const change of note.changes) {
				expect(change.length, change).toBeLessThanOrEqual(240);
				expect(change, change).toMatch(/^[A-Z].*[.!]$/);
				expect(change, change).not.toMatch(
					/[`<>{}]|https?:|\bAPI\b|\bendpoint|\bscope|\bJSON\b|\bID\b/i,
				);
				// The admin area's own rule for plain words (#467).
				expect(unplainWords(change), change).toEqual([]);
			}
		}
	});

	it("give the newest changes first, each with its day", () => {
		const changes = recentChanges(
			[
				{ date: "2026-12-05", changes: ["One.", "Two."] },
				{ date: "2026-12-01", changes: ["Three.", "Four."] },
			],
			3,
		);
		expect(changes).toEqual([
			{ text: "One.", date: "2026-12-05" },
			{ text: "Two.", date: "2026-12-05" },
			{ text: "Three.", date: "2026-12-01" },
		]);
	});
});
