import { describe, expect, it } from "vitest";
import { courses, paths } from "../../seed/demo-course.mjs";
import {
	type Block,
	type Run,
	cleanDocument,
	lineFromRuns,
	parseMarkdown,
	writeMarkdown,
} from "../../src/lib/markdown";
import { renderText } from "../../src/lib/text";

/**
 * The visual editor in the admin area reads a text with parseMarkdown and
 * writes it back with writeMarkdown. Whatever it writes, the pages must show
 * as it was written: these tests hold that over every feature the pages
 * understand, over every text the demo content has, and over lines of marked
 * text made up at random.
 */

/** Every text in the demo content that the pages show as Markdown. */
function seedTexts(): string[] {
	const keys = new Set(["content", "explanation", "transcript", "instructions", "description"]);
	const found: string[] = [];
	const walk = (value: unknown, key = ""): void => {
		if (typeof value === "string") {
			if (keys.has(key)) found.push(value);
			return;
		}
		if (Array.isArray(value)) {
			for (const item of value) walk(item);
			return;
		}
		if (value && typeof value === "object") {
			for (const [name, item] of Object.entries(value)) walk(item, name);
		}
	};
	walk(courses);
	walk(paths);
	return found;
}

const FEATURES = [
	"One paragraph.\n\nTwo\nlines.",
	"# Heading\n\n## Smaller\n\n### Smallest\n\n#### Not a heading",
	"- one\n- two\n* three",
	"1. one\n2) two\n10. three",
	"> Mind **this**.\n> And this.",
	"```js\nconst a = 1;\n\n<b>*x*</b>\n```",
	"```\n\n```",
	"````md\n```js\nx\n```\n````",
	"**bold** *italic* `code` [a link](https://example.com/a?b=1&c=2)",
	"***both*** and **bold with `code`** and *italic with [a link](https://example.com)*",
	"[**bold link**](https://example.com) and [`code link`](http://example.com)",
	"![A chart of sign-ups](https://example.com/chart.png)",
	"Before ![a picture](https://example.com/a.png) after",
	"[![linked picture](https://example.com/a.png)](https://example.com)",
	"https://www.youtube.com/watch?v=aqz-KE-bpKQ",
	"https://example.com/talk.mp4",
	"https://example.com/not-a-video",
	"Text\nhttps://vimeo.com/76979871",
	"Stars \\* and \\# and \\[brackets\\] and a back\\\\slash",
	"\\- not a list\n\\> not a callout\n1\\. not numbered",
	"\\# not a heading",
	"2 * 3 * 4 and a lone * star",
	"Wow\\![a link](https://example.com)",
	"<script>alert(1)</script> & 'quotes'",
	"[x](javascript:alert(1))",
	"Unclosed **bold and *italic and `code",
	"- **bold item**\n- *italic item*\n- `code item`",
	"> [!TIP]\n> Save **often**.",
	"> [!warning]\n> Mind the step.",
	"> [!NOTE]",
	"> [!DEFINITION]\n> An unknown kind is shown as written.",
	'```ts title="src/app.ts"\nconst a = 1;\n```',
	'``` title="Makefile"\nall:\n```',
	'![A chart](https://example.com/chart.png "Sign-ups by week")',
	'Text ![inline](https://example.com/a.png "Not shown") here',
	'![q](https://example.com/q.png "Say \\"hi\\" \\*now\\*")',
];

