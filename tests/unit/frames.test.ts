import { describe, expect, it } from "vitest";
import {
	VIDEO_EMBED_ORIGINS,
	contentOrigins,
	frameSourcePolicy,
	playerHeight,
	playerMessage,
} from "../../src/lib/frames";

describe("what a user page may frame", () => {
	it("is this site and the video hosts, and the SCORM players the page launched", () => {
		expect(frameSourcePolicy([])).toBe(`frame-src 'self' ${VIDEO_EMBED_ORIGINS.join(" ")}`);
		const policy = frameSourcePolicy([
			"https://prj-abc--content.monopane.dev/runtime/token",
			"https://prj-abc--content.monopane.dev/runtime/other",
		]);
		expect(policy.endsWith(" https://prj-abc--content.monopane.dev")).toBe(true);
		expect(policy.match(/content\.monopane\.dev/g)).toHaveLength(1);
	});

	it("never takes anything but an http(s) address", () => {
		expect(frameSourcePolicy(["javascript:alert(1)", "not an address", "data:text/html,x"])).toBe(
			frameSourcePolicy([]),
		);
	});
});

describe("the project's content and SCORM addresses", () => {
	it("follow from its ID and the API's address", () => {
		expect(contentOrigins("prj_abc123def456ghi789jkl012", "https://api.monopane.io")).toEqual([
			"https://prj-abc123def456ghi789jkl012--content.monopane.dev",
			"https://prj-abc123def456ghi789jkl012--scorm.monopane.dev",
		]);
		expect(contentOrigins("tnt_abc123def456ghi789jkl012", "https://api.monopane.io")[0]).toBe(
			"https://tnt-abc123def456ghi789jkl012--content.monopane.dev",
		);
		expect(contentOrigins("prj_abc123", "http://localhost:8787")).toEqual([
			"http://prj-abc123--content.localhost:8787",
			"http://prj-abc123--scorm.localhost:8787",
		]);
		expect(contentOrigins("not an id", "https://api.monopane.io")).toEqual([]);
	});
});

describe("what a SCORM player says", () => {
	it("is read only when it is the player's", () => {
		expect(playerMessage({ source: "monopane-player", type: "size", height: 720 })).toEqual({
			type: "size",
			height: 720,
		});
		expect(
			playerMessage({ source: "monopane-player", type: "saved", status: "passed", final: true }),
		).toEqual({
			type: "saved",
			status: "passed",
			final: true,
		});
		expect(playerMessage({ type: "size", height: 720 })).toBeNull();
		expect(playerMessage({ source: "monopane-player", type: "size", height: "720" })).toBeNull();
		expect(playerMessage("size")).toBeNull();
	});

	it("gives the frame a height within reason", () => {
		expect(playerHeight(100)).toBe(360);
		expect(playerHeight(900.4)).toBe(900);
		expect(playerHeight(1e9)).toBe(4000);
	});
});
