import * as workers from "cloudflare:workers";
import type { APIRoute } from "astro";
import { type PageCache, forgetKeptPages } from "../../lib/pages";

/** Workers Cache, where the host keeps this site's pages in front of it; missing where there is none. */
const pageCache = (workers as { cache?: PageCache }).cache;

/** Monopane asks this after closing the academy (lib/pages.ts). */
export const POST: APIRoute = ({ locals }) => forgetKeptPages(locals.config, pageCache);
