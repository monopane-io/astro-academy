import type { APIRoute } from "astro";
import { reportCsv } from "../../../lib/admin/training";

/** The training report as CSV, made by Monopane, as of the date asked for. */
export const GET: APIRoute = (context) => reportCsv(context);
