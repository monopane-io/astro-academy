import { client } from "@monopane/sdk";
import { expect, it, vi } from "vitest";

vi.mock("astro:middleware", () => ({ defineMiddleware: (handle: unknown) => handle }));
vi.mock("cloudflare:workers", () => ({
	env: {
		MONOPANE_API_KEY: "mpk_live_reads",
		MONOPANE_PROJECT_ID: "prj_reads",
		MONOPANE_API_URL: "https://api.example.test",
		SESSION_SECRET: "x".repeat(40),
	},
	waitUntil: () => {},
}));

/**
 * A copy of the site that has just started has nothing kept, and each round
 * of reads is a wait for the visitor: what every page needs is asked for in
 * one round, before any of it is answered.
 */
it("asks for everything the middleware needs at the same time", async () => {
	const { onRequest } = await import("../../src/middleware");
	const asked: string[] = [];
	let answer = () => {};
	const answered = new Promise<void>((resolve) => {
		answer = resolve;
	});
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const url = new URL(input instanceof Request ? input.url : String(input));
			asked.push(url.pathname.replace("/projects/prj_reads/", ""));
			await answered;
			return Response.json(
				url.pathname.endsWith("/current")
					? { scopes: ["*"] }
					: { data: [], nextCursor: null, hasMore: false },
			);
		},
	});
	const url = new URL("https://academy.example.test/sign-in");
	const reply = onRequest(
		{
			url,
			request: new Request(url),
			cookies: { get: () => undefined, headers: () => [].values() },
			locals: {},
		} as never,
		async () => new Response("the page"),
	);
	await vi.waitFor(() => expect(asked.length).toBeGreaterThan(0));
	await new Promise((resolve) => setTimeout(resolve, 20));
	const firstRound = [...asked].sort();
	answer();
	expect(await (await (reply as Promise<Response>)).text()).toBe("the page");
	expect(firstRound).toEqual(["api-keys/current", "branding", "courses"]);
	expect(asked).toHaveLength(3);
});
