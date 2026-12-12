/**
 * Reports, for the admin area: how many people are enrolled in each course
 * and learning path, how many are in progress, completed or dropped, and
 * the share who completed (Completions); and how many enrolled, completed,
 * were active and earned a certificate each week or month (Trends). Both
 * narrow to a client company, a department, a location or a manager's team.
 * The numbers are Monopane's own, as it counts them, never counted again
 * here; the CSVs are Monopane's too, handed on as it made them, with every
 * cell a spreadsheet would run as a formula made safe.
 */
import type { PageContext, PageResult } from "../pages";
import type { AdminApi } from "./api";
import { type AdminPage, download, errorMessage, mayChange, minutesLeft, signedIn } from "./pages";
import { managerNamed } from "./work";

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

// --- Who: a client company, a department, a location, a manager's team ---------------

/** The narrowing both tabs share, as the address carries it. */
interface Who {
	company: string;
	department: string;
	location: string;
	manager: string;
}

/** What the filters of a report show. */
export interface WhoFilters {
	/** The client companies to choose from: the academy's single sign-on, when there is one. */
	companies: { value: string; label: string }[];
	company: string;
	department: string;
	location: string;
	/** Reached from a manager's page: whose team, and the same report without it. */
	team: { name: string; clearHref: string } | null;
	/** What the form keeps that it does not show (the team). */
	keep: Record<string, string>;
	/** The report with no filter, when one is in use. */
	clearHref: string | null;
}

/** `path` with the values that are set, as its query. */
export function withQuery(path: string, values: Record<string, string>): string {
	const query = new URLSearchParams(Object.entries(values).filter(([, value]) => value)).toString();
	return query ? `${path}?${query}` : path;
}

/**
 * The narrowing asked for, kept only where Monopane knows it: a company of
 * this academy's single sign-on (for someone who may see those), a manager
 * who is still here. Two reads, at once. `other` is the rest of the page's
 * address (the range, the course), which its links keep.
 */
async function whoOf(
	context: PageContext,
	api: AdminApi,
	path: string,
	other: Record<string, string> = {},
): Promise<{ who: Who; filters: WhoFilters }> {
	const asked = context.url.searchParams;
	const text = (name: string, max: number) => (asked.get(name) ?? "").trim().slice(0, max);
	const [connections, teamName] = await Promise.all([
		mayChange(context, "project.sso.read").then((seesCompanies) =>
			seesCompanies
				? api
						.get<{ data: { id: string; name: string }[] }>("/sso/connections")
						.then((list) => list.data)
				: [],
		),
		managerNamed(api, text("manager", 100)),
	]);
	const askedCompany = text("company", 100);
	const who: Who = {
		company: connections.some((known) => known.id === askedCompany) ? askedCompany : "",
		department: text("department", 200),
		location: text("location", 200),
		manager: teamName ? text("manager", 100) : "",
	};
	const narrowed = Boolean(who.company || who.department || who.location || who.manager);
	return {
		who,
		filters: {
			companies: connections
				.map((known) => ({ value: known.id, label: known.name }))
				.sort((a, b) => a.label.localeCompare(b.label)),
			company: who.company,
			department: who.department,
			location: who.location,
			team:
				who.manager && teamName
					? { name: teamName, clearHref: withQuery(path, { ...other, ...who, manager: "" }) }
					: null,
			keep: who.manager ? { manager: who.manager } : {},
			clearHref: narrowed ? withQuery(path, other) : null,
		},
	};
}

/** The narrowing as Monopane's reports take it. */
const whoQuery = (who: Who) => ({
	connectionId: who.company || undefined,
	department: who.department || undefined,
	location: who.location || undefined,
	managerId: who.manager || undefined,
});

// --- Completions -----------------------------------------------------------------------

export interface ReportsData extends AdminPage {
	totals: { label: string; value: string; hint?: string }[];
	courses: ReportRow[];
	paths: ReportRow[];
	csvHref: string;
	filters: WhoFilters;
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
		const asked = context.url.searchParams;
		const text = (name: string, max: number) => (asked.get(name) ?? "").trim().slice(0, max);
		// The counts alone: no enrolment is read row by row. With no team or
		// company in the address there is nothing to check first, so they start
		// with the filters' reads.
		const counts = (who: Who) => api.get<ApiReport>("/completions", { limit: 0, ...whoQuery(who) });
		const early =
			text("company", 100) || text("manager", 100)
				? null
				: counts({
						company: "",
						department: text("department", 200),
						location: text("location", 200),
						manager: "",
					});
		early?.catch(() => {});
		const { who, filters } = await whoOf(context, api, "/admin/reports");
		const report = await (early ?? counts(who));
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
					course.totalEnrollments > 0
						? withQuery("/admin/users", { course: course.courseId, ...who })
						: null,
				),
			),
			paths: report.paths.map((path) => row(path, `/admin/paths/${path.pathId}`, null)),
			csvHref: withQuery("/admin/reports/completions.csv", { ...who }),
			filters,
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Every enrolment the filters keep, as CSV, from Monopane as it made it, handed on as a download. */
export const completionsCsv = (context: PageContext): Promise<Response> =>
	download(
		context,
		"/admin/reports",
		(api) => api.download("/completions", whoQuery(whoFrom(context.url)), "text/csv"),
		"text/csv; charset=utf-8",
		"completions.csv",
	);

/** The narrowing of a download's address, as sent: Monopane refuses what it does not know. */
const whoFrom = (asked: URL): Who => ({
	company: asked.searchParams.get("company") ?? "",
	department: asked.searchParams.get("department") ?? "",
	location: asked.searchParams.get("location") ?? "",
	manager: asked.searchParams.get("manager") ?? "",
});

