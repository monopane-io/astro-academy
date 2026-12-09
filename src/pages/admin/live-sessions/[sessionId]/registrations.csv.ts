import type { APIRoute } from "astro";
import { registrationsFile } from "../../../../lib/admin/live-sessions";

/** A session's registrations and attendance as CSV, as Monopane makes it. */
export const GET: APIRoute = (context) => registrationsFile(context);
