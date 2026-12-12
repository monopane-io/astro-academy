import { client } from "@monopane/sdk";
import { beforeEach, describe, expect, it } from "vitest";
import type { Config } from "../../src/lib/config";
import {
	configure,
	forgetContent,
	getOutline,
	getPublishedCourse,
	getPublishedPath,
	listLessonActivities,
	listPublishedCourses,
	listPublishedPaths,
	readIn,
	searchCatalog,
} from "../../src/lib/monopane";

/**
 * A course in several languages: the user pages read content in the
 * visitor's language (`readIn`, set by the middleware), the catalogue for
 * agents in each course's own words, and never with `drafts`: the site's key
 * shows published languages only. Each language is kept apart.
 */

const config = {
	apiKey: "mpk_live_reading",
	projectId: "prj_reading",
	environment: "production",
	apiUrl: "https://api.example.test",
} as Config;

const asked: URL[] = [];

beforeEach(() => {
	asked.length = 0;
	configure(config);
	forgetContent();
	client.setConfig({
		fetch: async (input: RequestInfo | URL) => {
			const url = new URL(input instanceof Request ? input.url : String(input));
			asked.push(url);
			const language = url.searchParams.get("language");
			const body = {
				data: [{ id: "crs_1", slug: "safety", title: language ?? "own", position: 0 }],
				nextCursor: null,
				hasMore: false,
			};
			return Response.json(body);
		},
	});
});

/** Every content read a user page makes. */
const everyRead = () =>
	Promise.all([
		listPublishedCourses(),
		getPublishedCourse("safety"),
		getOutline("crs_1"),
		listLessonActivities("crs_1", "lsn_1"),
		listPublishedPaths(),
		getPublishedPath("basics"),
		searchCatalog("fire"),
	]);

describe("content read in a language", () => {
	it("asks each read in the visitor's language, and never for drafts", async () => {
		await readIn("fr", everyRead);
		// The course is in the list; the path is not, so it is asked for by its slug.
		expect(asked).toHaveLength(9);
		for (const url of asked) {
			expect(url.searchParams.get("language")).toBe("fr");
			expect(url.searchParams.has("drafts")).toBe(false);
		}
	});

	it("keeps each language's answer apart", async () => {
		expect((await readIn("fr", () => listPublishedCourses()))[0]?.title).toBe("fr");
		expect((await readIn("de", () => listPublishedCourses()))[0]?.title).toBe("de");
		expect((await readIn("fr", () => listPublishedCourses()))[0]?.title).toBe("fr");
		expect(asked).toHaveLength(2);
	});

	it("reads in each course's own words outside the user pages, and for the catalogue", async () => {
		await everyRead();
		await readIn("fr", () => readIn(null, everyRead));
		for (const url of asked) {
			expect(url.searchParams.has("language")).toBe(false);
			expect(url.searchParams.has("drafts")).toBe(false);
		}
	});
});
