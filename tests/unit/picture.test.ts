import { describe, expect, it } from "vitest";
import { pictureFocus, pictureSrcset, withFocus } from "../../src/lib/picture";
import { renderText } from "../../src/lib/text";

const KEY = "0123456789abcdef0123456789abcdef";
const kept = `https://prj-1--content.monopane.dev/f/${KEY}/cover.jpg`;

describe("pictures kept with Monopane", () => {
	it("come at every width, cropped to 16:9 around their focal point", () => {
		const srcset = pictureSrcset(`${kept}?focus=0.2,1`, "16:9") as string;
		const first = srcset.split(", ")[0] as string;
		expect(first).toBe(`${kept}?focus=0.2%2C1&w=320&ar=16%3A9 320w`);
		expect(srcset.split(", ").map((part) => part.split(" ")[1])).toEqual([
			"320w",
			"640w",
			"960w",
			"1280w",
			"1920w",
		]);
		expect(pictureSrcset(kept)).toContain(`${kept}?w=640 640w`);
	});

	it("leave pictures kept elsewhere, a GIF, an AVIF and a PDF as they are", () => {
		for (const url of [
			"https://example.com/f/cover.jpg",
			`https://example.com/f/${KEY}/cover.svg`,
			kept.replace(".jpg", ".gif"),
			kept.replace(".jpg", ".avif"),
			kept.replace(".jpg", ".pdf"),
			"not an address",
		]) {
			expect(pictureSrcset(url, "16:9")).toBeUndefined();
			expect(pictureFocus(url)).toBeNull();
			expect(withFocus(url, "0,0")).toBe(url);
		}
	});

	it("carry the focal point in their address", () => {
		expect(pictureFocus(kept)).toBe("");
		expect(pictureFocus(`${kept}?focus=0.5,0`)).toBe("0.5,0");
		expect(withFocus(kept, "1,0.5")).toBe(`${kept}?focus=1,0.5`);
		expect(withFocus(`${kept}?focus=1,0.5`, "")).toBe(kept);
		expect(withFocus(`${kept}?focus=1,0.5`, "2,2")).toBe(`${kept}?focus=1,0.5`);
		expect(withFocus(kept, "0.25,1")).toBe(kept);
	});

	it("in a reading, come at the width the reading shows", () => {
		const html = renderText(`![A diagram](${kept})`);
		expect(html).toContain(`srcset="${kept}?w=320 320w, `);
		expect(html).toContain('sizes="(min-width: 48rem) 48rem, 100vw"');
		expect(renderText("![A diagram](https://example.com/a.png)")).not.toContain("srcset");
	});
});
