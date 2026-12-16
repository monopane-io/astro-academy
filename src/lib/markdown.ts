import { videoPlayer } from "./video";

/**
 * The Markdown the academy understands, as a document: blocks of lines, and
 * in each line text with marks. One module reads it (`parseMarkdown`), and
 * both the pages (src/lib/text.ts turns the document into HTML) and the admin
 * area's visual editor (src/lib/admin/text-editor.ts) use what it reads, so
 * the editor offers exactly what the pages show. `writeMarkdown` writes a
 * document back; what it writes reads back as the same document.
 *
 * What it understands:
 *
 *   - paragraphs, separated by a blank line; a line break inside one stays
 *   - `#`, `##` and `###` headings, on a line of their own
 *   - lists: lines starting with `- ` (or `* `), or `1. ` for a numbered one
 *   - a callout: lines starting with `> `; a first line `> [!NOTE]`, `> [!TIP]`,
 *     `> [!IMPORTANT]`, `> [!WARNING]` or `> [!CAUTION]` gives it that kind
 *   - a block of code between lines of three backticks (or more), with its
 *     language and a filename after the backticks: ```ts title="src/app.ts"
 *   - **bold**, *italic*, `code`, [a link](https://...), and a picture by its
 *     address: ![what it shows](https://...), with a caption after the
 *     address (![what it shows](https://... "Caption")) that the pages show
 *     under a picture alone on its line
 *   - a video's address alone on a line, apart from the text around it: the
 *     video host's player (src/lib/video.ts says which addresses play)
 *   - a backslash before a mark shows the mark itself: \*, \#, \[
 *
 * Everything else is shown as written.
 */

/** A piece of a line. */
export type Inline =
	| { type: "text"; text: string }
	| { type: "code"; text: string }
	| { type: "strong"; children: Inline[] }
	| { type: "em"; children: Inline[] }
	| { type: "link"; href: string; children: Inline[] }
	| { type: "image"; src: string; alt: string; caption?: string };

/** A line: the pieces between two line breaks. */
export type Line = Inline[];

/** The kinds of callout, GitHub's: `> [!TIP]` on its first line. */
export const CALLOUT_KINDS = ["note", "tip", "important", "warning", "caution"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export type Block =
	| { type: "paragraph"; lines: Line[] }
	| { type: "heading"; level: 1 | 2 | 3; content: Line }
	| { type: "list"; ordered: boolean; items: Line[] }
	| { type: "quote"; kind?: CalloutKind; lines: Line[] }
	| { type: "code"; lang: string; title?: string; text: string }
	| { type: "video"; url: string };

/** ASCII punctuation: what a backslash can stand in front of. */
const ESCAPABLE = /[!-/:-@[-`{-~]/;

/** Marks where a piece was set aside while a line is read (private-use characters). */
const OPEN = "";
const CLOSE = "";
const PRIVATE = /[-]/g;

/**
 * A picture's address: https, or plain http on the machine itself
 * (`localhost` and its subdomains), where a local API serves the pictures
 * uploaded to Monopane.
 */
const PICTURE_ADDRESS = /^(?:https:\/\/|http:\/\/(?:[^\s/:)]+\.)?localhost(?::\d+)?(?:\/|$))/i;
const IMAGE =
	/!\[([^\]]*)\]\((https:\/\/[^\s)]+|http:\/\/(?:[^\s/:)]+\.)?localhost(?::\d+)?(?:\/[^\s)]*)?)(?: +"([^"]*)")?\)/g;
/** A callout's first line that gives its kind. */
const KIND = /^\[!(note|tip|important|warning|caution)\]\s*$/i;
/** A filename after a block of code's backticks. */
const TITLE = /(?:^|\s+)title="([^"]*)"/;
const LINK = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
const STRONG = /\*\*([^*]+)\*\*/g;
const EM = /\*([^*]+)\*/g;

/** A link's or picture's address as the text can hold it: no space, no ")". */
export function safeAddress(address: string, pictures = false): string | null {
	const trimmed = address.trim();
	if (!(pictures ? PICTURE_ADDRESS : /^https?:\/\//i).test(trimmed)) return null;
	const written = trimmed.replace(/[\s()\\`<>]/g, (c) =>
		c === " " ? "%20" : `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`,
	);
	try {
		new URL(written);
	} catch {
		return null;
	}
	return written;
}

