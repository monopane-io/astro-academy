import type { APIRoute } from "astro";
import { accessCodesCsv } from "../../../../lib/admin/access-codes";

/** Every code of an access code as CSV, made by Monopane. */
export const GET: APIRoute = (context) => accessCodesCsv(context);
