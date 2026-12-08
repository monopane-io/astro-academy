import { describe, expect, it } from "vitest";
import { saveScheme, storedScheme } from "../../src/lib/theme";

function memory(): Storage {
	const values = new Map<string, string>();
	return {
		getItem: (key: string) => values.get(key) ?? null,
		setItem: (key: string, value: string) => void values.set(key, value),
		removeItem: (key: string) => void values.delete(key),
	} as Storage;
}

describe("the reader's scheme", () => {
	it("is what was kept, and System forgets it", () => {
		const storage = memory();
		expect(storedScheme(() => storage)).toBeNull();
		saveScheme(() => storage, "dark");
		expect(storedScheme(() => storage)).toBe("dark");
		saveScheme(() => storage, "light");
		expect(storedScheme(() => storage)).toBe("light");
		saveScheme(() => storage, "system");
		expect(storedScheme(() => storage)).toBeNull();
	});

	it("is the system's when what was kept is not a scheme", () => {
		const storage = memory();
		storage.setItem("scheme", "sepia");
		expect(storedScheme(() => storage)).toBeNull();
	});

	it("is the system's when the browser has no storage (private mode)", () => {
		const none = (): Storage => {
			throw new DOMException("denied", "SecurityError");
		};
		expect(storedScheme(none)).toBeNull();
		expect(() => saveScheme(none, "dark")).not.toThrow();
	});
});