/** The pieces of one line of text. */
export function parseInline(source: string): Line {
	const set: Inline[] = [];
	const aside = (piece: Inline) => {
		set.push(piece);
		return `${OPEN}${set.length - 1}${CLOSE}`;
	};
	// Backslashed marks and code first: neither is read any further.
	let text = "";
	const raw = source.replace(PRIVATE, "");
	for (let i = 0; i < raw.length; i++) {
		const c = raw[i] ?? "";
		const next = raw[i + 1] ?? "";
		if (c === "\\" && ESCAPABLE.test(next)) {
			text += aside({ type: "text", text: next });
			i++;
			continue;
		}
		if (c === "`") {
			const end = raw.indexOf("`", i + 1);
			if (end > i + 1) {
				text += aside({ type: "code", text: raw.slice(i + 1, end) });
				i = end;
				continue;
			}
		}
		text += c;
	}
	// Then pictures and links, then bold, and italic around it, in a link's
	// words as in the rest of the line.
	const marks = (words: string) =>
		expand(
			words
				.replace(STRONG, (_all, inner: string) =>
					aside({ type: "strong", children: expand(inner, set) }),
				)
				.replace(EM, (_all, inner: string) => aside({ type: "em", children: expand(inner, set) })),
			set,
		);
	text = text
		.replace(IMAGE, (_all, alt: string, src: string, title?: string) => {
			const caption = plain(expand(title ?? "", set));
			return aside({
				type: "image",
				src,
				alt: plain(expand(alt, set)),
				...(caption ? { caption } : {}),
			});
		})
		.replace(LINK, (_all, words: string, href: string) =>
			aside({ type: "link", href, children: marks(words) }),
		);
	return marks(text);
}

/** Text with set-aside pieces in it, as pieces. */
function expand(text: string, set: Inline[]): Line {
	const out: Line = [];
	const pattern = new RegExp(`${OPEN}(\\d+)${CLOSE}`, "g");
	let at = 0;
	for (const match of text.matchAll(pattern)) {
		if (match.index > at) out.push({ type: "text", text: text.slice(at, match.index) });
		const piece = set[Number(match[1])];
		if (piece) out.push(piece);
		at = match.index + match[0].length;
	}
	if (at < text.length) out.push({ type: "text", text: text.slice(at) });
	return tidy(out);
}

/** Neighbouring text joined, and nothing empty. */
export function tidy(line: Line): Line {
	const out: Line = [];
	for (const piece of line) {
		if ((piece.type === "text" || piece.type === "code") && piece.text === "") continue;
		if (piece.type === "strong" || piece.type === "em" || piece.type === "link") {
			const children = tidy(piece.children);
			if (children.length === 0) continue;
			out.push({ ...piece, children });
			continue;
		}
		const last = out[out.length - 1];
		if (piece.type === "text" && last?.type === "text") {
			out[out.length - 1] = { type: "text", text: last.text + piece.text };
			continue;
		}
		out.push(piece);
	}
	return out;
}

/** The words of some pieces, without their marks. */
export function plain(line: Line): string {
	return line
		.map((piece) =>
			piece.type === "text" || piece.type === "code"
				? piece.text
				: piece.type === "image"
					? piece.alt
					: plain(piece.children),
		)
		.join("");
}

/** A line on its own that plays as a video: a host's page or a video file. */
export function videoAddress(line: string): string | null {
	const address = line.trim();
	if (!/^https:\/\/[^\s\\]+$/.test(address)) return null;
	const player = videoPlayer(address);
	return player && player.kind !== "link" ? address : null;
}

