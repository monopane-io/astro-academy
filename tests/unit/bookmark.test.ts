import { client } from "@monopane/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { adminApi } from "../../src/lib/admin/api";
import {
	asPerson,
	bookmarkCookieName,
	carryBookmark,
	readAheadWithBookmark,
} from "../../src/lib/bookmark";
import { PUBLIC_PAGE, withPageCaching } from "../../src/lib/caching";
import type { Config } from "../../src/lib/config";
import {
	completeActivity,
	configure,
	createSession,
	findEnrollment,
	finishSingleSignOn,
	listEnrollments,
	listPublishedCourses,
	progressByActivity,
	readAhead,
	startSingleSignOn,
	userStanding,
	userWithToken,
	withServerTiming,
} from "../../src/lib/monopane";
import { sessionCookieName } from "../../src/lib/session";

/**
 * The visitor's bookmark (lib/bookmark.ts): a signed-in person's reads carry
 * the bookmark from their cookie, and the cookie keeps the greatest bookmark
 * Monopane's answers carried. Monopane is a stand-in here that answers every
 * request with a bookmark of the test's choosing.
 */

/** A bookmark; a greater `n` is a later one. */
const bm = (n: number) => `0000000${n.toString(16)}-00000001-00000002-${"a".repeat(32)}`;

