import {
	type Block,
	CALLOUT_KINDS,
	type CalloutKind,
	type Line,
	type Run,
	cleanDocument,
	lineFromRuns,
	parseMarkdown,
	safeAddress,
	videoAddress,
	writeMarkdown,
} from "../markdown";
import { videoPlayer } from "../video";

/**
 * The visual editor of the admin area, for people who have never written
 * Markdown. It runs in the browser over a text box marked by <TextEditor>
 * (src/components/ui/TextEditor.astro): it shows the box's Markdown as
 * formatted text, and writes what is edited back into the box as Markdown,
 * which the form sends as before. So the API, the pages and every other
 * client see Markdown only.
 *
 * - It offers what the pages show (src/lib/markdown.ts), nothing more: a
 *   callout's kind is a choice at its start, a block of code's filename a
 *   field at its top, and a picture's caption is asked with its address.
 * - The box is written only once something is edited: a text opened and
 *   saved again is sent exactly as it was.
 * - Without JavaScript, or with "Plain text" pressed, the box is what there is.
 *   The choice is remembered in this browser.
 * - Keyboard: Tab reaches the toolbar, then the text; in the toolbar the
 *   arrow keys move between buttons; Alt+F10 goes from the text to the
 *   toolbar and Escape back. Ctrl (⌘) with B, I, E or K: bold, italic, code,
 *   link.
 */

const PREFERENCE = "text-editor";

const BLOCKS = new Set(
	"ADDRESS ARTICLE ASIDE BLOCKQUOTE DD DETAILS DIV DL DT FIELDSET FIGCAPTION FIGURE FOOTER FORM H1 H2 H3 H4 H5 H6 HEADER HR LI MAIN NAV OL P PRE SECTION TABLE TBODY TFOOT THEAD TR TD TH UL".split(
		" ",
	),
);
const SKIP = new Set([
	"SCRIPT",
	"STYLE",
	"TEMPLATE",
	"NOSCRIPT",
	"IFRAME",
	"OBJECT",
	"BUTTON",
	"SELECT",
	"INPUT",
]);

const KIND_NAMES: Record<CalloutKind, string> = {
	note: "Note",
	tip: "Tip",
	important: "Important",
	warning: "Warning",
	caution: "Caution",
};

type Marks = { strong?: boolean; em?: boolean; code?: boolean; href?: string };

// --- Markdown to the editor's HTML -----------------------------------------

function inlineNodes(line: Line, into: Node): void {
	for (const piece of line) {
		switch (piece.type) {
			case "text":
				into.appendChild(document.createTextNode(piece.text));
				break;
			case "code": {
				const code = document.createElement("code");
				code.textContent = piece.text;
				into.appendChild(code);
				break;
			}
			case "strong":
			case "em": {
				const mark = document.createElement(piece.type);
				inlineNodes(piece.children, mark);
				into.appendChild(mark);
				break;
			}
			case "link": {
				const link = document.createElement("a");
				link.href = piece.href;
				inlineNodes(piece.children, link);
				into.appendChild(link);
				break;
			}
			case "image":
				into.appendChild(picture(piece.src, piece.alt, piece.caption));
				break;
		}
	}
}

/** A picture; its caption is its title, shown when the pointer rests on it. */
function picture(src: string, alt: string, caption = ""): HTMLImageElement {
	const image = document.createElement("img");
	image.src = src;
	image.alt = alt;
	if (caption) image.title = caption;
	image.referrerPolicy = "no-referrer";
	return image;
}

function lines(lines: Line[], into: HTMLElement): HTMLElement {
	lines.forEach((line, i) => {
		if (i > 0) into.appendChild(document.createElement("br"));
		inlineNodes(line, into);
	});
	if (lines.length === 0) into.appendChild(document.createElement("br"));
	return into;
}

/** The figure that stands for a video in the editor; the pages show the player. */
function videoFigure(url: string): HTMLElement {
	const figure = document.createElement("figure");
	figure.contentEditable = "false";
	figure.dataset.video = url;
	const player = videoPlayer(url);
	const name = document.createElement("span");
	name.dataset.videoName = "";
	name.textContent = player?.kind === "embed" ? `${player.host} video` : "Video";
	const address = document.createElement("span");
	address.textContent = url;
	figure.append(name, address);
	return figure;
}

