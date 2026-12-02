import type { APIRoute } from "astro";
import { openBadgeFile } from "../../../lib/pages";

/** Public: the credential as a signed Open Badge file, linked from the credential's page. */
export const GET: APIRoute = (context) => openBadgeFile(context);