const config: Config = {
	apiKey: "mpk_live_bookmark",
	projectId: "prj_test",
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

const HTTPS = new URL("https://academy.example.com/learn/crs_1");
const SESSION = sessionCookieName(HTTPS);
const COOKIE = bookmarkCookieName(HTTPS, "user");

/** Every request made to Monopane, with the bookmark it sent. */
let sent: { method: string; path: string; bookmark: string | null }[] = [];
/** Whom each was asked as: the credential, and the site's key beside it. */
let asked: (string | null)[][] = [];
/** What the stand-in answers next: the bookmark, and how long it takes. */
let answer: (request: Request) => { bookmark?: string; wait?: number; body?: unknown } = () => ({});

function standIn(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
	const request = new Request(input, init);
	const url = new URL(request.url);
	sent.push({
		method: request.method,
		path: url.pathname,
		bookmark: request.headers.get("X-Bookmark"),
	});
	asked.push([request.headers.get("Authorization"), request.headers.get("X-Site-Key")]);
	const { bookmark, wait = 0, body } = answer(request);
	return new Promise((resolve) =>
		setTimeout(
			() =>
				resolve(
					new Response(JSON.stringify(body ?? { data: [], nextCursor: null, hasMore: false }), {
						status: request.method === "POST" ? 201 : 200,
						headers: {
							"Content-Type": "application/json",
							...(bookmark ? { "X-Bookmark": bookmark } : {}),
						},
					}),
				),
			wait,
		),
	);
}

beforeEach(() => {
	sent = [];
	asked = [];
	answer = () => ({});
	configure(config);
	client.setConfig({ fetch: standIn });
	vi.stubGlobal("fetch", standIn);
});

afterEach(() => {
	vi.unstubAllGlobals();
});

/** A cookie jar like Astro's: what the request brought, and what the page set. */
function jar(initial: Record<string, string>) {
	const values = new Map(Object.entries(initial));
	return {
		values,
		cookies: {
			get: (name: string) => (values.has(name) ? { value: values.get(name) as string } : undefined),
		},
	};
}

/** A page of the user area, as the middleware runs it. */
function userPage(
	cookies: Record<string, string>,
	signedIn: boolean,
	page: () => Promise<unknown>,
) {
	const { cookies: jarCookies, values } = jar(cookies);
	const response = carryBookmark(
		{ cookies: jarCookies, url: HTTPS, who: "user", session: SESSION, signedIn },
		async () => {
			await page();
			return new Response("<html></html>", { headers: { "Content-Type": "text/html" } });
		},
	);
	return { response, values };
}

/** The bookmark a reply keeps in the cookie, if it sets one. */
function keptBookmark(response: Response, name = COOKIE): string | null {
	const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
	return cookie ? (cookie.split(";")[0]?.slice(name.length + 1) ?? null) : null;
}

describe("whom Monopane is asked as (#1379)", () => {
	const key = `Bearer ${config.apiKey}`;

	it("is the person signed in, beside the site's key, and else the site", async () => {
		await asPerson({ token: "ada" }, () => listEnrollments("usr_a"));
		await listEnrollments("usr_a");
		expect(asked).toEqual([
			["Bearer ada", config.apiKey],
			[key, null],
		]);
	});

	it("does not take a refusal of the site's key for one of the person (#1379)", async () => {
		const refusing = (code: string) =>
			client.setConfig({
				fetch: async () => Response.json({ error: { code, message: "" } }, { status: 401 }),
			});
		refusing("SITE_KEY_REQUIRED");
		await expect(userStanding("usr_a")).rejects.toThrow("401");
		refusing("UNAUTHORIZED");
		expect(await userStanding("usr_a")).toBe("gone");
	});

	it("is the site when someone signed in signs in again, as another person too", async () => {
		answer = (request) => ({
			bookmark: request.method === "POST" ? bm(9) : undefined,
			body: { user: { id: "usr_b" }, token: "bob", url: "https://idp.example.test", data: [] },
		});
		const { response } = userPage({ [SESSION]: "x", [COOKIE]: bm(3) }, true, () =>
			asPerson({ token: "ada" }, async () => {
				const identity = { id: "email:bob@example.test", name: "Bob", email: "bob@example.test" };
				const proof = { ticket: "t" };
				expect((await createSession(identity, { emailVerified: true, proof })).token).toBe("bob");
				await startSingleSignOn({} as never);
				await finishSingleSignOn({ code: "c", codeVerifier: "v", redirectUri: "https://x.test" });
				await userWithToken("usr_b", "bobs-user-token");
				// Read where Bob is known already.
				await asPerson({ token: "bob" }, () => listEnrollments("usr_b"));
			}),
		);
		await response;
		expect(asked).toEqual([
			[key, null],
			[key, null],
			[key, null],
			["Bearer bobs-user-token", null],
			["Bearer bob", config.apiKey],
		]);
		expect(sent.at(-1)?.bookmark).toBe(bm(9));
	});
});

describe("a signed-in user's page", () => {
	it("has reads started ahead of it sent with the bookmark, asked once, and their answers' kept", async () => {
		answer = () => ({ bookmark: bm(7) });
		const { cookies } = jar({ [SESSION]: "sealed", [COOKIE]: bm(5) });
		const reply = await withServerTiming(async () => {
			const ahead = readAheadWithBookmark(cookies, HTTPS, () => readAhead("usr_1", "crs_1"));
			return carryBookmark(
				{ cookies, url: HTTPS, who: "user", session: SESSION, signedIn: true, ahead },
				async () => {
					await findEnrollment("usr_1", "crs_1");
					return new Response("<html></html>");
				},
			);
		});
		expect(sent.map(({ path, bookmark }) => [path.split("/usr_1/")[1], bookmark])).toEqual([
			["enrollments", bm(5)],
			["tutor/conversations", bm(5)],
		]);
		expect(keptBookmark(reply)).toBe(bm(7));
	});

	it("sends the bookmark from the cookie with every read, and keeps the greatest that came back", async () => {
		// Answers arrive in any order: the greatest is kept, not the last.
		answer = (request) =>
			new URL(request.url).pathname.endsWith("/progress")
				? { bookmark: bm(9), wait: 5 }
				: { bookmark: bm(7), wait: 15 };
		const { response } = userPage({ [SESSION]: "s", [COOKIE]: bm(3) }, true, () =>
			Promise.all([listEnrollments("usr_1"), progressByActivity("enr_1")]),
		);
		const reply = await response;
		expect(sent.map((request) => request.bookmark)).toEqual([bm(3), bm(3)]);
		expect(keptBookmark(reply)).toBe(bm(9));
		expect(reply.headers.get("Cache-Control")).toBe("private, no-store");
	});

	it("keeps the cookie HttpOnly, Secure, SameSite=Lax, host-only, holding only the bookmark", async () => {
		answer = () => ({ bookmark: bm(4) });
		const reply = await userPage({ [SESSION]: "s" }, true, () => listEnrollments("usr_1")).response;
		const [cookie] = reply.headers.getSetCookie();
		expect(cookie).toBe(
			`__Host-site_bookmark=${bm(4)}; Max-Age=86400; Path=/; HttpOnly; Secure; SameSite=Lax`,
		);
		expect(bookmarkCookieName(new URL("http://localhost:4321/"), "user")).toBe("site_bookmark");
	});

	it("sets no cookie when the bookmark did not move", async () => {
		answer = () => ({ bookmark: bm(3) });
		const reply = await userPage({ [SESSION]: "s", [COOKIE]: bm(3) }, true, () =>
			listEnrollments("usr_1"),
		).response;
		expect(reply.headers.getSetCookie()).toEqual([]);
	});

	it("does not send it with a write, which Monopane answers from the primary anyway", async () => {
		let created: Promise<unknown> | undefined;
		answer = (request) => {
			if (request.method === "GET") return { bookmark: bm(5) };
			created = request.clone().json();
			return {
				bookmark: bm(8),
				body: { id: "prg_1", activityId: "act_1", status: "completed" },
			};
		};
		const reply = await userPage({ [SESSION]: "s", [COOKIE]: bm(5) }, true, () =>
			completeActivity("enr_1", "act_1"),
		).response;
		// One round: the record is created done, the list read only on a 409.
		expect(sent.map((request) => [request.method, request.bookmark])).toEqual([["POST", null]]);
		expect(await created).toEqual({ activityId: "act_1", status: "completed" });
		expect(keptBookmark(reply)).toBe(bm(8));
	});

	it("sends the bookmark of a write with a read later in the same request", async () => {
		answer = (request) =>
			request.method === "GET"
				? { bookmark: bm(5) }
				: { bookmark: bm(8), body: { id: "prg_1", activityId: "act_1", status: "in_progress" } };
		await userPage({ [SESSION]: "s", [COOKIE]: bm(5) }, true, async () => {
			await completeActivity("enr_1", "act_1");
			return progressByActivity("enr_1");
		}).response;
		expect(sent.at(-1)?.method).toBe("GET");
		expect(sent.at(-1)?.bookmark).toBe(bm(8));
	});

	it("shows a change made on one copy of the site on the next page, served by another", async () => {
		// The change: Monopane answers the write with a bookmark that covers it.
		answer = (request) =>
			request.method === "GET"
				? {}
				: { bookmark: bm(12), body: { id: "prg_1", activityId: "act_1", status: "completed" } };
		const write = await userPage({ [SESSION]: "s" }, true, () => completeActivity("enr_1", "act_1"))
			.response;
		const cookie = keptBookmark(write);
		expect(cookie).toBe(bm(12));

		// The reload, on a fresh copy of the site: nothing is remembered but the cookie.
		vi.resetModules();
		const fresh = await import("../../src/lib/monopane");
		const freshBookmark = await import("../../src/lib/bookmark");
		const sdk = await import("@monopane/sdk");
		fresh.configure({ ...config });
		sdk.client.setConfig({ fetch: standIn });
		sent = [];
		const { cookies } = jar({ [SESSION]: "s", [COOKIE]: cookie as string });
		await freshBookmark.carryBookmark(
			{ cookies, url: HTTPS, who: "user", session: SESSION, signedIn: true },
			async () => {
				await fresh.progressByActivity("enr_1");
				return new Response("");
			},
		);
		expect(sent).toEqual([
			{ method: "GET", path: "/projects/prj_test/enrollments/enr_1/progress", bookmark: bm(12) },
		]);
	});

	it("never sees another visitor's bookmark, though both are served at once", async () => {
		const answers = new Map([
			[bm(1), bm(2)],
			[bm(10), bm(11)],
		]);
		answer = (request) => {
			const mine = request.headers.get("X-Bookmark") ?? "";
			return { bookmark: answers.get(mine), wait: mine === bm(1) ? 20 : 2 };
		};
		const pages = (bookmark: string) =>
			userPage({ [SESSION]: "s", [COOKIE]: bookmark }, true, async () => {
				for (let i = 0; i < 3; i++) await listEnrollments("usr_1");
			}).response;
		const [ada, ben] = await Promise.all([pages(bm(1)), pages(bm(10))]);
		// Later reads carry what an earlier answer of the same request said (bm(2), bm(11)).
		const sentBy = (...marks: string[]) =>
			sent.filter((request) => marks.includes(request.bookmark ?? ""));
		expect(sentBy(bm(1), bm(2))).toHaveLength(3);
		expect(sentBy(bm(10), bm(11))).toHaveLength(3);
		expect(sent).toHaveLength(6);
		expect(keptBookmark(ada)).toBe(bm(2));
		expect(keptBookmark(ben)).toBe(bm(11));
	});

	it("reads course content, kept for every visitor, without a bookmark", async () => {
		answer = () => ({ bookmark: bm(6) });
		await userPage({ [SESSION]: "s", [COOKIE]: bm(5) }, true, () => listPublishedCourses())
			.response;
		expect(sent.map((request) => request.bookmark)).toEqual([null]);
	});

	it("ignores a cookie that is not a bookmark, and replaces it", async () => {
		answer = () => ({ bookmark: bm(4) });
		for (const bad of ["", "nonsense", `${bm(3)}x`, "0000-1111"]) {
			sent = [];
			const reply = await userPage({ [SESSION]: "s", [COOKIE]: bad }, true, () =>
				listEnrollments("usr_1"),
			).response;
			expect(sent.map((request) => request.bookmark)).toEqual([null]);
			expect(keptBookmark(reply)).toBe(bm(4));
		}
	});

	it("drops a bookmark Monopane could not use, rather than send it for ever", async () => {
		// Too old: Monopane answered from the primary, with a bookmark behind the one sent.
		answer = () => ({ bookmark: bm(2) });
		const reply = await userPage({ [SESSION]: "s", [COOKIE]: bm(9) }, true, () =>
			listEnrollments("usr_1"),
		).response;
		expect(keptBookmark(reply)).toBe(bm(2));
	});

	it("keeps the bookmark of signing in, and none on signing out", async () => {
		answer = () => ({ bookmark: bm(3) });
		const signingIn = jar({});
		const signedIn = await carryBookmark(
			{ cookies: signingIn.cookies, url: HTTPS, who: "user", session: SESSION, signedIn: false },
			async () => {
				await listEnrollments("usr_1");
				signingIn.values.set(SESSION, "new");
				return new Response("");
			},
		);
		expect(keptBookmark(signedIn)).toBe(bm(3));

		const signingOut = jar({ [SESSION]: "s", [COOKIE]: bm(1) });
		const signedOut = await carryBookmark(
			{ cookies: signingOut.cookies, url: HTTPS, who: "user", session: SESSION, signedIn: true },
			async () => {
				await listEnrollments("usr_1");
				signingOut.values.delete(SESSION);
				return new Response("");
			},
		);
		expect(signedOut.headers.getSetCookie()).toEqual([]);
	});
});

describe("a signed-out page", () => {
	it("sends no bookmark, sets no cookie and stays shareable", async () => {
		answer = () => ({ bookmark: bm(5) });
		// A cookie left from before (an expired session) is not used either.
		const { response } = userPage({ [SESSION]: "expired", [COOKIE]: bm(4) }, false, () =>
			listEnrollments("usr_1"),
		);
		const reply = withPageCaching(await response, {
			method: "GET",
			pathname: "/",
			status: 200,
			signedIn: false,
			setsCookie: false,
			languages: false,
		});
		expect(sent.map((request) => request.bookmark)).toEqual([null]);
		expect(reply.headers.getSetCookie()).toEqual([]);
		expect(reply.headers.get("Cache-Control")).toBe(PUBLIC_PAGE);
	});
});

describe("the admin area", () => {
	const ADMIN = new URL("https://academy.example.com/admin/courses");
	const ADMIN_COOKIE = bookmarkCookieName(ADMIN, "admin");

	it("carries the admin's own bookmark, in a cookie of its own", async () => {
		expect(ADMIN_COOKIE).toBe("__Host-admin_bookmark");
		answer = (request) => ({ bookmark: request.method === "GET" ? bm(6) : bm(7) });
		const { cookies } = jar({ "__Host-admin": "sealed", [ADMIN_COOKIE]: bm(5), [COOKIE]: bm(1) });
		const api = adminApi(config, { token: "tok", expires: Date.now() + 60_000 });
		const reply = await carryBookmark(
			{ cookies, url: ADMIN, who: "admin", session: "__Host-admin", signedIn: true },
			async () => {
				await api.get("/courses");
				await api.send("PATCH", "/courses/crs_1", { title: "New" });
				await api.all("/courses");
				return new Response("");
			},
		);
		expect(sent.map((request) => [request.method, request.bookmark])).toEqual([
			["GET", bm(5)],
			["PATCH", null],
			["GET", bm(7)],
		]);
		expect(keptBookmark(reply, ADMIN_COOKIE)).toBe(bm(7));
		expect(keptBookmark(reply, COOKIE)).toBeNull();
	});
});
