/**
 * The academy's catalogue for agents: `/catalog.json` and `/llms.txt`.
 *
 * A person's AI agent (or a search tool) reads one of these to find out what
 * the academy teaches and to recommend a course, without scraping the pages.
 * Both list published courses and learning paths only, read with the site's
 * own API key like the catalogue page, and say nothing about anyone: the same
 * file for every visitor, kept for a few seconds like the catalogue page
 * (lib/caching.ts). `/search.json?q=` answers a search in the same shapes,
 * best first, for an agent that would rather not read the whole list.
 */
import type { Course } from "@monopane/sdk";
import { formatMinutes } from "./format";
import { ENGLISH, pageLanguage } from "./i18n";
import { courseLanguages } from "./metadata";
import type { Path, SearchHit } from "./monopane";

/** The catalogue is for agents, in English, whatever the page's language; each course's text as written. */
const ENGLISH_WORDS = pageLanguage(ENGLISH).t;

export const CATALOG_VERSION = 1;

export interface CatalogCourse {
	id: string;
	slug: string;
	title: string;
	description: string | null;
	url: string;
	tags: string[];
	estimatedMinutes: number | null;
	/**
	 * `open`, or `paid`: bought on the course's page, or with a paid path it
	 * is in, before it can be taken.
	 */
	access: "open" | "paid";
	/**
	 * The courses to complete before enrolling in this one, in order, by
	 * slug. Empty when there are none.
	 */
	prerequisites: string[];
	imageUrl: string | null;
	/**
	 * The languages it can be read in, as BCP 47 tags: the one it is written
	 * in first, then each it is translated into. Empty when it does not say.
	 */
	languages: string[];
	/** How hard, the language it is written in and who it is for, when the course says so. */
	level?: string;
	language?: string;
	audience?: string;
}

export interface CatalogPath {
	id: string;
	slug: string;
	title: string;
	description: string | null;
	url: string;
	/** The path's published courses, in order, by slug. */
	courses: string[];
	/** `open`, or `paid`: bought on the path's page, its courses with it. */
	access: "open" | "paid";
}

export interface Catalog {
	version: number;
	name: string;
	description: string;
	url: string;
	/** Where the same catalogue is, as text for a language model. */
	llms: string;
	/**
	 * Where to search it: the address with `{query}` in place of the words,
	 * answered in the same shapes, best first (`SearchResults`).
	 */
	search: string;
	courses: CatalogCourse[];
	paths: CatalogPath[];
	/**
	 * The academy's connector for its users: an MCP server a person's agent
	 * uses, with a key the person makes on `keys` once signed in, to be taught
	 * the courses here (lib/agent.ts).
	 */
	connector?: CatalogConnector;
}

export interface CatalogConnector {
	/** The MCP server's address (streamable HTTP). */
	url: string;
	/** Sent as `Authorization: Bearer <key>`. */
	auth: "bearer";
	/**
	 * What the connector accepts: `bearer`, and `oauth` when Monopane serves
	 * this site (the connector is at `/mcp` here): an agent that takes the
	 * address signs in on this academy at `/connect`, no key.
	 */
	authMethods: ("oauth" | "bearer")[];
	/** The page where a signed-in person makes the key for it. */
	keys: string;
}

/** A course's prerequisites as Monopane gives them: IDs, in order. */
function prerequisiteIds(course: Course): string[] {
	const ids = (course as unknown as Record<string, unknown>).prerequisites;
	return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
}

/** A metadata field a course may carry, when the API it was read from has it. */
function optionalText(course: Course, field: string): string | undefined {
	const value = (course as unknown as Record<string, unknown>)[field];
	return typeof value === "string" && value.trim() ? value : undefined;
}

/** Whether Monopane serves this site, so its connector's address signs people in here. */
const signsIn = (origin: string, connectorUrl: string) => connectorUrl === `${origin}/mcp`;

export function buildCatalog(input: {
	name: string;
	description: string;
	/** The site's own address, such as `https://academy.example.com`. */
	origin: string;
	courses: Course[];
	paths: Path[];
	/** Whether a course or path has a price (lib/monopane.ts, isPaid). */
	isPaid: (item: Course | Path) => boolean;
	/** The connector for users, and the page that gives out its keys. */
	connector?: { url: string; keys: string };
}): Catalog {
	const origin = input.origin.replace(/\/+$/, "");
	const published = input.courses.filter((course) => course.status === "published");
	const slugs = new Map(published.map((course) => [course.id, course.slug]));
	return {
		version: CATALOG_VERSION,
		name: input.name,
		description: input.description,
		url: `${origin}/`,
		llms: `${origin}/llms.txt`,
		search: `${origin}/search.json?q={query}`,
		courses: published.map((course) => {
			const entry: CatalogCourse = {
				id: course.id,
				slug: course.slug,
				title: course.title,
				description: course.description ?? null,
				url: `${origin}/courses/${course.slug}`,
				tags: course.tags ?? [],
				estimatedMinutes: course.estimatedMinutes ?? null,
				access: input.isPaid(course) ? "paid" : "open",
				// Only published ones: a course that is not holds nobody back.
				prerequisites: prerequisiteIds(course)
					.map((id) => slugs.get(id))
					.filter((slug): slug is string => slug !== undefined),
				imageUrl: course.imageUrl ?? null,
				languages: courseLanguages(course),
			};
			for (const field of ["level", "language", "audience"] as const) {
				const value = optionalText(course, field);
				if (value) entry[field] = value;
			}
			return entry;
		}),
		paths: input.paths
			.filter((path) => path.status === "published")
			.map((path) => ({
				id: path.id,
				slug: path.slug,
				title: path.title,
				description: path.description ?? null,
				url: `${origin}/paths/${path.slug}`,
				courses: [...path.courses]
					.sort((a, b) => a.position - b.position)
					.map((entry) => slugs.get(entry.courseId))
					.filter((slug): slug is string => slug !== undefined),
				access: input.isPaid(path) ? "paid" : "open",
			})),
		...(input.connector
			? {
					connector: {
						url: input.connector.url,
						auth: "bearer" as const,
						authMethods: signsIn(origin, input.connector.url)
							? (["oauth", "bearer"] as const)
							: (["bearer"] as const),
						keys: input.connector.keys,
					},
				}
			: {}),
	};
}

