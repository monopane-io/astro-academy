import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { ENGLISH, LANGUAGES, type Plural } from "../../src/lib/i18n";

/**
 * The user pages' words are all in src/messages (src/lib/i18n.ts): every
 * language has every key of English's, counted where English's is, with the
 * same placeholders; no user page has a word of its own outside them; and
 * nothing in src/ is placed by left or right instead of start or end, so a
 * language written right to left mirrors the pages.
 */

const ROOT = resolve(__dirname, "../..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

function files(dir: string): string[] {
	return readdirSync(join(ROOT, dir)).flatMap((name) => {
		const path = `${dir}/${name}`;
		return statSync(join(ROOT, path)).isDirectory() ? files(path) : [path];
	});
}

const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
const texts = (message: string | Plural) =>
	typeof message === "string" ? [message] : Object.values(message);

describe("the languages' messages", () => {
	const english = LANGUAGES[ENGLISH] as Record<string, string | Plural>;

	it("ship English, French, German, Spanish and Brazilian Portuguese, and any language added", () => {
		expect(Object.keys(LANGUAGES)).toEqual(
			expect.arrayContaining(["de", "en", "es", "fr", "pt-BR"]),
		);
	});

	for (const [tag, messages] of Object.entries(LANGUAGES)) {
		if (tag === ENGLISH) continue;
		it(`in ${tag} have every key of English's, and no other, with the same placeholders`, () => {
			const own = messages as Record<string, string | Plural>;
			const missing = Object.keys(english).filter((key) => !(key in own));
			const extra = Object.keys(own).filter((key) => !(key in english));
			expect({ missing, extra }).toEqual({ missing: [], extra: [] });
			const differ: string[] = [];
			for (const [key, message] of Object.entries(english)) {
				const theirs = own[key];
				if (theirs === undefined) continue;
				if (typeof theirs !== typeof message || (typeof theirs === "object" && !theirs.other)) {
					differ.push(`${key}: counted in one language and not the other`);
					continue;
				}
				const wanted = placeholders(texts(message).join(" ")).filter(
					(n, i, all) => all.indexOf(n) === i,
				);
				for (const text of texts(theirs)) {
					if (!text.trim()) differ.push(`${key}: empty`);
					const found = placeholders(text).filter((n, i, all) => all.indexOf(n) === i);
					// A plural form may leave out {count} ("one lesson"), never add or rename one.
					const unknown = found.filter((name) => !wanted.includes(name));
					const lost = wanted.filter((name) => name !== "count" && !found.includes(name));
					if (unknown.length || lost.length) differ.push(`${key}: ${text}`);
				}
			}
			expect(differ).toEqual([]);
		});
	}

	it("hold no markup: a link in a sentence is a {placeholder} the page fills", () => {
		const marked = Object.entries(LANGUAGES).flatMap(([tag, messages]) =>
			Object.entries(messages as Record<string, string | Plural>)
				.filter(([, message]) => texts(message).some((text) => /<[a-z/]/i.test(text)))
				.map(([key]) => `${tag} ${key}`),
		);
		expect(marked).toEqual([]);
	});
});

// --- No word of a user page outside the messages -------------------------------

/** Files a user page is drawn from: every page but the admin area's and /design, its layouts, and the components they use. */
function userPageFiles(): string[] {
	const starts = [
		...files("src/pages").filter(
			(file) =>
				file.endsWith(".astro") &&
				!file.startsWith("src/pages/admin/") &&
				file !== "src/pages/design.astro",
		),
		"src/layouts/Base.astro",
		"src/layouts/Lesson.astro",
		"src/layouts/Auth.astro",
	];
	const seen = new Set<string>();
	const queue = [...starts];
	while (queue.length > 0) {
		const file = queue.pop() as string;
		if (seen.has(file)) continue;
		seen.add(file);
		for (const [, target] of read(file).matchAll(/from "(\.[^"]+\.astro)"/g)) {
			queue.push(relative(ROOT, resolve(ROOT, dirname(file), target as string)));
		}
	}
	return [...seen].sort();
}

/** Past a string, template literal or comment of JavaScript starting at `i`. */
function pastJs(src: string, i: number): number {
	const c = src[i];
	if (src.startsWith("//", i))
		return src.indexOf("\n", i) === -1 ? src.length : src.indexOf("\n", i);
	if (src.startsWith("/*", i)) return src.indexOf("*/", i) + 2;
	let j = i + 1;
	while (j < src.length && src[j] !== c) j += src[j] === "\\" ? 2 : 1;
	return j + 1;
}

