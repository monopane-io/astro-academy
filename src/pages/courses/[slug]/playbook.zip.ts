import type { APIRoute } from "astro";
import { playbookDownload } from "../../../lib/pages";

export const GET: APIRoute = (context) => playbookDownload(context);
