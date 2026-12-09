import type { APIRoute } from "astro";
import { trendsCsv } from "../../../lib/admin/reports";

/** One row a week or month as CSV, made by Monopane. */
export const GET: APIRoute = (context) => trendsCsv(context);
