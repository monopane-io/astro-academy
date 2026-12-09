import type { Course } from "@monopane/sdk";
import { describe, expect, it } from "vitest";
import { isShareablePage } from "../../src/lib/caching";
import { CATALOG_VERSION, buildCatalog, catalogText, searchResults } from "../../src/lib/catalog";
import type { Path } from "../../src/lib/monopane";

function course(fields: Partial<Course> & Record<string, unknown>): Course {
	return {
		id: "crs_1",
		projectId: "prj_1",
		title: "Course",
		slug: "course",
		tags: [],
		estimatedMinutes: null,
		imageUrl: null,
		achievement: null,
		status: "published",
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...fields,
	} as unknown as Course;
}

const courses = [
	course({
		id: "crs_a",
		slug: "intro",
		title: "Intro [basics]",
		description: "Start\nhere.",
		tags: ["setup"],
		estimatedMinutes: 90,
		level: "beginner",
		language: "en",
		languages: ["en", "fr"],
	}),
	course({
		id: "crs_b",
		slug: "advanced",
		title: "Advanced",
		access: "paid",
		prerequisites: ["crs_a", "crs_c"],
	}),
	course({ id: "crs_c", slug: "draft", title: "Draft", status: "draft" }),
];

const paths: Path[] = [
	{
		id: "pth_1",
		title: "Basics",
		slug: "basics",
		imageUrl: null,
		status: "published",
		sequential: true,
		courses: [
			{ courseId: "crs_b", position: 1, required: true },
			{ courseId: "crs_a", position: 0, required: true },
			{ courseId: "crs_c", position: 2, required: true },
		],
	},
	{
		id: "pth_2",
		title: "Hidden",
		slug: "hidden",
		imageUrl: null,
		status: "draft",
		sequential: false,
		courses: [],
	},
];

const catalog = buildCatalog({
	name: "Acme Academy",
	description: "Learn Acme.",
	origin: "https://learn.example.com/",
	courses,
	paths,
	isPaid: (c) => (c as { access?: string }).access === "paid",
});

describe("the catalogue for agents", () => {
	it("lists published courses and paths only, with their addresses", () => {
		expect(catalog.url).toBe("https://learn.example.com/");
		expect(catalog.llms).toBe("https://learn.example.com/llms.txt");
		// Where to search it, a field added within version 1.
		expect(catalog.search).toBe("https://learn.example.com/search.json?q={query}");
		expect(CATALOG_VERSION).toBe(1);
		expect(catalog.courses.map((c) => c.slug)).toEqual(["intro", "advanced"]);
		expect(catalog.courses[0]).toMatchObject({
			url: "https://learn.example.com/courses/intro",
			access: "open",
			estimatedMinutes: 90,
			level: "beginner",
			language: "en",
			// Each language it can be read in: its own, then its published translations.
			languages: ["en", "fr"],
		});
		expect(catalog.courses[1]?.access).toBe("paid");
		expect(catalog.courses[1]?.languages).toEqual([]);
		// The courses before it, by slug, in order: never one that is not published.
		expect(catalog.courses[0]?.prerequisites).toEqual([]);
		expect(catalog.courses[1]?.prerequisites).toEqual(["intro"]);
		expect(catalog.courses[1]).not.toHaveProperty("level");
		expect(catalog.paths).toHaveLength(1);
		// In order, and without a course that is not published.
		expect(catalog.paths[0]?.courses).toEqual(["intro", "advanced"]);
		expect(catalog.paths[0]?.access).toBe("open");
	});

	it("says a path sold as one is paid, its courses with it", () => {
		const sold = buildCatalog({
			name: "Acme Academy",
			description: "Learn Acme.",
			origin: "https://learn.example.com/",
			courses,
			paths: [{ ...paths[0], access: "paid" } as Path],
			isPaid: (c) => (c as { access?: string }).access === "paid",
		});
		expect(sold.paths[0]?.access).toBe("paid");
		expect(catalogText(sold)).toContain("Paid: its courses come with it.");
	});

	it("is an llms.txt file: a title, a summary and a list of links", () => {
		const text = catalogText(catalog);
		expect(text.startsWith("# Acme Academy\n\n> Learn Acme.\n")).toBe(true);
		expect(text).toContain("https://learn.example.com/catalog.json");
		expect(text).toContain(
			"To search them instead, best first, in the same shapes: https://learn.example.com/search.json?q={query}",
		);
		expect(text).toContain(
			"- [Intro basics](https://learn.example.com/courses/intro): Start here. beginner; 1 h 30 min; in en, fr; topics: setup",
		);
		expect(text).toContain(
			"- [Advanced](https://learn.example.com/courses/advanced): paid; after: intro",
		);
		expect(text).toContain("## Learning paths");
		expect(text).toContain("Courses, in order: intro, advanced.");
		expect(text).not.toContain("draft");
	});

	it("says so when nothing is published", () => {
		const empty = buildCatalog({
			name: "A",
			description: "B",
			origin: "https://a.example",
			courses: [],
			paths: [],
			isPaid: () => false,
		});
		expect(catalogText(empty)).toContain("No course is published yet.");
		expect(catalogText(empty)).not.toContain("## Learning paths");
	});

	it("may be kept a few seconds, like the catalogue page", () => {
		expect(isShareablePage("/catalog.json")).toBe(true);
		expect(isShareablePage("/llms.txt")).toBe(true);
		expect(isShareablePage("/search.json")).toBe(true);
		expect(isShareablePage("/catalog.json/x")).toBe(false);
	});
});

describe("a search for agents (/search.json)", () => {
	it("answers the search's courses and paths in the catalogue's shapes, in its order", () => {
		const found = searchResults(catalog, "start", [
			{
				kind: "course",
				id: "crs_b",
				slug: "advanced",
				title: "Advanced",
				excerpt: null,
				lessons: [{ id: "lsn_1", title: "Secrets", excerpt: null }],
			},
			{ kind: "path", id: "pth_1", slug: "basics", title: "Basics", excerpt: null, lessons: [] },
			{
				kind: "course",
				id: "crs_a",
				slug: "intro",
				title: "Intro",
				excerpt: "Start here.",
				lessons: [],
			},
			// Not in the catalogue (a draft, or a path that is off): left out.
			{ kind: "course", id: "crs_c", slug: "draft", title: "Draft", excerpt: null, lessons: [] },
		]);
		expect(found.version).toBe(1);
		expect(found.query).toBe("start");
		expect(found.catalog).toBe("https://learn.example.com/catalog.json");
		expect(found.courses.map((c) => c.slug)).toEqual(["advanced", "intro"]);
		expect(found.courses[0]).toMatchObject({
			url: "https://learn.example.com/courses/advanced",
			access: "paid",
			matches: [{ title: "Secrets", excerpt: null }],
		});
		expect(found.courses[1]?.matches).toEqual([]);
		expect(found.paths).toEqual([catalog.paths[0]]);
	});
});
