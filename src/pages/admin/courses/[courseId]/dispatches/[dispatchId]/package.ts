import type { APIRoute } from "astro";
import { dispatchPackage } from "../../../../../../lib/admin/dispatches";

/** A dispatch's SCORM package, downloaded with the admin's own token. */
export const GET: APIRoute = (context) => dispatchPackage(context);