/** Past the tag starting at `<` at `i`: its end, name, kind and literal attributes. */
function readTag(src: string, i: number) {
	const closing = src[i + 1] === "/";
	const name = /^<\/?([\w:.-]*)/.exec(src.slice(i))?.[1] ?? "";
	let j = i + 1;
	let depth = 0;
	let tag = "";
	while (j < src.length) {
		const c = src[j] as string;
		if (depth > 0 && (c === '"' || c === "'" || c === "`")) {
			j = pastJs(src, j);
			continue;
		}
		if (depth === 0 && (c === '"' || c === "'")) {
			const end = src.indexOf(c, j + 1);
			tag += src.slice(j, end + 1);
			j = end + 1;
			continue;
		}
		if (c === "{") depth++;
		else if (c === "}") depth--;
		else if (c === ">" && depth === 0) break;
		if (depth === 0 && c !== "}") tag += c;
		j++;
	}
	const attributes = [...tag.matchAll(/\s([\w:-]+)="([^"]*)"/g)].map(
		(m) => [m[1], m[2]] as [string, string],
	);
	return { end: j + 1, name, closing, selfClosing: tag.trimEnd().endsWith("/"), attributes };
}

const VOID = new Set([
	"area",
	"base",
	"br",
	"col",
	"embed",
	"hr",
	"img",
	"input",
	"link",
	"meta",
	"source",
	"track",
	"wbr",
]);

/**
 * The text and literal attributes of an Astro file's markup, the markup inside
 * its `{expressions}` included; no frontmatter, script, style or comment.
 * Text either side of an expression keeps a `{}` in its place.
 */
