import type { APIRoute } from "astro";
import { completionsCsv } from "../../../lib/admin/reports";

/** Every enrolment in a course or path as CSV, made by Monopane. */
export const GET: APIRoute = (context) => completionsCsv(context);
