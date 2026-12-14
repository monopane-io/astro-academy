import { client } from "@monopane/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Config } from "../../src/lib/config";
import {
	cached,
	configure,
	courseRatings,
	forgetContent,
	getPointsSettings,
	keepAlive,
	readBranding,
	readTemplateSettings,
} from "../../src/lib/monopane";

/**
 * Course content, the same for every visitor, is answered at once. Past its
 * time it is still answered at once, for a while, and read again behind the
 * reply, so a visitor waits for a read only the first time or after a long
 * quiet spell. The look and the settings are kept a few seconds and never
 * shown past that: a change to them shows on the next page.
 */

/** A content read through the client, as the site's own are. */
const readContent = () =>
	cached("test-content", async () => {
		const result = await client.get<{ 200: { name: string } }, unknown, false>({
			url: "/content",
		});
		return { name: result.data?.name ?? "" };
	});

const config: Config = {
	apiKey: "mpk_live_kept",
	projectId: "prj_kept",
	sessionSecret: "s".repeat(32),
	environment: "production",
	apiUrl: "https://api.example.test",
	authMode: "demo",
	siteName: "Academy",
	tagline: "",
	emailVia: "resend",
	resendApiKey: null,
	emailFrom: null,
	ssoJwtSecret: null,
	ssoLoginUrl: null,
	oidcIssuer: null,
	oidcClientId: null,
	oidcClientSecret: null,
	oidcScopes: "openid email profile",
	ssoMetadataClaims: [],
	tokenSignIn: false,
	template: null,
	templateVersion: null,
	preview: false,
	ownLook: false,
	productionDeploymentHost: null,
	previewUrl: null,
};

let reads = 0;
/** A read that never answers, as one cut short with its request. */
let hang = false;
/** While set, reads wait for it. */
let gate: Promise<void> | null = null;
let name = "First";
const held: Promise<unknown>[] = [];

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(new Date("2026-12-06T12:00:00Z"));
	reads = 0;
	hang = false;
	gate = null;
	name = "First";
	held.length = 0;
	configure(config);
	forgetContent();
	keepAlive((promise) => held.push(promise));
	client.setConfig({
		fetch: async () => {
			reads++;
			if (hang) return new Promise<Response>(() => {});
			await gate;
			return new Response(JSON.stringify({ name }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		},
	});
});

afterEach(() => {
	vi.useRealTimers();
});

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000);

describe("kept answers", () => {
	it("are at most a few thousand: past that the oldest goes, so made-up addresses cannot pile up", async () => {
		for (let i = 0; i < 2000; i++) await cached(`slug:${i}`, async () => i);
		await cached("slug:new", async () => -1);
		let again = 0;
		const read = async () => ++again;
		await cached("slug:1999", read);
		expect(again).toBe(0);
		await cached("slug:0", read);
		expect(again).toBe(1);
	});

	it("are read once while fresh", async () => {
		expect((await readContent()).name).toBe("First");
		expect((await readContent()).name).toBe("First");
		expect(reads).toBe(1);
	});

	it("past their time are answered at once and read again behind the reply", async () => {
		await readContent();
		name = "Second";
		later(40);
		// The kept answer, without waiting for the new read.
		expect((await readContent()).name).toBe("First");
		expect(held).toHaveLength(1);
		await Promise.all(held);
		expect(reads).toBe(2);
		// The next visitor sees the new one.
		expect((await readContent()).name).toBe("Second");
		expect(reads).toBe(2);
	});

	it("start one read behind the reply, however many ask meanwhile", async () => {
		await readContent();
		later(40);
		await Promise.all([readContent(), readContent(), readContent()]);
		await Promise.all(held);
		expect(reads).toBe(2);
	});

	it("are waited for again after a long quiet spell", async () => {
		await readContent();
		name = "Second";
		later(60 * 60);
		expect((await readContent()).name).toBe("Second");
		expect(held).toHaveLength(0);
	});

	it("are never handed to another request while under way", async () => {
		// The first request's read never finishes, as one cut short with its
		// request (the visitor clicked on). Waiting for it would fail the next
		// request in the Workers runtime, so the next request reads for itself.
		hang = true;
		void readContent();
		await vi.waitFor(() => expect(reads).toBe(1));
		hang = false;
		expect((await readContent()).name).toBe("First");
		expect(reads).toBe(2);
		// And keeps the answer for the requests after it.
		await readContent();
		expect(reads).toBe(2);
	});

	it("are not kept when read before forgetContent", async () => {
		let open = () => {};
		gate = new Promise((resolve) => {
			open = resolve;
		});
		const before = readContent();
		await vi.waitFor(() => expect(reads).toBe(1));
		forgetContent();
		open();
		expect((await before).name).toBe("First");
		gate = null;
		name = "Second";
		expect((await readContent()).name).toBe("Second");
	});

	it("are read afresh at once after forgetContent", async () => {
		await readContent();
		name = "Second";
		forgetContent();
		expect((await readContent()).name).toBe("Second");
	});

	it("start another read when one behind the reply was lost", async () => {
		await readContent();
		name = "Second";
		later(40);
		hang = true;
		expect((await readContent()).name).toBe("First");
		later(5);
		expect((await readContent()).name).toBe("First");
		await vi.waitFor(() => expect(reads).toBe(2));
		hang = false;
		later(40);
		expect((await readContent()).name).toBe("First");
		await vi.waitFor(() => expect(reads).toBe(3));
		await Promise.all(held.slice(1));
		expect((await readContent()).name).toBe("Second");
	});

	it("for the look and the settings are never past their time", async () => {
		name = "First";
		expect((await readBranding()).name).toBe("First");
		expect(await readTemplateSettings(true)).toEqual({ name: "First" });
		expect(await readTemplateSettings(false)).toEqual({ name: "First" });
		name = "Second";
		later(6);
		expect((await readBranding()).name).toBe("Second");
		expect(await readTemplateSettings(true)).toEqual({ name: "Second" });
		expect(await readTemplateSettings(false)).toEqual({ name: "Second" });
		expect(held).toHaveLength(0);
	});
});

