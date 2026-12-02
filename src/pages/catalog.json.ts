import type { APIRoute } from "astro";
import { catalogFile } from "../lib/pages";

export const GET: APIRoute = (context) => catalogFile(context, "json");
