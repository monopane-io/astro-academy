import type { APIRoute } from "astro";
import { seatsCsvFile } from "../../lib/pages";

/** A purchase's seats as CSV, for the user who bought them: code, link, where it went. */
export const GET: APIRoute = (context) => seatsCsvFile(context);