describe("the Markdown round trip", () => {
	const texts = [...FEATURES, ...seedTexts()];

	it("finds the demo content's texts", () => {
		expect(seedTexts().length).toBeGreaterThan(10);
	});

	for (const [i, source] of texts.entries()) {
		it(`shows text ${i + 1} as written after a round trip`, () => {
			const document = parseMarkdown(source);
			const written = writeMarkdown(document);
			expect(renderText(written)).toBe(renderText(source));
			expect(parseMarkdown(written)).toEqual(document);
			// And again: what was written once is written the same way.
			expect(writeMarkdown(parseMarkdown(written))).toBe(written);
		});
	}

	it("keeps a code block that holds fences of its own", () => {
		const document = [{ type: "code" as const, lang: "", text: "a\n```\n\nb\n`````  \nc" }];
		expect(parseMarkdown(writeMarkdown(document))).toEqual(document);
	});

	it("reads every feature it offers", () => {
		const html = renderText(FEATURES.join("\n\n"));
		for (const tag of ["<h3>", "<h4>", "<h5>", "<ul>", "<ol>", "<blockquote>", "<pre>"]) {
			expect(html).toContain(tag);
		}
		expect(html).toContain('<img src="https://example.com/chart.png" alt="A chart of sign-ups"');
		expect(html).toContain('<iframe src="https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ"');
		expect(html).toContain('<video src="https://example.com/talk.mp4"');
		expect(html).toContain("<p>https://example.com/not-a-video</p>");
		expect(html).toContain("<p>Stars * and # and [brackets] and a back\\slash</p>");
		expect(html).toContain("<p>2 <em> 3 </em> 4 and a lone * star</p>");
		expect(html).toContain('Wow!<a href="https://example.com"');
		expect(html).toContain(
			'<a href="https://example.com" rel="noopener noreferrer"><strong>bold link</strong></a>',
		);
		expect(html).not.toContain("<script");
		expect(html).not.toContain('href="javascript');
	});
});

describe("typed blocks", () => {
	it("reads a callout's kind, a filename and a caption", () => {
		expect(parseMarkdown("> [!Tip]\n> Save often.")).toEqual([
			{ type: "quote", kind: "tip", lines: [[{ type: "text", text: "Save often." }]] },
		]);
		expect(parseMarkdown('```ts title="src/app.ts"\nx\n```')).toEqual([
			{ type: "code", lang: "ts", title: "src/app.ts", text: "x" },
		]);
		expect(parseMarkdown('![A chart](https://example.com/c.png "Sign-ups")')).toEqual([
			{
				type: "paragraph",
				lines: [
					[
						{
							type: "image",
							src: "https://example.com/c.png",
							alt: "A chart",
							caption: "Sign-ups",
						},
					],
				],
			},
		]);
	});

	it("shows them on the pages", () => {
		expect(renderText("> [!WARNING]\n> Mind the step.")).toBe(
			'<blockquote data-kind="warning"><p class="callout-kind">Warning</p><p>Mind the step.</p></blockquote>',
		);
		expect(
			renderText("> [!TIP]\n> Here.", (key) => (key === "callout.tip" ? "Astuce" : key)),
		).toContain('<p class="callout-kind">Astuce</p>');
		expect(renderText("> Plain.")).toBe("<blockquote><p>Plain.</p></blockquote>");
		expect(renderText("> [!WORD]\n> Text.")).toBe(
			"<blockquote><p>[!WORD]<br>Text.</p></blockquote>",
		);
		expect(renderText('```ts title="src/app.ts"\nx\n```')).toBe(
			'<figure class="code-file"><figcaption>src/app.ts</figcaption><pre><code>x</code></pre></figure>',
		);
		expect(renderText("```ts\nx\n```")).toBe("<pre><code>x</code></pre>");
		expect(renderText('Before\n![A chart](https://example.com/c.png "Sign-ups")\nAfter')).toBe(
			'<p>Before</p><figure><img src="https://example.com/c.png" alt="A chart" loading="lazy" referrerpolicy="no-referrer"><figcaption>Sign-ups</figcaption></figure><p>After</p>',
		);
		expect(renderText('In ![a](https://example.com/c.png "Cap") text')).not.toContain("<figure");
	});

	it("escapes a caption, a filename and a kind's words", () => {
		const html = renderText(
			'![x](https://example.com/c.png "<script>alert(1)</script>")\n\n```ts title="<b>a</b>"\nx\n```',
			() => "<i>kind</i>",
		);
		expect(html).toContain("<figcaption>&lt;script&gt;alert(1)&lt;/script&gt;</figcaption>");
		expect(html).toContain("<figcaption>&lt;b&gt;a&lt;/b&gt;</figcaption>");
		expect(html).not.toContain("<script");
		expect(renderText("> [!TIP]\n> x", () => "<i>kind</i>")).toContain("&lt;i&gt;kind&lt;/i&gt;");
	});

	it("writes a filename without what would end it", () => {
		const written = writeMarkdown([{ type: "code", lang: "", title: 'a"b`c', text: "x" }]);
		expect(written).toBe('```title="abc"\nx\n```');
		expect(parseMarkdown(written)).toEqual([{ type: "code", lang: "", title: "abc", text: "x" }]);
	});
});

