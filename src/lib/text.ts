import en from "../messages/en";
import type { Translate } from "./i18n";
import { type Block, type CalloutKind, type Line, parseMarkdown } from "./markdown";
import { pictureSrcset } from "./picture";
import { videoPlayer } from "./video";

/**
 * Turns the text of a reading into HTML. It understands a small, safe subset
 * of Markdown, the one src/lib/markdown.ts describes: headings, paragraphs,
 * bulleted and numbered lists, **bold**, *italic*, `code`,
 * [links](https://...), pictures by address (a picture alone on its line,
 * with a caption, as a figure), a callout (lines starting with "> ", of a
 * kind with `> [!TIP]` first), a block of code between lines of three
 * backticks (with its filename above it), and a video's address alone on a
 * line. Everything else is shown as written. All text is escaped, so content
 * can never inject markup or script. A callout's kind is named in the
 * page's words (`t`), in English without them.
 *
 * The admin area's visual editor reads and writes the same subset, so what
 * it saves is shown here as it was written. Want full Markdown? Replace this
 * function with a library of your choice, and turn the editor off (see the
 * README), since it would no longer offer everything the pages show.
 */

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&#39;");
}

function inline(line: Line): string {
	return line
		.map((piece) => {
			switch (piece.type) {
				case "text":
					return escapeHtml(piece.text);
				case "code":
					return `<code>${escapeHtml(piece.text)}</code>`;
				case "strong":
					return `<strong>${inline(piece.children)}</strong>`;
				case "em":
					return `<em>${inline(piece.children)}</em>`;
				case "link":
					return `<a href="${escapeHtml(piece.href)}" rel="noopener noreferrer">${inline(piece.children)}</a>`;
				case "image": {
					// A picture kept with Monopane comes at the width the page shows it.
					const srcset = pictureSrcset(piece.src);
					const sized = srcset
						? ` srcset="${escapeHtml(srcset)}" sizes="(min-width: 48rem) 48rem, 100vw"`
						: "";
					return `<img src="${escapeHtml(piece.src)}"${sized} alt="${escapeHtml(piece.alt)}" loading="lazy" referrerpolicy="no-referrer">`;
				}
			}
		})
		.join("");
}

/** A video's address as its player: the host's frame, or the browser's own. */
function video(url: string): string {
	const player = videoPlayer(url);
	if (player?.kind === "embed") {
		return `<iframe src="${escapeHtml(player.src)}" title="${escapeHtml(`${player.host} video`)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>`;
	}
	if (player?.kind === "file") {
		return `<video src="${escapeHtml(player.src)}" controls preload="metadata"></video>`;
	}
	return `<p>${escapeHtml(url)}</p>`;
}

/** A picture alone on its line, with a caption: a figure with the caption under it. */
function figure(line: Line): string | null {
	const pieces = line.filter((piece) => !(piece.type === "text" && piece.text.trim() === ""));
	const only = pieces.length === 1 ? pieces[0] : null;
	if (only?.type !== "image" || !only.caption) return null;
	return `<figure>${inline([only])}<figcaption>${escapeHtml(only.caption)}</figcaption></figure>`;
}

/** Lines of a paragraph: runs of lines as paragraphs, a captioned picture as a figure. */
function paragraphs(lines: Line[]): string {
	const out: string[] = [];
	let run: string[] = [];
	const flush = () => {
		if (run.length > 0) out.push(`<p>${run.join("<br>")}</p>`);
		run = [];
	};
	for (const line of lines) {
		const shown = figure(line);
		if (shown) {
			flush();
			out.push(shown);
		} else run.push(inline(line));
	}
	flush();
	return out.join("");
}

function block(piece: Block, t: (kind: CalloutKind) => string): string {
	switch (piece.type) {
		case "paragraph":
			return paragraphs(piece.lines);
		case "heading": {
			// Readings sit under the page's h1 and the activity's h2.
			const level = Math.min(piece.level + 2, 5);
			return `<h${level}>${inline(piece.content)}</h${level}>`;
		}
		case "list": {
			const tag = piece.ordered ? "ol" : "ul";
			return `<${tag}>${piece.items.map((item) => `<li>${inline(item)}</li>`).join("")}</${tag}>`;
		}
		case "quote": {
			if (!piece.kind) return `<blockquote>${paragraphs(piece.lines)}</blockquote>`;
			const label = `<p class="callout-kind">${escapeHtml(t(piece.kind))}</p>`;
			return `<blockquote data-kind="${piece.kind}">${label}${paragraphs(piece.lines)}</blockquote>`;
		}
		case "code": {
			const pre = `<pre><code>${escapeHtml(piece.text)}</code></pre>`;
			if (!piece.title) return pre;
			return `<figure class="code-file"><figcaption>${escapeHtml(piece.title)}</figcaption>${pre}</figure>`;
		}
		case "video":
			return video(piece.url);
	}
}

export function renderText(source: string, t?: Translate): string {
	const kind = (name: CalloutKind) => (t ? t(`callout.${name}`) : en[`callout.${name}`]);
	return parseMarkdown(source)
		.map((piece) => block(piece, kind))
		.join("\n");
}
