import type { APIRoute } from "astro";
import { gradingFile } from "../../../../../lib/admin/grading";

/** A file of a hand-in, opened through Monopane's five-minute address. */
export const GET: APIRoute = (context) => gradingFile(context);