/**
 * A site runs as several copies at once, and a page may be answered by one
 * that has just started. It takes content from what the copies beside it put
 * in the Worker's own cache, with the times of its read, rather than waiting
 * for Monopane again.
 */
describe("what the site's copies share", () => {
	/** The Worker's cache, as every copy in one place sees it. */
	const shared = new Map<string, string>();
	/** While set, a copy's note that it forgot content never arrives. */
	let noteLost = false;

	beforeEach(() => {
		shared.clear();
		noteLost = false;
		vi.stubGlobal("caches", {
			open: async () => ({
				match: async (url: string) => {
					const body = shared.get(url);
					return body === undefined ? undefined : new Response(body);
				},
				put: async (url: string, response: Response) => {
					if (noteLost && url.includes("forgotten")) return;
					shared.set(url, await response.text());
				},
			}),
		});
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	/** A copy of the site that has just started: the same code, with nothing kept. */
	async function startCopy() {
		vi.resetModules();
		const site = await import("../../src/lib/monopane");
		site.configure(config);
		site.keepAlive((promise) => held.push(promise));
		const load = async () => {
			reads++;
			return { name };
		};
		return {
			forgetContent: site.forgetContent,
			read: () => site.cached("test-content", load),
			readLook: () => site.cached("test-look", load, 5, 0),
		};
	}

	it("is content: a copy that has just started does not read it again", async () => {
		const first = await startCopy();
		await first.read();
		await Promise.all(held);
		name = "Second";
		const second = await startCopy();
		expect((await second.read()).name).toBe("First");
		expect(reads).toBe(1);
	});

	it("keeps the times of its read", async () => {
		const first = await startCopy();
		await first.read();
		await Promise.all(held);
		name = "Second";
		later(40);
		// Past its time: answered at once, and read again behind the reply.
		const second = await startCopy();
		expect((await second.read()).name).toBe("First");
		await Promise.all(held);
		expect(reads).toBe(2);
		// After a long quiet spell it is not taken at all.
		name = "Third";
		later(400);
		const third = await startCopy();
		expect((await third.read()).name).toBe("Third");
	});

	it("is not taken once any copy has forgotten content", async () => {
		const first = await startCopy();
		await first.read();
		const second = await startCopy();
		second.forgetContent();
		await Promise.all(held);
		name = "Second";
		expect((await (await startCopy()).read()).name).toBe("Second");
	});

	it("is not taken by the copy that forgot, before its note of it is in", async () => {
		const first = await startCopy();
		await first.read();
		await Promise.all(held);
		const second = await startCopy();
		noteLost = true;
		second.forgetContent();
		name = "Second";
		expect((await second.read()).name).toBe("Second");
	});

	it("is never the look", async () => {
		const first = await startCopy();
		await first.readLook();
		await Promise.all(held);
		expect(shared.size).toBe(0);
		name = "Second";
		later(6);
		expect((await (await startCopy()).readLook()).name).toBe("Second");
	});

	it("is done without when the cache fails", async () => {
		vi.stubGlobal("caches", { open: () => Promise.reject(new Error("no cache")) });
		const copy = await startCopy();
		expect((await copy.read()).name).toBe("First");
		await Promise.all(held);
		expect((await copy.read()).name).toBe("First");
		expect(reads).toBe(1);
	});
});

describe("a read Monopane fails", () => {
	it("is not kept: the points and the ratings are read again on the next page", async () => {
		let status = 503;
		const asked: string[] = [];
		client.setConfig({
			fetch: async (input: RequestInfo | URL) => {
				const url = input instanceof Request ? input.url : String(input);
				asked.push(new URL(url).pathname.split("/").pop() ?? "");
				if (status !== 200) return new Response("{}", { status });
				const body = url.includes("course-ratings")
					? { data: [{ courseId: "crs_1", average: 4.5, count: 6 }] }
					: { enabled: true, leaderboard: true };
				return new Response(JSON.stringify(body), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			},
		});
		expect(await getPointsSettings()).toBeNull();
		expect((await courseRatings()).size).toBe(0);
		status = 200;
		expect(await getPointsSettings()).toMatchObject({ enabled: true });
		expect((await courseRatings()).get("crs_1")?.average).toBe(4.5);
		expect(asked).toEqual([
			"points-settings",
			"course-ratings",
			"points-settings",
			"course-ratings",
		]);
	});
});