/** A lesson where a course matched a search, with the words around the match. */
export interface CatalogMatch {
	title: string;
	/** Plain text; null for a paid course's lessons, which are never quoted. */
	excerpt: string | null;
}

/** `/search.json`: what a search found, best first, in the catalogue's shapes. */
export interface SearchResults {
	version: number;
	query: string;
	/** The academy's catalogue, whole. */
	catalog: string;
	/** Each with the lessons where it matched, if it matched in its lessons. */
	courses: (CatalogCourse & { matches: CatalogMatch[] })[];
	paths: CatalogPath[];
}

/** The search's hits as catalogue entries, in its order; a hit the catalogue lacks is left out. */
export function searchResults(catalog: Catalog, query: string, hits: SearchHit[]): SearchResults {
	const courses = new Map(catalog.courses.map((course) => [course.id, course]));
	const paths = new Map(catalog.paths.map((path) => [path.id, path]));
	return {
		version: CATALOG_VERSION,
		query,
		catalog: `${catalog.url}catalog.json`,
		courses: hits.flatMap((hit) => {
			const course = hit.kind === "course" ? courses.get(hit.id) : undefined;
			return course
				? [
						{
							...course,
							matches: hit.lessons.map((lesson) => ({
								title: lesson.title,
								excerpt: lesson.excerpt,
							})),
						},
					]
				: [];
		}),
		paths: hits.flatMap((hit) => {
			const path = hit.kind === "path" ? paths.get(hit.id) : undefined;
			return path ? [path] : [];
		}),
	};
}

/** Text on one line, for a Markdown list item. */
function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim();
}

/** Square brackets would end a Markdown link's text. */
function linkText(text: string): string {
	return oneLine(text).replace(/[[\]]/g, "");
}

/** The catalogue as an llms.txt file (llmstxt.org): a title, a summary and a list per section. */
export function catalogText(catalog: Catalog): string {
	const lines = [`# ${oneLine(catalog.name)}`, "", `> ${oneLine(catalog.description)}`, ""];
	lines.push(
		`The courses and learning paths published here. The same list as JSON: ${catalog.url}catalog.json`,
		"",
		`To search them instead, best first, in the same shapes: ${catalog.search}`,
		"",
		"## Courses",
		"",
	);
	if (catalog.courses.length === 0) lines.push("No course is published yet.");
	for (const course of catalog.courses) {
		const facts = [
			course.level,
			course.estimatedMinutes ? formatMinutes(course.estimatedMinutes, ENGLISH_WORDS) : null,
			course.languages.length > 0 ? `in ${course.languages.join(", ")}` : null,
			course.access === "paid" ? "paid" : null,
			course.tags.length > 0 ? `topics: ${course.tags.join(", ")}` : null,
			course.prerequisites.length > 0 ? `after: ${course.prerequisites.join(", ")}` : null,
		].filter((fact): fact is string => Boolean(fact));
		const about = [course.description ? oneLine(course.description) : null, facts.join("; ")]
			.filter(Boolean)
			.join(" ");
		lines.push(`- [${linkText(course.title)}](${course.url})${about ? `: ${about}` : ""}`);
	}
	if (catalog.paths.length > 0) {
		lines.push("", "## Learning paths", "");
		for (const path of catalog.paths) {
			const about = [
				path.description ? oneLine(path.description) : null,
				path.courses.length > 0 ? `Courses, in order: ${path.courses.join(", ")}.` : null,
				path.access === "paid" ? "Paid: its courses come with it." : null,
			]
				.filter(Boolean)
				.join(" ");
			lines.push(`- [${linkText(path.title)}](${path.url})${about ? `: ${about}` : ""}`);
		}
	}
	if (catalog.connector) {
		lines.push(
			"",
			"## Learn with your agent",
			"",
			`- [MCP connector](${catalog.connector.url}): an MCP server (streamable HTTP) that finds the courses here, teaches them lesson by lesson, takes the quizzes and records progress. ${catalog.connector.authMethods.includes("oauth") ? "An agent that takes a connector's address signs the person in on this academy (`/connect`) and needs no key; for an agent that takes a header, it takes" : "It takes"} the person's own key, sent as \`Authorization: Bearer <key>\`, which they make once signed in at ${catalog.connector.keys}`,
		);
	}
	return `${lines.join("\n")}\n`;
}