// --- Trends ----------------------------------------------------------------------------

interface ApiTrends {
	period: "week" | "month";
	activeUsersSince: string | null;
	points: {
		start: string;
		enrollments: number;
		completions: number;
		credentials: number;
		activeUsers: number | null;
	}[];
}

/** The ranges to choose from: weeks or months, back from today. */
export const TREND_RANGES = [
	{ value: "", label: "Last 12 weeks", period: "week", count: 12 },
	{ value: "26w", label: "Last 26 weeks", period: "week", count: 26 },
	{ value: "12m", label: "Last 12 months", period: "month", count: 12 },
	{ value: "24m", label: "Last 24 months", period: "month", count: 24 },
] as const;

export interface TrendChart {
	title: string;
	/** What it shows: "Enrolments each week". */
	label: string;
	/** The latest week or month, as a sentence says it: "the week of 7 Dec 2026". */
	latest: string;
	points: { label: string; value: number | null }[];
}

export interface TrendsData extends AdminPage {
	ranges: { value: string; label: string }[];
	range: string;
	/** Every course and path, to narrow to one. */
	targets: { value: string; label: string }[];
	target: string;
	periodLabel: string;
	charts: TrendChart[];
	/**
	 * When some weeks or months came before active learners were counted: the
	 * first day counted, or "" when none is yet; null when all are counted.
	 */
	recordedSince: string | null;
	csvHref: string;
	filters: WhoFilters;
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const WEEK = new Intl.DateTimeFormat("en-GB", {
	day: "numeric",
	month: "short",
	year: "numeric",
	timeZone: "UTC",
});
const MONTH = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const LONG = new Intl.DateTimeFormat("en-GB", { dateStyle: "long", timeZone: "UTC" });

/** The first day of the range: the week or month `count - 1` before this one. */
function rangeStart(period: "week" | "month", count: number, today: Date): string {
	const from =
		period === "week"
			? new Date(today.getTime() - (count - 1) * 7 * 86_400_000)
			: new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (count - 1), 1));
	return from.toISOString().slice(0, 10);
}

/** The range, the course or path, and the narrowing, as the address carries them. */
const trendsAsked = (asked: URL) => ({
	range:
		TREND_RANGES.find((known) => known.value === asked.searchParams.get("range")) ??
		TREND_RANGES[0],
	target: asked.searchParams.get("of") ?? "",
});

/** The trends query Monopane takes, for the page and its download. */
function trendsQuery(asked: URL, who: Who, today = new Date()) {
	const { range, target } = trendsAsked(asked);
	const [kind, id] = target.split(":");
	return {
		period: range.period,
		from: rangeStart(range.period, range.count, today),
		courseId: kind === "course" ? id : undefined,
		pathId: kind === "path" ? id : undefined,
		...whoQuery(who),
	};
}

export function trendsPage(context: PageContext): Promise<PageResult<TrendsData>> {
	return signedIn(context, async (api, session) => {
		const { range, target: askedTarget } = trendsAsked(context.url);
		// The courses and paths to choose from: the completions report's names, alone.
		const [names, chosen] = await Promise.all([
			api.get<ApiReport>("/completions", { limit: 0 }),
			whoOf(context, api, "/admin/reports/trends", {
				range: range.value,
				of: askedTarget,
			}),
		]);
		const targets = [
			...names.courses.map((course) => ({
				value: `course:${course.courseId}`,
				label: course.title,
			})),
			...names.paths.map((path) => ({
				value: `path:${path.pathId}`,
				label: `${path.title} (path)`,
			})),
		];
		const target = targets.some((known) => known.value === askedTarget) ? askedTarget : "";
		const { who, filters } = chosen;
		const asked = new URL(context.url);
		asked.searchParams.set("of", target);
		const trends = await api.get<ApiTrends>("/trends", trendsQuery(asked, who));
		const weekly = trends.period === "week";
		const each = weekly ? "each week" : "each month";
		const name = (start: string) => (weekly ? WEEK : MONTH).format(day(start));
		const last = trends.points[trends.points.length - 1];
		const chart = (
			title: string,
			label: string,
			pick: (point: ApiTrends["points"][number]) => number | null,
		): TrendChart => ({
			title,
			label,
			latest: last ? (weekly ? `the week of ${name(last.start)}` : name(last.start)) : "",
			points: trends.points.map((point) => ({ label: name(point.start), value: pick(point) })),
		});
		const since = trends.activeUsersSince;
		const notRecorded = trends.points.some((point) => point.activeUsers === null);
		return {
			ranges: TREND_RANGES.map(({ value, label }) => ({ value, label })),
			range: range.value,
			targets,
			target,
			periodLabel: weekly ? "Week of" : "Month",
			charts: [
				chart("Enrolled", `Enrolments ${each}`, (point) => point.enrollments),
				chart("Completed", `Completions ${each}`, (point) => point.completions),
				chart("Active learners", `People who did something ${each}`, (point) => point.activeUsers),
				chart("Certificates", `Certificates earned ${each}`, (point) => point.credentials),
			],
			recordedSince: notRecorded ? (since ? LONG.format(day(since)) : "") : null,
			csvHref: withQuery("/admin/reports/trends.csv", { range: range.value, of: target, ...who }),
			filters,
			error: errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** One row a week or month, as CSV, from Monopane as it made it. */
export const trendsCsv = (context: PageContext): Promise<Response> =>
	download(
		context,
		"/admin/reports/trends",
		(api) => api.download("/trends", trendsQuery(context.url, whoFrom(context.url)), "text/csv"),
		"text/csv; charset=utf-8",
		"trends.csv",
	);
