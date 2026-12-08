/**
 * Embedded pages and link cards: what a lesson shows of an `embed` activity
 * and of a link presented as a template, with no markup.
 *
 * An embed is a page hosted somewhere else (a game, a simulation, an
 * interactive explainer) that the lesson shows in a frame. The site stores
 * nothing of it and passes it nothing about the user: no token, no ID, no
 * email address in its address, and no referrer.
 */

/**
 * The `sandbox` of an embedded page's frame: scripts, its own storage and
 * cookies (allow-same-origin: the page is on its own address, never this
 * site's), forms, and new windows. It may not move this page elsewhere (no
 * allow-top-navigation) or open dialogs over it.
 */
export const EMBED_FRAME_SANDBOX = [
	"allow-scripts",
	"allow-same-origin",
	"allow-forms",
	"allow-popups",
	"allow-popups-to-escape-sandbox",
].join(" ");

/** The `allow` of an embedded page's frame: full screen, nothing else. */
export const EMBED_FRAME_ALLOW = "fullscreen";

/** The frame's height when the activity does not give one, in pixels. */
export const EMBED_FRAME_HEIGHT = 600;

export interface EmbedFrame {
	url: string;
	/** What the page's Content-Security-Policy lets it frame: this origin, no more. */
	origin: string;
	height: number;
}

type Config = Record<string, unknown>;

/**
 * A frame of the page at `address`, or null unless it is https with no user
 * name or password in it. Its height is `height` within 200 to 2000 pixels,
 * or `fallback`. Embeds and embedded labs (lib/labs.ts) both use it.
 */
export function httpsFrame(address: unknown, height: unknown, fallback: number): EmbedFrame | null {
	if (typeof address !== "string") return null;
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return null;
	}
	if (url.protocol !== "https:" || url.username || url.password) return null;
	return {
		url: url.toString(),
		origin: url.origin,
		height:
			typeof height === "number" && Number.isFinite(height)
				? Math.round(Math.min(2000, Math.max(200, height)))
				: fallback,
	};
}

/** An embed's frame, or null unless its address is an https one. */
export function embedFrame(config: Config | undefined): EmbedFrame | null {
	return httpsFrame(config?.url, config?.height, EMBED_FRAME_HEIGHT);
}

export interface LinkCard {
	/** The button's text: the activity's own, or "Open" when only a picture is set. */
	buttonLabel: string;
	/** An https picture of what the link opens, or null. */
	imageUrl: string | null;
}

/**
 * How a link is presented as a template: a card with a picture and a button,
 * when the activity sets a button label or a picture. Null shows the bare
 * address, as a link without either always has.
 */
export function linkCard(config: Config | undefined): LinkCard | null {
	const label = typeof config?.buttonLabel === "string" ? config.buttonLabel.trim() : "";
	const image =
		typeof config?.imageUrl === "string" && /^https:\/\//.test(config.imageUrl)
			? config.imageUrl
			: null;
	if (!label && !image) return null;
	return { buttonLabel: label || "Open", imageUrl: image };
}
