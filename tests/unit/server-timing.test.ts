import { client } from "@monopane/sdk";
import { expect, it } from "vitest";
import type { Config } from "../../src/lib/config";
import { cached, configure, forgetContent, timed, withServerTiming } from "../../src/lib/monopane";

/** The header says what a request waited for, in durations and counts only (#839). */
it("counts the reads a request waited for, not the kept answers", async () => {
	configure({
		apiKey: "mpk_live_timing",
		projectId: "prj_timing",
		apiUrl: "https://api.example.test",
		environment: "production",
	} as Config);
	forgetContent();
	client.setConfig({
		fetch: async () =>
			Response.json({ name: "A" }, { headers: { "Server-Timing": "api;dur=42, age;dur=300" } }),
	});
	const read = () => cached("timing", async () => (await client.get({ url: "/content" })).data);
	const page = async () => {
		await Promise.all([read(), cached("other", async () => 1)]);
		return new Response("ok");
	};
	const first = await withServerTiming(page);
	expect(first.headers.get("Server-Timing")).toMatch(
		/^mw;dur=\d+, reads;desc=2, shared;desc=0, missed;desc=0, refused;desc=0, age;dur=\d+, api;dur=42, apiNew;desc=1$/,
	);
	const second = await withServerTiming(page);
	expect(second.headers.get("Server-Timing")).toMatch(
		/, reads;desc=0, .*, api;dur=0, apiNew;desc=0$/,
	);
});

it("says how long the key check and the look took", async () => {
	const response = await withServerTiming(async () => {
		await timed("key", Promise.resolve());
		await timed("look", Promise.reject(new Error("no"))).catch(() => {});
		return new Response("ok");
	});
	expect(response.headers.get("Server-Timing")).toMatch(
		/^mw;dur=\d+, reads;desc=0, key;dur=\d+, look;dur=\d+, shared;desc=0, /,
	);
});
