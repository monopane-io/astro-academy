import { client } from "@monopane/sdk";
import { expect, it } from "vitest";
import type { Config } from "../../src/lib/config";
import { cached, configure, forgetContent, withServerTiming } from "../../src/lib/monopane";

/** The header says what a request waited for, in durations and counts only (#839). */
it("counts the reads a request waited for, not the kept answers", async () => {
	configure({
		apiKey: "mpk_live_timing",
		projectId: "prj_timing",
		apiUrl: "https://api.example.test",
		environment: "production",
	} as Config);
	forgetContent();
	client.setConfig({ fetch: async () => Response.json({ name: "A" }) });
	const read = () => cached("timing", async () => (await client.get({ url: "/content" })).data);
	const page = async () => {
		await Promise.all([read(), cached("other", async () => 1)]);
		return new Response("ok");
	};
	const first = await withServerTiming(page);
	expect(first.headers.get("Server-Timing")).toMatch(/^mw;dur=\d+, reads;desc=2, age;dur=\d+$/);
	const second = await withServerTiming(page);
	expect(second.headers.get("Server-Timing")).toMatch(/, reads;desc=0, /);
});
