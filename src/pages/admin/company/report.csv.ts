import type { APIRoute } from "astro";
import { COMPANY_PATH } from "../../../lib/admin/company";
import { reportCsv } from "../../../lib/admin/training";

/** My company's training report as CSV: Monopane holds it to the company. */
export const GET: APIRoute = (context) => reportCsv(context, COMPANY_PATH);
