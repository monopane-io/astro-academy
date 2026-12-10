import type { APIRoute } from "astro";
import { handInFile } from "../../../../../../lib/pages";

/** A file the signed-in person handed in, opened through Monopane's five-minute address. */
export const GET: APIRoute = (context) => handInFile(context);