/** A text, read as a document. */
export function parseMarkdown(source: string): Block[] {
	// Blocks of code are lifted out first: blank lines inside one belong to it.
	const code: Block[] = [];
	const text = source
		.replace(/\r\n?/g, "\n")
		.replace(PRIVATE, "")
		.replace(
			/^(`{3,})([^`\n]*)\n([\s\S]*?)\n\1`*[ \t]*$/gm,
			(_all, _fence, info: string, body: string) => {
				const title = TITLE.exec(info);
				const lang = title ? info.replace(title[0], "") : info;
				code.push({ type: "code", lang, ...(title?.[1] ? { title: title[1] } : {}), text: body });
				return `\n\n${code.length - 1}\n\n`;
			},
		);
	const blocks: Block[] = [];
	for (const block of text.split(/\n{2,}/)) {
		const lifted = /^(\d+)$/.exec(block.trim());
		if (lifted) {
			const piece = code[Number(lifted[1])];
			if (piece) blocks.push(piece);
			continue;
		}
		const lines = block.split("\n").filter((line) => line.trim() !== "");
		if (lines.length === 0) continue;

		const heading = lines.length === 1 ? /^(#{1,3})\s+(.*)$/.exec(lines[0] ?? "") : null;
		if (heading) {
			const level = (heading[1] ?? "#").length as 1 | 2 | 3;
			blocks.push({ type: "heading", level, content: parseInline(heading[2] ?? "") });
			continue;
		}
		if (lines.every((line) => /^\s*[-*]\s+/.test(line))) {
			const items = lines.map((line) => parseInline(line.replace(/^\s*[-*]\s+/, "")));
			blocks.push({ type: "list", ordered: false, items });
			continue;
		}
		if (lines.every((line) => /^\s*\d+[.)]\s+/.test(line))) {
			const items = lines.map((line) => parseInline(line.replace(/^\s*\d+[.)]\s+/, "")));
			blocks.push({ type: "list", ordered: true, items });
			continue;
		}
		if (lines.every((line) => /^\s*>/.test(line))) {
			const said = lines.map((line) => line.replace(/^\s*>\s?/, ""));
			const kind = KIND.exec(said[0] ?? "")?.[1]?.toLowerCase() as CalloutKind | undefined;
			if (kind) said.shift();
			blocks.push({ type: "quote", ...(kind && { kind }), lines: said.map(parseInline) });
			continue;
		}
		const video = lines.length === 1 ? videoAddress(lines[0] ?? "") : null;
		if (video) {
			blocks.push({ type: "video", url: video });
			continue;
		}
		blocks.push({ type: "paragraph", lines: lines.map(parseInline) });
	}
	return blocks;
}

// --- Writing a document back ------------------------------------------------

/** Text with every mark that would be read backslashed. */
function escapeText(text: string): string {
	return text.replace(/[\\`*[\]]/g, (c) => `\\${c}`);
}

function writeInline(line: Line): string {
	let out = "";
	line.forEach((piece, index) => {
		const next = line[index + 1];
		switch (piece.type) {
			case "text": {
				let text = escapeText(piece.text);
				// "!" just before a link would make it a picture.
				if (next?.type === "link" && text.endsWith("!")) text = `${text.slice(0, -1)}\\!`;
				out += text;
				break;
			}
			case "code":
				out += piece.text.includes("`") ? escapeText(piece.text) : `\`${piece.text}\``;
				break;
			case "strong":
				out += `**${writeInline(piece.children)}**`;
				break;
			case "em":
				out += `*${writeInline(piece.children)}*`;
				break;
			case "link":
				out += `[${writeInline(piece.children)}](${piece.href})`;
				break;
			case "image": {
				const caption = piece.caption ? ` "${escapeText(piece.caption).replace(/"/g, '\\"')}"` : "";
				out += `![${escapeText(piece.alt)}](${piece.src}${caption})`;
				break;
			}
		}
	});
	return out;
}

