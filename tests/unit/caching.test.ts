import { describe, expect, it } from "vitest";
import {
	PRIVATE_PAGE,
	PUBLIC_PAGE,
	type PageReply,
	isShareablePage,
	pageCacheControl,
	withPageCaching,
} from "../../src/lib/caching";

const signedOut: PageReply = {
	method: "GET",
	pathname: "/courses/academy-tour",
	status: 200,
	signedIn: false,
	setsCookie: false,
	languages: false,
};

describe("page caching", () => {
	it("lets a signed-out visitor's catalogue, course and path pages be kept a few seconds", () => {
		for (const pathname of [
			"/",
			"/courses/academy-tour",
			"/paths/academy-basics",
			"/card.png",
			"/courses/academy-tour/card.png",
			"/paths/academy-basics/card.png",
		]) {
			expect(pageCacheControl({ ...signedOut, pathname }), pathname).toBe(PUBLIC_PAGE);
		}
		expect(PUBLIC_PAGE).toBe("public, max-age=10, s-maxage=10");
	});

	it("never keeps a page for someone signed in", () => {
		expect(pageCacheControl({ ...signedOut, signedIn: true })).toBe("private, no-store");
		expect(pageCacheControl({ ...signedOut, pathname: "/", signedIn: true })).toBe(PRIVATE_PAGE);
	});

	it("never keeps any other page, a form's reply, an error or a reply that sets a cookie", () => {
		for (const pathname of [
			"/my-learning",
			"/sign-in",
			"/courses/academy-tour/lsn_1",
			"/courses/academy-tour/complete",
			"/paths/academy-basics/complete",
			"/credentials/abc",
			"/design",
		]) {
			expect(isShareablePage(pathname), pathname).toBe(false);
			expect(pageCacheControl({ ...signedOut, pathname }), pathname).toBe(PRIVATE_PAGE);
		}
		expect(pageCacheControl({ ...signedOut, method: "POST" })).toBe(PRIVATE_PAGE);
		expect(pageCacheControl({ ...signedOut, status: 404 })).toBe(PRIVATE_PAGE);
		expect(pageCacheControl({ ...signedOut, status: 303 })).toBe(PRIVATE_PAGE);
		expect(pageCacheControl({ ...signedOut, setsCookie: true })).toBe(PRIVATE_PAGE);
	});

	it("varies a shareable reply on Cookie, so signing in or out, or choosing a language, asks again", () => {
		const reply = withPageCaching(new Response("<p>hi</p>"), signedOut);
		expect(reply.headers.get("Cache-Control")).toBe(PUBLIC_PAGE);
		expect(reply.headers.get("Monopane-CDN-Cache-Control")).toBe(
			"s-maxage=10, stale-while-revalidate=300",
		);
		// One language: Monopane's cache in front of the site keeps it.
		expect(reply.headers.get("Vary")).toBe("Cookie");
	});

	it("varies on Accept-Language too where the academy offers several languages, but not the catalogue for agents", () => {
		const several = { ...signedOut, languages: true };
		expect(withPageCaching(new Response("<p>hi</p>"), several).headers.get("Vary")).toBe(
			"Cookie, Accept-Language",
		);
		for (const pathname of ["/catalog.json", "/llms.txt", "/search.json"]) {
			const reply = withPageCaching(new Response("{}"), { ...several, pathname });
			expect(reply.headers.get("Vary"), pathname).toBe("Cookie");
		}
	});

	it("treats a reply that sets a cookie as private", () => {
		const reply = withPageCaching(new Response("<p>hi</p>"), { ...signedOut, setsCookie: true });
		expect(reply.headers.get("Cache-Control")).toBe(PRIVATE_PAGE);
		expect(reply.headers.get("Vary")).toBeNull();
	});

	it("leaves a page's own Cache-Control alone", () => {
		const reply = withPageCaching(
			new Response("", { headers: { "Cache-Control": "no-cache" } }),
			signedOut,
		);
		expect(reply.headers.get("Cache-Control")).toBe("no-cache");
	});

	it("copies a reply whose headers cannot change", () => {
		const redirect = Response.redirect("https://academy.example.com/", 302);
		const reply = withPageCaching(redirect, { ...signedOut, status: 302 });
		expect(reply.status).toBe(302);
		expect(reply.headers.get("Location")).toBe("https://academy.example.com/");
		expect(reply.headers.get("Cache-Control")).toBe(PRIVATE_PAGE);
	});
});
