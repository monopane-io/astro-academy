import type { APIRoute } from "astro";
import { cardReply } from "../lib/card";

/** The academy's social card, for every page that has none of its own (src/lib/card.ts). */
export const GET: APIRoute = ({ locals }) =>
	cardReply(locals, locals.config.tagline || locals.config.siteName, locals.config.siteName);