function markupOf(source: string): { texts: string[]; attributes: [string, string][] } {
	const src = source.replace(/^---\n[\s\S]*?\n---\n/, "");
	type Frame = { kind: "html"; depth: number; top: boolean } | { kind: "js" };
	const stack: Frame[] = [{ kind: "html", depth: 0, top: true }];
	const texts: string[] = [];
	const attributes: [string, string][] = [];
	let text = "";
	const flush = () => {
		if (text.trim()) texts.push(text.replace(/\s+/g, " ").trim());
		text = "";
	};
	let i = 0;
	while (i < src.length) {
		const frame = stack[stack.length - 1] as Frame;
		const c = src[i] as string;
		if (frame.kind === "html") {
			if (c === "{") {
				stack.push({ kind: "js" });
				i++;
			} else if (src.startsWith("<!--", i)) {
				i = src.indexOf("-->", i) + 3;
			} else if (src.startsWith("<!", i)) {
				i = src.indexOf(">", i) + 1;
			} else if (c === "<" && /[\w/>]/.test(src[i + 1] ?? "")) {
				flush();
				const tag = readTag(src, i);
				attributes.push(...tag.attributes);
				i = tag.end;
				if (!tag.closing && !tag.selfClosing && (tag.name === "script" || tag.name === "style")) {
					i = src.indexOf(`</${tag.name}>`, i) + tag.name.length + 3;
					continue;
				}
				if (tag.closing) frame.depth--;
				else if (!tag.selfClosing && !VOID.has(tag.name)) frame.depth++;
				if (!frame.top && frame.depth === 0) stack.pop();
			} else {
				text += c;
				i++;
			}
			continue;
		}
		if (c === '"' || c === "'" || c === "`" || src.startsWith("//", i) || src.startsWith("/*", i)) {
			i = pastJs(src, i);
		} else if (c === "{") {
			stack.push({ kind: "js" });
			i++;
		} else if (c === "}") {
			stack.pop();
			if (stack[stack.length - 1]?.kind === "html") text += "{}";
			i++;
		} else if (
			c === "<" &&
			/[\w>]/.test(src[i + 1] ?? "") &&
			/(^|[(,[{?:&|>]|return)\s*$/.test(src.slice(Math.max(0, i - 12), i))
		) {
			// Markup where an expression may start (after `(`, `&&`, `? `, `=>`...), not a comparison.
			stack.push({ kind: "html", depth: 0, top: false });
		} else {
			i++;
		}
	}
	flush();
	return { texts, attributes };
}

/** Attributes that carry words a reader sees or hears. */
const WORD_ATTRIBUTES = new Set([
	"aria-label",
	"aria-description",
	"aria-roledescription",
	"aria-valuetext",
	"title",
	"alt",
	"placeholder",
	"label",
	"heading",
	"description",
	"text",
	"hint",
	"summary",
	"message",
	"caption",
	"legend",
	"empty",
]);

/**
 * Words a user page may show as they are. Each is `file: text`, with why.
 */
const KNOWN_WORDS = new Set<string>([]);

/** The words of `file`'s markup outside the messages. */
function wordsIn(file: string): string[] {
	const { texts, attributes } = markupOf(read(file));
	const words = [
		...texts,
		...attributes.filter(([name]) => WORD_ATTRIBUTES.has(name)).map(([, value]) => value),
	];
	return words
		.filter((text) => /\p{L}/u.test(text.replace(/&#?\w+;/g, "")))
		.filter((text) => !KNOWN_WORDS.has(`${file}: ${text}`));
}

/**
 * Literals of src/lib/pages.ts no page shows: a header's name, and the plain
 * text of a reply that is not a page (a file not found, a form sent from
 * another site, `/search.json`'s refusal, which is for agents, in English
 * like the rest of the catalogue for them).
 */
const KNOWN_LITERALS = new Set<string>([
	"Origin",
	"Not found",
	"This form was not sent from this site.",
	"No signed credential has this code.\\n",
	"Send the words to search for as q, at most   characters.",
]);

/** `source` without its `console.*(...)` calls: what goes to the logs is for whoever runs the site. */
function withoutLogs(source: string): string {
	let out = "";
	let i = 0;
	for (let at = source.indexOf("console.", i); at !== -1; at = source.indexOf("console.", i)) {
		out += source.slice(i, at);
		let j = source.indexOf("(", at);
		let depth = 0;
		for (; j < source.length; j++) {
			const c = source[j];
			if (c === '"' || c === "'" || c === "`") j = pastJs(source, j) - 1;
			else if (c === "(") depth++;
			else if (c === ")" && --depth === 0) break;
		}
		i = j + 1;
	}
	return out + source.slice(i);
}

/**
 * String literals of src/lib/pages.ts a reader would see: words with a
 * capital, or two words or more, outside comments and logs. Machine words
 * (field names, statuses, addresses) are neither.
 */
function pagesLiterals(): string[] {
	const source = withoutLogs(
		read("src/lib/pages.ts")
			.replace(/\/\*[\s\S]*?\*\//g, "")
			.replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1"),
	);
	const found: string[] = [];
	for (const [, double, template] of source.matchAll(
		/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g,
	)) {
		const literal = (double ?? template ?? "").replace(/\$\{[^}]*\}/g, " ").trim();
		const prose = /\p{Lu}\p{Ll}+/u.test(literal) || /\p{L}{2,}\s+\p{L}{2,}/u.test(literal);
		const machine =
			/^[\w.:/@-]*$/.test(literal) && !/\s/.test(literal) && !/^\p{Lu}\p{Ll}+$/u.test(literal);
		if (prose && !machine && !KNOWN_LITERALS.has(literal)) found.push(literal);
	}
	return found;
}

describe("the user pages' words", () => {
	it("are all messages: none in a user page's markup", () => {
		const found = Object.fromEntries(
			userPageFiles()
				.map((file) => [file, wordsIn(file)] as const)
				.filter(([, words]) => words.length > 0),
		);
		expect(found).toEqual({});
	});

	it("are all messages: none in src/lib/pages.ts", () => {
		expect(pagesLiterals()).toEqual([]);
	});
});

// --- Right to left --------------------------------------------------------------

/** A Tailwind utility placed by left or right: `ml-2`, `sm:pr-4`, `left-0`, `text-right`, `border-l`, `rounded-tr-md`. */
const PHYSICAL =
	/^(?:[\w\-[\]&:@>*/.=()'%]+:)?-?(?:(?:m|p)[lr]-|(?:left|right)-|border-[lr](?:-|$)|rounded-(?:[lr]|[tb][lr])(?:-|$)|text-(?:left|right)$|scroll-[mp][lr]-|float-(?:left|right)$)/;

describe("right to left", () => {
	it("places nothing in src/ by left or right: start and end mirror on a page read right to left", () => {
		const found: string[] = [];
		for (const file of files("src").filter((f) => /\.(astro|ts|css)$/.test(f))) {
			read(file)
				.split("\n")
				.forEach((line, index) => {
					const chunks = [...line.matchAll(/["'`]([^"'`]*)["'`]/g)].map((m) => m[1] as string);
					for (const apply of line.matchAll(/@apply ([^;]*);/g)) chunks.push(apply[1] as string);
					for (const token of chunks.flatMap((chunk) => chunk.split(/\s+/))) {
						if (PHYSICAL.test(token)) found.push(`${file}:${index + 1}: ${token}`);
					}
				});
		}
		expect(found).toEqual([]);
	});
});
