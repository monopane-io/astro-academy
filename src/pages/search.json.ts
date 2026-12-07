import type { APIRoute } from "astro";
import { searchFile } from "../lib/pages";

export const GET: APIRoute = (context) => searchFile(context);