/** A line of a paragraph that would otherwise start a heading, a list or a callout. */
function escapeLineStart(line: string): string {
	return line
		.replace(/^(\s*)(-\s)/, "$1\\$2")
		.replace(/^(\s*\d+)([.)]\s)/, "$1\\$2")
		.replace(/^(\s*)>/, "$1\\>")
		.replace(/^(#{1,3}\s)/, "\\$1");
}

function writeLines(lines: Line[], start: (line: string) => string): string {
	return lines
		.map(writeInline)
		.filter((line) => line.trim() !== "")
		.map(start)
		.join("\n");
}

/** A document as text: what parseMarkdown reads back as the same document. */
export function writeMarkdown(blocks: Block[]): string {
	const out: string[] = [];
	for (const block of blocks) {
		let text = "";
		switch (block.type) {
			case "paragraph": {
				text = writeLines(block.lines, escapeLineStart);
				// A paragraph that is only a video's address would play it.
				if (videoAddress(text)) text = text.replace(/^(\s*https):/, "$1\\:");
				break;
			}
			case "heading": {
				const words = writeInline(block.content).trim();
				text = words ? `${"#".repeat(block.level)} ${words}` : "";
				break;
			}
			case "list":
				text = block.items
					.map(writeInline)
					.filter((item) => item.trim() !== "")
					.map((item, i) => (block.ordered ? `${i + 1}. ${item}` : `- ${item}`))
					.join("\n");
				break;
			case "quote": {
				const kind = block.kind ? `> [!${block.kind.toUpperCase()}]` : "";
				text = [kind, writeLines(block.lines, (line) => `> ${line}`)].filter(Boolean).join("\n");
				break;
			}
			case "code": {
				// Longer than any fence the code itself has, so none of its lines closes it.
				let fence = "```";
				for (const [run] of block.text.matchAll(/^`{3,}/gm)) {
					if (run.length >= fence.length) fence = `${run}\``;
				}
				// A filename cannot hold a quote, a backtick or a line break.
				const name = block.title?.replace(/["`\n]/g, "");
				const title = name ? `${block.lang ? " " : ""}title="${name}"` : "";
				text = `${fence}${block.lang}${title}\n${block.text}\n${fence}`;
				break;
			}
			case "video":
				text = videoAddress(block.url) ?? "";
				break;
		}
		if (text !== "") out.push(text);
	}
	return out.join("\n\n");
}

// --- A document from the visual editor ---------------------------------------

/** A stretch of a line with the same marks, as the editor sees it. */
export type Run =
	| {
			type: "text";
			text: string;
			strong?: boolean;
			em?: boolean;
			code?: boolean;
			href?: string;
	  }
	| { type: "image"; src: string; alt: string; caption?: string; href?: string };

type Level = "href" | "em" | "strong" | "code";

/**
 * A line from stretches of marked text. Marks always nest the same way (a
 * link around italic, around bold, around code), so what writeMarkdown writes
 * of the line reads back as the same line.
 */
export function lineFromRuns(runs: Run[]): Line {
	return tidy(nest(runs, "href"));
}

function nest(runs: Run[], level: Level): Line {
	const out: Line = [];
	let i = 0;
	while (i < runs.length) {
		const run = runs[i] as Run;
		if (level === "href") {
			let j = i + 1;
			while (j < runs.length && runs[j]?.href === run.href) j++;
			const group = runs.slice(i, j).map((r) => ({ ...r, href: undefined }));
			if (run.href) out.push({ type: "link", href: run.href, children: nest(group, "em") });
			else out.push(...nest(group, "em"));
			i = j;
			continue;
		}
		if (level === "em" || level === "strong") {
			const marked = (r: Run | undefined) => r?.type === "text" && r[level] === true;
			let j = i + 1;
			while (j < runs.length && marked(runs[j]) === marked(run)) j++;
			const inner = nest(runs.slice(i, j), level === "em" ? "strong" : "code");
			if (marked(run)) out.push({ type: level, children: inner });
			else out.push(...inner);
			i = j;
			continue;
		}
		// Code: neighbouring stretches of it are one, and code with a backtick
		// in it cannot be written as code, so it stays text.
		if (run.type === "image") {
			out.push({
				type: "image",
				src: run.src,
				alt: run.alt,
				...(run.caption ? { caption: run.caption } : {}),
			});
			i++;
			continue;
		}
		if (run.code && !run.text.includes("`")) {
			let text = "";
			let j = i;
			for (; j < runs.length; j++) {
				const next = runs[j];
				if (next?.type !== "text" || !next.code || next.text.includes("`")) break;
				text += next.text;
			}
			out.push({ type: "code", text });
			i = j;
			continue;
		}
		out.push({ type: "text", text: run.text });
		i++;
	}
	return out;
}

function blank(line: Line): boolean {
	return line.every((piece) => piece.type !== "image" && plain([piece]).trim() === "");
}

/** A line without the spaces it starts with (start) and ends with (end). */
function trimLine(line: Line, start: boolean, end: boolean): Line {
	const out = [...line];
	const first = out[0];
	if (start && first?.type === "text") out[0] = { type: "text", text: first.text.trimStart() };
	const last = out[out.length - 1];
	if (end && last?.type === "text") {
		out[out.length - 1] = { type: "text", text: last.text.trimEnd() };
	}
	return tidy(out);
}

/**
 * A document as the pages would show it: no empty lines, items or blocks, and
 * no spaces before a list item or around a heading, which the pages do not
 * show either. The editor writes this.
 */
export function cleanDocument(blocks: Block[]): Block[] {
	const out: Block[] = [];
	for (const block of blocks) {
		switch (block.type) {
			case "paragraph":
			case "quote": {
				const lines = block.lines.map(tidy).filter((line) => !blank(line));
				if (lines.length > 0) out.push({ ...block, lines });
				break;
			}
			case "heading": {
				const content = trimLine(block.content, true, true);
				if (!blank(content)) out.push({ ...block, content });
				break;
			}
			case "list": {
				const items = block.items
					.map((item) => trimLine(item, true, false))
					.filter((item) => !blank(item));
				if (items.length > 0) out.push({ ...block, items });
				break;
			}
			case "code":
				out.push(block);
				break;
			case "video":
				if (videoAddress(block.url)) out.push(block);
				break;
		}
	}
	return out;
}
