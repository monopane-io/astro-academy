import type { APIRoute } from "astro";
import { sessionCalendarFile } from "../../../../../lib/pages";

/** "Add to calendar": a live session's calendar file, for the person who holds a place in it. */
export const GET: APIRoute = (context) => sessionCalendarFile(context);