/** The choice of a callout's kind, at its start. */
function kindChoice(quote: HTMLElement, kind = ""): void {
	if (quote.querySelector(":scope > select")) return;
	const select = document.createElement("select");
	select.contentEditable = "false";
	select.setAttribute("aria-label", "Kind of callout");
	select.add(new Option("Plain callout", ""));
	for (const name of CALLOUT_KINDS)
		select.add(new Option(KIND_NAMES[name], name, false, name === kind));
	quote.prepend(select);
}

/** The field for a block of code's filename, at its top. */
function filenameField(pre: HTMLElement, title = ""): void {
	if (pre.querySelector(":scope > input")) return;
	const input = document.createElement("input");
	input.setAttribute("aria-label", "Filename");
	input.placeholder = "Filename (optional)";
	input.value = title;
	pre.prepend(input);
}

function blockNode(block: Block): HTMLElement {
	switch (block.type) {
		case "paragraph":
			return lines(block.lines, document.createElement("p"));
		case "heading":
			return lines([block.content], document.createElement(`h${block.level + 1}`));
		case "list": {
			const list = document.createElement(block.ordered ? "ol" : "ul");
			for (const item of block.items) list.appendChild(lines([item], document.createElement("li")));
			return list;
		}
		case "quote": {
			const quote = document.createElement("blockquote");
			quote.appendChild(lines(block.lines, document.createElement("p")));
			kindChoice(quote, block.kind);
			return quote;
		}
		case "code": {
			const pre = document.createElement("pre");
			if (block.lang) pre.dataset.lang = block.lang;
			pre.textContent = block.text || "\n";
			filenameField(pre, block.title);
			return pre;
		}
		case "video":
			return videoFigure(block.url);
	}
}

function show(blocks: Block[], area: HTMLElement): void {
	area.replaceChildren(...blocks.map(blockNode));
	if (blocks.length === 0)
		area.appendChild(document.createElement("p")).appendChild(document.createElement("br"));
}

// --- The editor's HTML (or anything pasted) to Markdown ---------------------

function textOf(node: Text): string {
	return (node.data ?? "")
		.replace(/[ ]/g, " ")
		.replace(/[\r\n\t]+/g, " ")
		.replace(/[​-]/g, "");
}

function marksOf(element: HTMLElement, marks: Marks): Marks {
	const tag = element.tagName;
	const next = { ...marks };
	const weight = element.style?.fontWeight;
	if (tag === "B" || tag === "STRONG") next.strong = weight !== "normal" && weight !== "400";
	else if (weight === "bold" || Number(weight) >= 600) next.strong = true;
	if (tag === "I" || tag === "EM" || element.style?.fontStyle === "italic") next.em = true;
	if (tag === "CODE" || tag === "KBD" || tag === "SAMP" || tag === "TT") next.code = true;
	if (tag === "A") {
		const href = safeAddress(element.getAttribute("href") ?? "");
		if (href) next.href = href;
	}
	return next;
}

/** Inline content, line by line: a <br> or a block inside starts a new line. */
function collect(node: Node, marks: Marks, into: Run[][]): void {
	const line = () => into[into.length - 1] as Run[];
	if (node.nodeType === Node.TEXT_NODE) {
		const text = textOf(node as Text);
		if (text) line().push({ type: "text", text, ...marks });
		return;
	}
	if (!(node instanceof HTMLElement) || SKIP.has(node.tagName)) return;
	if (node.tagName === "BR") {
		into.push([]);
		return;
	}
	if (node.tagName === "IMG") {
		const src = safeAddress(node.getAttribute("src") ?? "", true);
		if (src) {
			line().push({
				type: "image",
				src,
				alt: (node.getAttribute("alt") ?? "").replace(/\s+/g, " "),
				caption: (node.getAttribute("title") ?? "").replace(/\s+/g, " ").trim(),
				href: marks.href,
			});
		}
		return;
	}
	if (node.dataset.video) {
		into.push([{ type: "text", text: node.dataset.video }], []);
		return;
	}
	const block = BLOCKS.has(node.tagName);
	if (block && line().length > 0) into.push([]);
	const inner = marksOf(node, marks);
	for (const child of node.childNodes) collect(child, inner, into);
	if (block) into.push([]);
}

