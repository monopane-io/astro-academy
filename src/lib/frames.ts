/**
 * What a user page may show in a frame, as its Content-Security-Policy says:
 * this site, the video hosts src/lib/video.ts embeds, and the project's two
 * addresses at Monopane, apart from this site: its content address
 * (`<project ID with - for _>--content.monopane.dev`) and the one its SCORM
 * packages play on (`...--scorm.monopane.dev`). The page may frame those
 * addresses, and the policy gives it nothing else.
 *
 * Every page says so, not only a lesson's: the site swaps pages in place,
 * and the browser keeps the policy of the page it loaded first.
 */

/** The players src/lib/video.ts makes embed addresses for. */
export const VIDEO_EMBED_ORIGINS = [
	"https://www.youtube-nocookie.com",
	"https://player.vimeo.com",
	"https://www.loom.com",
	"https://fast.wistia.net",
];

/** An address's origin when it is an http(s) one; null for anything else. */
export function frameOrigin(address: string): string | null {
	try {
		const url = new URL(address);
		return url.protocol === "https:" || url.protocol === "http:" ? url.origin : null;
	} catch {
		return null;
	}
}

/**
 * The project's content and SCORM addresses, worked out from its ID and the
 * API's address: `https://<label>.monopane.dev` for Monopane's own API, and
 * `<scheme>://<label>.<API host>` for one on a developer's machine
 * (`http://<label>.localhost:8787`), as Monopane serves them there.
 */
export function contentOrigins(projectId: string, apiUrl: string): string[] {
	const match = /^(prj|tnt)_([a-z0-9]+)$/.exec(projectId);
	if (!match) return [];
	try {
		const api = new URL(apiUrl);
		return ["content", "scorm"].map((ending) => {
			const label = `${match[1]}-${match[2]}--${ending}`;
			if (api.hostname === "api.monopane.io") return `https://${label}.monopane.dev`;
			return `${api.protocol}//${label}.${api.host}`;
		});
	} catch {
		return [];
	}
}

/** The Content-Security-Policy of a user page that frames these origins besides the video hosts. */
export function frameSourcePolicy(origins: string[]): string {
	const extra = origins.map(frameOrigin).filter((origin): origin is string => origin !== null);
	return `frame-src 'self' ${[...new Set([...VIDEO_EMBED_ORIGINS, ...extra])].join(" ")}`;
}

/** What a SCORM player tells the page it is in (postMessage), when it is one. */
export type PlayerMessage =
	| { type: "size"; height: number }
	| { type: "saved"; status: string; final: boolean }
	| { type: "save-failed" }
	| { type: "stopped" };

/** A message from a player, checked; null for anything else. */
export function playerMessage(data: unknown): PlayerMessage | null {
	if (typeof data !== "object" || data === null) return null;
	const message = data as Record<string, unknown>;
	if (message.source !== "monopane-player") return null;
	if (
		message.type === "size" &&
		typeof message.height === "number" &&
		Number.isFinite(message.height)
	) {
		return { type: "size", height: message.height };
	}
	if (message.type === "saved") {
		return {
			type: "saved",
			status: typeof message.status === "string" ? message.status : "",
			final: message.final === true,
		};
	}
	if (message.type === "save-failed" || message.type === "stopped") return { type: message.type };
	return null;
}

/** The height to give a player's frame: what its content asks for, within reason. */
export function playerHeight(asked: number): number {
	return Math.round(Math.min(4000, Math.max(360, asked)));
}
