import { expect, test } from "@playwright/test";

/**
 * The catalogue for agents, as the running site serves it: `/catalog.json`
 * and `/llms.txt` list the seeded academy's published courses and path, never
 * a draft, and may be kept a few seconds by a shared cache like the
 * catalogue page (src/lib/caching.ts).
 */

const SHAREABLE = "public, max-age=10, s-maxage=10";

test("serves /catalog.json with published courses and paths only", async ({ request, baseURL }) => {
	const response = await request.get("/catalog.json");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toContain("application/json");
	expect(response.headers()["cache-control"]).toBe(SHAREABLE);
	expect(response.headers()["set-cookie"]).toBeUndefined();

	const catalog = await response.json();
	expect(catalog.version).toBe(1);
	expect(catalog.url).toBe(`${baseURL}/`);
	const slugs = catalog.courses.map((course: { slug: string }) => course.slug);
	expect(slugs).toContain("academy-tour");
	expect(slugs).toContain("taking-a-path");
	expect(slugs).not.toContain("unpublished-course");
	const tour = catalog.courses.find((course: { slug: string }) => course.slug === "academy-tour");
	expect(tour.url).toBe(`${baseURL}/courses/academy-tour`);
	expect(["open", "paid"]).toContain(tour.access);

	const path = catalog.paths.find((entry: { slug: string }) => entry.slug === "academy-basics");
	expect(path.url).toBe(`${baseURL}/paths/academy-basics`);
	expect(path.courses.length).toBeGreaterThan(0);

	// Every address it gives is a page of this site that answers.
	const page = await request.get(tour.url);
	expect(page.status()).toBe(200);
});

test("serves /llms.txt from the same list", async ({ request, baseURL }) => {
	const response = await request.get("/llms.txt");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toContain("text/plain");
	expect(response.headers()["cache-control"]).toBe(SHAREABLE);

	const text = await response.text();
	expect(text).toMatch(/^# .+\n\n> .+/);
	expect(text).toContain(`${baseURL}/catalog.json`);
	expect(text).toContain(`(${baseURL}/courses/academy-tour)`);
	expect(text).toContain("## Learning paths");
	expect(text).not.toContain("unpublished-course");
});
