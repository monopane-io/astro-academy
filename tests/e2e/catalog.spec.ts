import { expect, test } from "@playwright/test";

/**
 * The catalogue for agents, as the running site serves it: `/catalog.json`
 * and `/llms.txt` list the seeded academy's published courses and path, never
 * a draft, and may be kept a few seconds by a shared cache like the
 * catalogue page (src/lib/caching.ts). And the catalogue's search: the box on
 * the home page and `/search.json`, which find a course by a word that is only
 * in one of its lessons' readings ("book", in the tour's Welcome).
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
	expect(catalog.search).toBe(`${baseURL}/search.json?q={query}`);
	const slugs = catalog.courses.map((course: { slug: string }) => course.slug);
	expect(slugs).toContain("academy-tour");
	expect(slugs).toContain("taking-a-path");
	expect(slugs).not.toContain("unpublished-course");
	const tour = catalog.courses.find((course: { slug: string }) => course.slug === "academy-tour");
	expect(tour.url).toBe(`${baseURL}/courses/academy-tour`);
	expect(["open", "paid"]).toContain(tour.access);
	// The courses before each, by slug: none in the seeded academy's tour.
	expect(tour.prerequisites).toEqual([]);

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
	expect(text).toContain(`${baseURL}/search.json?q={query}`);
	expect(text).toContain(`(${baseURL}/courses/academy-tour)`);
	expect(text).toContain("## Learning paths");
	expect(text).not.toContain("unpublished-course");
});

test("searches the catalogue by a word in a lesson, keeps a topic, and clears", async ({
	page,
}) => {
	await page.goto("/");
	const search = page.getByRole("search");
	await search.getByRole("searchbox", { name: "Search courses" }).fill("book");
	await search.getByRole("button", { name: "Search" }).click();
	await expect(page).toHaveURL(/\?q=book$/);
	await expect(page.getByRole("heading", { level: 2 })).toHaveText("Results for “book”");
	await expect(page.getByRole("status")).toHaveText("1 course found");
	const tiles = page.locator("[data-course-tile]");
	await expect(tiles).toHaveCount(1);
	await expect(tiles.getByRole("link", { name: "A tour of this academy" })).toBeVisible();
	// Where it matched: the lesson, and the words around them.
	const match = tiles.locator("[data-course-match]");
	await expect(match).toContainText("In “Welcome”");
	await expect(match).toContainText("book");
	// Only results: no featured course, no path that does not match.
	await expect(page.locator("[data-paths-list]")).toHaveCount(0);
	await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("book");

	// A topic keeps the search, and the search keeps the topic.
	await page
		.getByRole("navigation", { name: "Filter courses by topic" })
		.getByRole("link", { name: "Getting started" })
		.click();
	await expect(page).toHaveURL(/q=book&tag=Getting(%20|\+)started/);
	await expect(page.getByRole("heading", { level: 2 })).toHaveText(
		"Results for “book” in Getting started",
	);
	await expect(page.locator("[data-course-tile]")).toHaveCount(1);
	await page.getByRole("searchbox", { name: "Search courses" }).fill("credential");
	await page.getByRole("search").getByRole("button", { name: "Search" }).click();
	await expect(page).toHaveURL(/q=credential&tag=Getting(%20|\+)started/);
	await expect(page.locator("[data-course-tile]").first()).toBeVisible();

	// Nothing found under another topic: the empty state, and Clear search keeps the topic.
	await page.goto("/?q=book&tag=Paths");
	await expect(page.getByRole("status")).toHaveText("Nothing found");
	await expect(page.locator("[data-search-empty]")).toContainText("Nothing matches “book”");
	await expect(page.locator("[data-search-empty]")).toContainText("Try fewer words");
	await page.getByRole("link", { name: "Clear search" }).click();
	await expect(page).toHaveURL(/\/\?tag=Paths$/);
	await expect(page.getByRole("heading", { level: 2 })).toHaveText("Courses: Paths");
	await expect(page.getByRole("searchbox", { name: "Search courses" })).toHaveValue("");
});

test("finds a learning path by its words, and never a draft", async ({ page }) => {
	await page.goto("/?q=basics");
	await expect(page.locator("[data-paths-list]")).toContainText("Academy basics");
	// "leaves" is only in a draft lesson's reading.
	await page.goto("/?q=leaves");
	await expect(page.locator("[data-search-empty]")).toBeVisible();
});

test("serves /search.json in the catalogue's shapes, shareable", async ({ request, baseURL }) => {
	const response = await request.get("/search.json?q=book");
	expect(response.status()).toBe(200);
	expect(response.headers()["content-type"]).toContain("application/json");
	expect(response.headers()["cache-control"]).toBe(SHAREABLE);
	const found = await response.json();
	expect(found.query).toBe("book");
	expect(found.catalog).toBe(`${baseURL}/catalog.json`);
	expect(found.courses.map((course: { slug: string }) => course.slug)).toEqual(["academy-tour"]);
	expect(found.courses[0]).toMatchObject({
		url: `${baseURL}/courses/academy-tour`,
		matches: [{ title: "Welcome" }],
	});
	expect(found.courses[0].matches[0].excerpt).toContain("book");
	expect((await request.get("/search.json")).status()).toBe(400);
	const refused = await request.get("/search.json");
	expect(refused.headers()["cache-control"]).not.toBe(SHAREABLE);
});
