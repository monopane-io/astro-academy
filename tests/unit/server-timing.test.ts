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

/** A read refused 429 that fails the page answers "busy", not an error (#1133). */
it("answers busy when a read was refused 429 and the page failed", async () => {
	client.setConfig({
		fetch: async () => Response.json({ error: { code: "RATE_LIMITED" } }, { status: 429 }),
	});
	const busy = () => new Response("busy", { status: 503 });
	const thrown = await withServerTiming(async () => {
		await client.get({ url: "/content", throwOnError: true });
		return new Response("ok");
	}, busy);
	expect([thrown.status, await thrown.text()]).toEqual([503, "busy"]);
	const failed = await withServerTiming(async () => {
		await client.get({ url: "/content" });
		return new Response("error", { status: 500 });
	}, busy);
	expect(failed.status).toBe(503);
	// A page that did well with the refusal is left as it is.
	const handled = await withServerTiming(async () => {
		await client.get({ url: "/content" });
		return new Response("wait", { status: 200 });
	}, busy);
	expect(handled.status).toBe(200);
	// An error with no 429 is still an error.
	await expect(
		withServerTiming(async () => {
			throw new Error("broken");
		}, busy),
	).rejects.toThrow("broken");
});