function linesOf(element: Node): Line[] {
	const into: Run[][] = [[]];
	for (const child of element.childNodes) collect(child, {}, into);
	return into.map(lineFromRuns);
}

/** All of an element's lines as one, as a heading or a list item must be. */
function oneLine(element: Node): Line {
	const all = linesOf(element).filter((line) => line.length > 0);
	return all.flatMap((line, i) => (i > 0 ? [{ type: "text" as const, text: " " }, ...line] : line));
}

function preText(element: Node): string {
	let text = "";
	const walk = (node: Node) => {
		if (node.nodeType === Node.TEXT_NODE) {
			text += ((node as Text).data ?? "").replace(/ /g, " ");
			return;
		}
		if (!(node instanceof HTMLElement)) return;
		if (node.tagName === "BR") {
			text += "\n";
			return;
		}
		const block = BLOCKS.has(node.tagName);
		if (block && text !== "" && !text.endsWith("\n")) text += "\n";
		for (const child of node.childNodes) walk(child);
	};
	for (const child of element.childNodes) walk(child);
	return text.replace(/\n$/, "");
}

function listItems(list: HTMLElement): Line[] {
	const items: Line[] = [];
	for (const child of list.children) {
		if (!(child instanceof HTMLElement)) continue;
		if (child.tagName === "UL" || child.tagName === "OL") {
			items.push(...listItems(child));
			continue;
		}
		// A list inside an item becomes items after it: the pages have one level.
		const nested = [...child.children].filter((c) => c.tagName === "UL" || c.tagName === "OL");
		const copy = child.cloneNode(true) as HTMLElement;
		for (const list of copy.querySelectorAll(":scope > ul, :scope > ol")) list.remove();
		items.push(oneLine(copy));
		for (const list of nested) items.push(...listItems(list as HTMLElement));
	}
	return items;
}

function blocksOf(root: Node): Block[] {
	const blocks: Block[] = [];
	let loose: Node[] = [];
	const flush = () => {
		if (loose.length === 0) return;
		const holder = document.createElement("p");
		for (const node of loose) holder.appendChild(node.cloneNode(true));
		blocks.push({ type: "paragraph", lines: linesOf(holder) });
		loose = [];
	};
	for (const child of root.childNodes) {
		if (!(child instanceof HTMLElement) || !BLOCKS.has(child.tagName)) {
			if (!(child instanceof HTMLElement && SKIP.has(child.tagName))) loose.push(child);
			continue;
		}
		flush();
		const tag = child.tagName;
		if (child.dataset.video) {
			const url = videoAddress(child.dataset.video);
			if (url) blocks.push({ type: "video", url });
		} else if (/^H[1-6]$/.test(tag)) {
			const level = tag === "H1" || tag === "H2" ? 1 : tag === "H3" ? 2 : 3;
			blocks.push({ type: "heading", level, content: oneLine(child) });
		} else if (tag === "UL" || tag === "OL") {
			blocks.push({ type: "list", ordered: tag === "OL", items: listItems(child) });
		} else if (tag === "BLOCKQUOTE") {
			const kind = child.querySelector<HTMLSelectElement>(":scope > select")?.value;
			const known = CALLOUT_KINDS.find((name) => name === kind);
			blocks.push({ type: "quote", ...(known ? { kind: known } : {}), lines: linesOf(child) });
		} else if (tag === "PRE") {
			const title = child.querySelector<HTMLInputElement>(":scope > input")?.value.trim();
			blocks.push({
				type: "code",
				lang: child.dataset.lang ?? "",
				...(title ? { title } : {}),
				text: preText(child),
			});
		} else if (tag === "HR") {
			// A rule is not something the pages show.
		} else if ([...child.children].some((c) => BLOCKS.has(c.tagName))) {
			blocks.push(...blocksOf(child));
		} else {
			blocks.push({ type: "paragraph", lines: linesOf(child) });
		}
	}
	flush();
	return blocks;
}

