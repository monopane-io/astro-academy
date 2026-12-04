/**
 * Reports, for the admin area: how many people are enrolled in each course
 * and learning path, how many are in progress, completed or dropped, and
 * the share who completed. The numbers are Monopane's own, as it counts
 * them (its completions report), never counted again here; the CSV is
 * Monopane's too, handed on as it made it, with every cell a spreadsheet
 * would run as a formula made safe.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminPage, minutesLeft } from "./content";
import { signedIn } from "./pages";

interface Counts {
	title: string;
	status: "draft" | "published" | "archived";
	totalEnrollments: number;
	activeEnrollments: number;
	completedEnrollments: number;
	droppedEnrollments: number;
	completionRate: number;
}
interface ApiReport {
	courses: (Counts & { courseId: string })[];
	paths: (Counts & { pathId: string })[];
}

export interface ReportRow {
	title: string;
	/** "Draft" or "Archived"; null for a published one. */
	state: string | null;
	enrolled: number;
	inProgress: number;
	completed: number;
	dropped: number;
	/** "50%", or "None yet" with nobody enrolled. */
	rate: string;
	/** The people in it, on the people page. */
	peopleHref: string | null;
	/** The course or path in the editor. */
	href: string;
}

export interface ReportsData extends AdminPage {
	totals: { label: string; value: string; hint?: string }[];
	courses: ReportRow[];
	paths: ReportRow[];
	csvHref: string;
}

const percent = (rate: number) => `${Math.round(rate * 100)}%`;
const STATE: Record<string, string> = { draft: "Draft", archived: "Archived" };

function row(counts: Counts, href: string, peopleHref: string | null): ReportRow {
	return {
		title: counts.title,
		state: STATE[counts.status] ?? null,
		enrolled: counts.totalEnrollments,
		inProgress: counts.activeEnrollments,
		completed: counts.completedEnrollments,
		dropped: counts.droppedEnrollments,
		rate: counts.totalEnrollments === 0 ? "None yet" : percent(counts.completionRate),
		peopleHref,
		href,
	};
}

export function reportsPage(context: PageContext): Promise<PageResult<ReportsData>> {
	return signedIn(context, async (api, session) => {
		const report = await api.get<ApiReport>("/completions", { limit: 1 });
		const sum = (key: keyof Counts) =>
			report.courses.reduce((total, course) => total + Number(course[key]), 0);
		const kept = sum("totalEnrollments") - sum("droppedEnrollments");
		return {
			totals: [
				{ label: "Enrolled in courses", value: String(sum("totalEnrollments")) },
				{ label: "In progress", value: String(sum("activeEnrollments")) },
				{
					label: "Completed",
					value: String(sum("completedEnrollments")),
					hint:
						kept > 0
							? `${percent(sum("completedEnrollments") / kept)} of those not dropped`
							: undefined,
				},
				{ label: "Dropped", value: String(sum("droppedEnrollments")) },
			],
			courses: report.courses.map((course) =>
				row(
					course,
					`/admin/courses/${course.courseId}`,
					course.totalEnrollments > 0 ? `/admin/users?course=${course.courseId}` : null,
				),
			),
			paths: report.paths.map((path) => row(path, `/admin/paths/${path.pathId}`, null)),
			csvHref: "/admin/reports/completions.csv",
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Every enrolment as CSV, from Monopane as it made it, handed on as a download. */
export async function completionsCsv(context: PageContext): Promise<Response> {
	const result = await signedIn(context, async (api) => {
		const file = await api.download("/completions", {}, "text/csv");
		return new Response(file.body, {
			headers: {
				"Content-Type": file.headers.get("Content-Type") ?? "text/csv; charset=utf-8",
				"Content-Disposition":
					file.headers.get("Content-Disposition") ?? 'attachment; filename="completions.csv"',
			},
		});
	});
	return result.response ?? new Response("Not found", { status: 404 });
}