describe("what the editor writes", () => {
	const write = (blocks: Block[]) => writeMarkdown(cleanDocument(blocks));

	it("keeps marks apart that touch", () => {
		const line = lineFromRuns([
			{ type: "text", text: "bold", strong: true },
			{ type: "text", text: "italic", em: true },
			{ type: "text", text: "both", em: true, strong: true },
			{ type: "text", text: "plain" },
		]);
		const text = write([{ type: "paragraph", lines: [line] }]);
		expect(text).toBe("**bold***italic**both***plain");
		expect(renderText(text)).toBe(
			"<p><strong>bold</strong><em>italic<strong>both</strong></em>plain</p>",
		);
	});

	it("shows marks typed as text as text", () => {
		const line = lineFromRuns([
			{ type: "text", text: "# 1. *not* `marks` [here](https://x.example)" },
		]);
		const text = write([{ type: "paragraph", lines: [line] }]);
		expect(renderText(text)).toBe("<p># 1. *not* `marks` [here](https://x.example)</p>");
	});

	it("keeps a video's address typed as text as text", () => {
		const address = "https://www.youtube.com/watch?v=aqz-KE-bpKQ";
		const text = write([{ type: "paragraph", lines: [[{ type: "text", text: address }]] }]);
		expect(renderText(text)).toBe(`<p>${address}</p>`);
	});

	it("leaves out what the pages would not show", () => {
		const blocks: Block[] = [
			{
				type: "paragraph",
				lines: [[{ type: "text", text: "  " }], [{ type: "text", text: "kept" }]],
			},
			{ type: "heading", level: 2, content: [{ type: "text", text: "  Title  " }] },
			{ type: "list", ordered: false, items: [[], [{ type: "text", text: " item" }]] },
			{ type: "quote", lines: [] },
			{ type: "video", url: "https://example.com/page" },
		];
		expect(write(blocks)).toBe("kept\n\n## Title\n\n- item");
	});

	// Lines of marked text made up at random (the same ones each run): what the
	// editor writes of them reads back as the same document.
	it("round-trips lines of marked text", () => {
		let seed = 464;
		const random = () => {
			seed = (seed * 1103515245 + 12345) % 2147483648;
			return seed / 2147483648;
		};
		const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)] as T;
		const words = [
			"a",
			"word",
			" ",
			"two words",
			"*",
			"**",
			"!",
			"[",
			"]",
			"(",
			")",
			"\\",
			"`",
			"#",
			"- ",
			"1. ",
			"> ",
			"_",
			"<b>",
			"&",
			"https://www.youtube.com/watch?v=aqz-KE-bpKQ",
		];
		const hrefs = [undefined, undefined, "https://example.com/a", "http://example.com/b"];
		for (let round = 0; round < 2000; round++) {
			const runs: Run[] = [];
			const count = 1 + Math.floor(random() * 6);
			for (let i = 0; i < count; i++) {
				const href = pick(hrefs);
				if (random() < 0.08) {
					runs.push({ type: "image", src: "https://example.com/p.png", alt: pick(words), href });
					continue;
				}
				runs.push({
					type: "text",
					text: pick(words) + (random() < 0.5 ? pick(words) : ""),
					strong: random() < 0.35,
					em: random() < 0.35,
					code: random() < 0.15,
					href,
				});
			}
			const kind = pick(["paragraph", "quote", "list", "heading"] as const);
			const line = lineFromRuns(runs);
			const blocks: Block[] =
				kind === "heading"
					? [{ type: "heading", level: 2, content: line }]
					: kind === "list"
						? [{ type: "list", ordered: random() < 0.5, items: [line, line] }]
						: [{ type: kind, lines: [line, line] }];
			const clean = cleanDocument(blocks);
			const text = writeMarkdown(clean);
			expect(parseMarkdown(text), JSON.stringify({ runs, text })).toEqual(clean);
		}
	});
});