/** What the editor holds, as the Markdown the form sends. */
export function markdownOf(root: Node): string {
	return writeMarkdown(cleanDocument(blocksOf(root)));
}

// --- The editor --------------------------------------------------------------

function remembered(): string | null {
	try {
		return localStorage.getItem(PREFERENCE);
	} catch {
		return null;
	}
}

function remember(value: "markdown" | "visual"): void {
	try {
		localStorage.setItem(PREFERENCE, value);
	} catch {
		// Not kept in this browser; the choice lasts as long as the page.
	}
}

function escapeHtml(value: string): string {
	return value.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function setUp(root: HTMLElement): void {
	if (root.dataset.ready) return;
	root.dataset.ready = "yes";
	const textarea = root.querySelector<HTMLTextAreaElement>("textarea");
	const area = root.querySelector<HTMLElement>("[data-text-editor-area]");
	const toolbar = root.querySelector<HTMLElement>("[data-text-editor-toolbar]");
	const dialog = root.querySelector<HTMLDialogElement>("dialog");
	const problem = root.querySelector<HTMLElement>("[data-text-editor-problem]");
	if (!textarea || !area || !toolbar || !dialog) return;
	const buttons = [...toolbar.querySelectorAll<HTMLButtonElement>("button")];
	const formatting = buttons.filter((button) => button.dataset.command !== "markdown");
	const markdownButton = buttons.find((button) => button.dataset.command === "markdown");
	let edited = false;
	let saved: Range | null = null;

	const sync = () => {
		edited = true;
		textarea.value = markdownOf(area);
		problem?.setAttribute("hidden", "");
		area.removeAttribute("aria-invalid");
	};

	const visual = (on: boolean, focus = false) => {
		if (on) {
			// The box may have been changed while it showed: read it again.
			show(parseMarkdown(textarea.value), area);
			edited = false;
		}
		area.hidden = !on;
		textarea.hidden = on;
		for (const button of formatting) button.hidden = !on;
		for (const line of toolbar.querySelectorAll<HTMLElement>("[data-text-editor-separator]"))
			line.hidden = !on;
		markdownButton?.setAttribute("aria-pressed", String(!on));
		// The toolbar keeps one stop for Tab, on a button that shows.
		if (!buttons.some((button) => button.tabIndex === 0 && !button.hidden)) {
			for (const button of buttons) button.tabIndex = -1;
			const first = buttons.find((button) => !button.hidden);
			if (first) first.tabIndex = 0;
		}
		if (focus) (on ? area : textarea).focus();
	};

	try {
		document.execCommand("defaultParagraphSeparator", false, "p");
	} catch {
		// Older browsers make <div>s; those are read as paragraphs too.
	}
	toolbar.hidden = false;
	visual(remembered() !== "markdown");

	// --- Toolbar: one stop for Tab, arrows between its buttons.
	const visible = () => buttons.filter((button) => !button.hidden);
	const focusButton = (button: HTMLButtonElement | undefined) => {
		if (!button) return;
		for (const other of buttons) other.tabIndex = other === button ? 0 : -1;
		button.focus();
	};
	toolbar.addEventListener("keydown", (event) => {
		const list = visible();
		const at = list.indexOf(document.activeElement as HTMLButtonElement);
		if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
			event.preventDefault();
			const step = event.key === "ArrowRight" ? 1 : -1;
			focusButton(list[(at + step + list.length) % list.length]);
		} else if (event.key === "Home" || event.key === "End") {
			event.preventDefault();
			focusButton(event.key === "Home" ? list[0] : list[list.length - 1]);
		} else if (event.key === "Escape" && !area.hidden) {
			event.preventDefault();
			area.focus();
		}
	});

	// --- What the selection is in, shown as pressed buttons.
	const within = (tags: string[]): HTMLElement | null => {
		const selection = getSelection();
		let node: Node | null = selection?.anchorNode ?? null;
		if (!node || !area.contains(node)) return null;
		while (node && node !== area) {
			if (node instanceof HTMLElement && tags.includes(node.tagName)) return node;
			node = node.parentNode;
		}
		return null;
	};
	const states: Record<string, () => boolean> = {
		bold: () => within(["B", "STRONG"]) !== null,
		italic: () => within(["I", "EM"]) !== null,
		code: () => within(["CODE"]) !== null && within(["PRE"]) === null,
		link: () => within(["A"]) !== null,
		heading: () => within(["H1", "H2"]) !== null,
		subheading: () => within(["H3", "H4", "H5", "H6"]) !== null,
		bullets: () => within(["UL"]) !== null,
		numbers: () => within(["OL"]) !== null,
		callout: () => within(["BLOCKQUOTE"]) !== null,
		codeblock: () => within(["PRE"]) !== null,
	};
	const showState = () => {
		for (const button of formatting) {
			const state = states[button.dataset.command ?? ""];
			if (state) button.setAttribute("aria-pressed", String(state()));
		}
	};
	// Where the text was left, for a button pressed from the keyboard.
	let last: Range | null = null;
	document.addEventListener("selectionchange", () => {
		const selection = getSelection();
		if (!selection || selection.rangeCount === 0 || !area.contains(selection.anchorNode)) return;
		last = selection.getRangeAt(0).cloneRange();
		showState();
	});

	const keepSelection = () => {
		const selection = getSelection();
		saved =
			selection && selection.rangeCount > 0 && area.contains(selection.anchorNode)
				? selection.getRangeAt(0).cloneRange()
				: null;
	};
	const restoreSelection = () => {
		area.focus();
		const selection = getSelection();
		if (saved && selection) {
			selection.removeAllRanges();
			selection.addRange(saved);
		}
	};

	const run = (command: string, value?: string) => {
		document.execCommand(command, false, value);
		sync();
		showState();
	};

	/** A block style on, or back to a paragraph when it is on already. */
	const block = (tag: string, on: boolean) => {
		if (!on) {
			run("formatBlock", `<${tag}>`);
			// A new callout or block of code gets its kind or filename to fill in.
			const made = within([tag.toUpperCase()]);
			if (made?.tagName === "BLOCKQUOTE") kindChoice(made);
			if (made?.tagName === "PRE") filenameField(made);
			return;
		}
		within(["PRE"])?.querySelector(":scope > input")?.remove();
		const quote = tag === "blockquote" ? within(["BLOCKQUOTE"]) : null;
		if (quote) {
			// Out of a callout: its paragraphs stay, without it.
			quote.querySelector(":scope > select")?.remove();
			const paragraphs = [...quote.childNodes];
			quote.replaceWith(...paragraphs);
			sync();
			showState();
			return;
		}
		run("formatBlock", "<p>");
	};

	const toggleCode = () => {
		const code = within(["CODE"]);
		if (code && !within(["PRE"])) {
			code.replaceWith(document.createTextNode(code.textContent ?? ""));
			sync();
			showState();
			return;
		}
		const text = getSelection()?.toString() ?? "";
		if (!text || text.includes("\n")) return;
		run("insertHTML", `<code>${escapeHtml(text)}</code>`);
	};

	// --- The dialog for a link, a picture or a video.
	const field = (name: string) =>
		dialog.querySelector<HTMLElement>(`[data-dialog-field="${name}"]`);
	const input = (name: string) =>
		dialog.querySelector<HTMLInputElement>(`[data-dialog-input="${name}"]`);
	const dialogTitle = dialog.querySelector<HTMLElement>("[data-dialog-title]");
	const dialogProblem = dialog.querySelector<HTMLElement>("[data-dialog-problem]");
	const removeButton = dialog.querySelector<HTMLButtonElement>('[data-dialog-action="remove"]');
	let asking: "link" | "picture" | "video" = "link";

	const ask = (kind: typeof asking) => {
		keepSelection();
		asking = kind;
		const link = kind === "link" ? within(["A"]) : null;
		const titles = { link: "Link", picture: "Picture", video: "Video" };
		if (dialogTitle) dialogTitle.textContent = titles[kind];
		const address = input("address");
		const words = input("words");
		if (address) {
			address.value = link?.getAttribute("href") ?? "";
			address.placeholder = "https://";
		}
		if (words) words.value = "";
		const caption = input("caption");
		if (caption) caption.value = "";
		const captionField = field("caption");
		if (captionField) captionField.hidden = kind !== "picture";
		const wordsField = field("words");
		const wordsLabel = wordsField?.querySelector("label");
		if (wordsField)
			wordsField.hidden =
				kind === "video" || (kind === "link" && Boolean(link || getSelection()?.toString()));
		if (wordsLabel) wordsLabel.textContent = kind === "picture" ? "What it shows" : "Words to link";
		const hint = dialog.querySelector<HTMLElement>("[data-dialog-hint]");
		if (hint) {
			hint.textContent =
				kind === "picture"
					? "An https address of an image. Say what it shows for people who cannot see it."
					: kind === "video"
						? "A YouTube, Vimeo, Loom or Wistia page, or an https link to a video file. It plays where it is put."
						: "An http or https address.";
		}
		if (removeButton) removeButton.hidden = !link;
		dialogProblem?.setAttribute("hidden", "");
		dialog.showModal();
		address?.focus();
	};

	const answer = () => {
		const address = input("address")?.value ?? "";
		const words = (input("words")?.value ?? "").trim();
		const refuse = (text: string) => {
			if (dialogProblem) {
				dialogProblem.textContent = text;
				dialogProblem.hidden = false;
			}
			input("address")?.focus();
		};
		if (asking === "video") {
			const url = videoAddress(address);
			if (!url)
				return refuse("That address does not play as a video here. Use a link for it instead.");
			dialog.close();
			restoreSelection();
			const figure = videoFigure(url).outerHTML;
			run("insertHTML", `${figure}<p><br></p>`);
			return;
		}
		const safe = safeAddress(address, asking === "picture");
		if (!safe) {
			return refuse(
				asking === "picture"
					? "Write an address that starts with https://."
					: "Write an address that starts with https:// or http://.",
			);
		}
		dialog.close();
		restoreSelection();
		if (asking === "picture") {
			const caption = (input("caption")?.value ?? "").replace(/\s+/g, " ").trim();
			run("insertHTML", picture(safe, words, caption).outerHTML);
			return;
		}
		const link = within(["A"]);
		if (link) {
			link.setAttribute("href", safe);
			sync();
		} else if (getSelection()?.toString()) {
			run("createLink", safe);
		} else {
			run("insertHTML", `<a href="${escapeHtml(safe)}">${escapeHtml(words || safe)}</a>`);
		}
	};

	dialog.addEventListener("click", (event) => {
		const action = (event.target as Element | null)?.closest<HTMLElement>("[data-dialog-action]")
			?.dataset.dialogAction;
		if (action === "cancel") {
			dialog.close();
			restoreSelection();
		} else if (action === "ok") {
			answer();
		} else if (action === "remove") {
			dialog.close();
			restoreSelection();
			const link = within(["A"]);
			if (link) {
				link.replaceWith(...link.childNodes);
				sync();
				showState();
			}
		}
	});
	// Enter in a field of the dialog answers it, instead of sending the page's
	// form; on a button, it presses that button.
	dialog.addEventListener("keydown", (event) => {
		if (event.key === "Enter" && (event.target as Element | null)?.tagName === "INPUT") {
			event.preventDefault();
			answer();
		}
	});

	const commands: Record<string, (pressed: boolean) => void> = {
		bold: () => run("bold"),
		italic: () => run("italic"),
		code: toggleCode,
		link: () => ask("link"),
		heading: (on) => block("h2", on),
		subheading: (on) => block("h3", on),
		bullets: () => run("insertUnorderedList"),
		numbers: () => run("insertOrderedList"),
		callout: (on) => block("blockquote", on),
		codeblock: (on) => block("pre", on),
		picture: () => ask("picture"),
		video: () => ask("video"),
	};

	toolbar.addEventListener("mousedown", (event) => {
		// Pressing a button keeps the selection in the text.
		if ((event.target as Element | null)?.closest("button")) event.preventDefault();
	});
	toolbar.addEventListener("click", (event) => {
		const button = (event.target as Element | null)?.closest<HTMLButtonElement>("button");
		const command = button?.dataset.command;
		if (!button || !command) return;
		if (command === "markdown") {
			const markdown = button.getAttribute("aria-pressed") !== "true";
			remember(markdown ? "markdown" : "visual");
			visual(!markdown, true);
			return;
		}
		const pressed = button.getAttribute("aria-pressed") === "true";
		// Back to the text, where it was: a button pressed from the keyboard
		// took the focus, and the change is made where the text was left.
		area.focus();
		const selection = getSelection();
		let range = last;
		if (!range || !area.contains(range.startContainer)) {
			range = document.createRange();
			range.selectNodeContents(area.lastElementChild ?? area);
			range.collapse(false);
		}
		selection?.removeAllRanges();
		selection?.addRange(range);
		commands[command]?.(pressed);
	});

	area.addEventListener("input", sync);
	area.addEventListener("keydown", (event) => {
		// In a callout's kind or a filename: keys are theirs, and Enter does not send the page.
		if (event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) {
			if (event.key === "Enter") event.preventDefault();
			return;
		}
		if (event.altKey && event.key === "F10") {
			event.preventDefault();
			// selectionchange arrives after the keys already sent: take the caret now.
			const selection = getSelection();
			if (selection && selection.rangeCount > 0 && area.contains(selection.anchorNode))
				last = selection.getRangeAt(0).cloneRange();
			focusButton(visible().find((button) => button.tabIndex === 0) ?? visible()[0]);
			return;
		}
		if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
		const key = event.key.toLowerCase();
		const shortcut = { b: "bold", i: "italic", e: "code", k: "link" }[key];
		if (!shortcut) return;
		event.preventDefault();
		commands[shortcut]?.(false);
	});

	// Pasted text keeps what the pages can show of it, and nothing else.
	area.addEventListener("paste", (event) => {
		if (event.target instanceof HTMLInputElement) return;
		const data = event.clipboardData;
		if (!data || within(["PRE"])) {
			if (data) {
				event.preventDefault();
				document.execCommand("insertText", false, data.getData("text/plain"));
			}
			return;
		}
		event.preventDefault();
		const html = data.getData("text/html");
		if (!html) {
			document.execCommand("insertText", false, data.getData("text/plain"));
			return;
		}
		// Read in a document of its own: nothing in it runs or loads.
		const pasted = new DOMParser().parseFromString(html, "text/html").body;
		const blocks = cleanDocument(blocksOf(pasted));
		const holder = document.createElement("div");
		const only = blocks.length === 1 && blocks[0]?.type === "paragraph" ? blocks[0] : null;
		if (only) lines(only.lines, holder);
		else for (const piece of blocks) holder.appendChild(blockNode(piece));
		document.execCommand("insertHTML", false, holder.innerHTML);
	});

	// The box may be required: say so beside the editor, which is what shows.
	textarea.addEventListener("invalid", (event) => {
		if (textarea.hidden) {
			event.preventDefault();
			area.setAttribute("aria-invalid", "true");
			problem?.removeAttribute("hidden");
			area.focus();
		}
	});

	// Sent unedited, the box keeps its text exactly as it came.
	textarea.form?.addEventListener(
		"submit",
		() => {
			if (edited && textarea.hidden) textarea.value = markdownOf(area);
		},
		{ capture: true },
	);
}

function setUpAll(): void {
	for (const root of document.querySelectorAll<HTMLElement>("[data-text-editor]")) setUp(root);
}

document.addEventListener("astro:page-load", setUpAll);
setUpAll();
