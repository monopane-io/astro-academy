import { describe, expect, it } from "vitest";
import {
	EMBED_FRAME_ALLOW,
	EMBED_FRAME_HEIGHT,
	EMBED_FRAME_SANDBOX,
	embedFrame,
	linkCard,
} from "../../src/lib/embeds";
import { frameSourcePolicy } from "../../src/lib/frames";

describe("an embedded page", () => {
	it("is framed from its https address, at the height it asks for within reason", () => {
		const config = { url: "https://play.example.com/quest?level=1", height: 480 };
		expect(embedFrame(config)).toEqual({
			url: "https://play.example.com/quest?level=1",
			origin: "https://play.example.com",
			height: 480,
		});
		expect(embedFrame({ url: config.url })?.height).toBe(EMBED_FRAME_HEIGHT);
		expect(embedFrame({ ...config, height: 10 })?.height).toBe(200);
		expect(embedFrame({ ...config, height: 99_999 })?.height).toBe(2000);
	});

	it("is not framed from anything but a plain https address", () => {
		for (const url of [
			"http://play.example.com/",
			"javascript:alert(1)",
			"data:text/html,hi",
			"https://user:pass@play.example.com/",
			"not an address",
			42,
			undefined,
		]) {
			expect(embedFrame({ url }), String(url)).toBeNull();
		}
		expect(embedFrame(undefined)).toBeNull();
	});

	it("may run scripts and open windows, but not move this page or use the camera", () => {
		expect(EMBED_FRAME_SANDBOX.split(" ")).toEqual(
			expect.arrayContaining(["allow-scripts", "allow-same-origin", "allow-popups"]),
		);
		expect(EMBED_FRAME_SANDBOX).not.toMatch(/top-navigation|allow-modals/);
		expect(EMBED_FRAME_ALLOW).toBe("fullscreen");
	});

	it("puts its origin, and only that, in the page's frame policy", () => {
		const frame = embedFrame({ url: "https://play.example.com/quest?level=1" });
		const policy = frameSourcePolicy([frame?.origin ?? ""]);
		expect(policy).toContain(" https://play.example.com");
		expect(policy).not.toContain("quest");
	});
});

describe("a link as a template", () => {
	it("is a card when it has a button label or a picture", () => {
		expect(linkCard({ url: "https://x.example", buttonLabel: "Make your own copy" })).toEqual({
			buttonLabel: "Make your own copy",
			imageUrl: null,
		});
		expect(linkCard({ imageUrl: "https://cdn.example.com/p.png" })).toEqual({
			buttonLabel: "Open",
			imageUrl: "https://cdn.example.com/p.png",
		});
	});

	it("stays a bare address without either, or with only an unsafe picture", () => {
		expect(linkCard({ url: "https://x.example" })).toBeNull();
		expect(linkCard({ buttonLabel: null, imageUrl: null })).toBeNull();
		expect(linkCard({ buttonLabel: "  " })).toBeNull();
		expect(linkCard({ imageUrl: "http://cdn.example.com/p.png" })).toBeNull();
		expect(linkCard({ imageUrl: "javascript:alert(1)" })).toBeNull();
		expect(linkCard(undefined)).toBeNull();
	});
});
