import type { APIRoute } from "astro";
import { feedbackCsv } from "../../../lib/admin/surveys";

/** Every answer to the survey after a course as CSV, made by Monopane. */
export const GET: APIRoute = (context) => feedbackCsv(context);
