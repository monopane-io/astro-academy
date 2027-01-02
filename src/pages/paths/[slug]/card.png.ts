import type { APIRoute } from "astro";
import { cardReply } from "../../../lib/card";
import { getPublishedPath } from "../../../lib/monopane";

/** A learning path's social card: its title on its cover (src/lib/card.ts). */
export const GET: APIRoute = async ({ params, locals }) => {
	// Off with the academy's paths, even for someone its page opens for: a card is public.
	if (!locals.settings.features.paths) return new Response("Not found", { status: 404 });
	const path = await getPublishedPath(params.slug ?? "");
	if (!path) return new Response("Not found", { status: 404 });
	return cardReply(locals, path.title, path.id);
};
