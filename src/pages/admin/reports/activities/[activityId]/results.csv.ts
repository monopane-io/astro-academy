import type { APIRoute } from "astro";
import { resultsCsv } from "../../../../../lib/admin/results";

/** A quiz's or package's results as CSV, made by Monopane. */
export const GET: APIRoute = (context) => resultsCsv(context);
