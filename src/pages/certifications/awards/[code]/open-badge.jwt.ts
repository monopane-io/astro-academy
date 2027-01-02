import type { APIRoute } from "astro";
import { awardBadgeFile } from "../../../../lib/certifications";

/** Public: the award as a signed Open Badge file, linked from the award's page. */
export const GET: APIRoute = (context) => awardBadgeFile(context);
