/**
 * Moving from another learning system (`/admin/import`): the codes the old
 * system gave the courses, a file of the completions it recorded or of the
 * training still open there, and its course packages, several at once.
 *
 * A file is checked first: the page lists what each line would do, and
 * nothing changes until "Make these changes", which does exactly that, or
 * nothing if anything changed in between. A completion brought this way keeps
 * its date and counts for required training as one made here; nobody is told
 * of it and no certificate is issued for it.
 *
 * Packages go from the browser straight to Monopane, as one package does on
 * an activity's page (PackageUpload): this site asks for the addresses, the
 * page's script sends each zip, and the form then asks Monopane to check
 * them all. Each good one becomes a draft course.
 */
import { forgetContent } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import { doneMessage, go, minutesLeft, permissionsOf, signedIn, text } from "./pages";
import { plainReference } from "./plain-words";

interface ApiCourse {
	id: string;
	title: string;
}

interface ImportRow {
	row: number;
	action: "create" | "match" | "skip" | "error";
	externalId: string | null;
	courseId: string | null;
	reason: { code: string; message: string } | null;
}

interface ImportReport {
	plan: string;
	rows: number;
	created: number;
	matched: number;
	skipped: number;
	errors: number;
	ignoredColumns: string[];
	results: ImportRow[];
}

interface ImportJob {
	id: string;
	status: string;
	result: Record<string, unknown> | null;
}

type Kind = "completions" | "assignments";

/** One line of a file, as the page lists it. */
export interface ImportLine {
	line: number;
	who: string;
	course: string;
	what: string;
	refused: boolean;
}

/** A package sent, and what became of it. */
export interface PackageOutcome {
	name: string;
	/** The course it became, or its module or lesson in a course; null when it could not be used. */
	course: { id: string; title: string; href: string } | null;
	/** Whether that course was published or left a draft. */
	status: "published" | "draft" | null;
	problem: string | null;
}

export interface ImportData {
	/** May bring completions and open training. */
	canRecords: boolean;
	/** May set course codes and add packages. */
	canContent: boolean;
	whyNot: string;
	courses: { id: string; title: string; codes: string }[];
	check: {
		kind: Kind;
		counts: { name: string; value: string }[];
		lines: ImportLine[];
		more: number;
		ignored: string[];
		csv: string;
		plan: string;
		changes: boolean;
	} | null;
	outcome: { counts: { name: string; value: string }[]; running: boolean } | null;
	packages: PackageOutcome[] | null;
	done?: string;
	error?: string;
	minutesLeft: number;
}

const KINDS: Record<Kind, { path: string; noun: string }> = {
	completions: { path: "/imports/completions", noun: "completions" },
	assignments: { path: "/imports/assignments", noun: "open training" },
};

/** As large a file as Monopane takes. */
const LARGEST_FILE = 5_000_000;
const LINES_SHOWN = 200;

/** The columns of a file, as the page names them. */
const COLUMN_NAMES: Record<string, string> = {
	externalId: "reference",
	email: "email address",
	completedAt: "completion date",
	score: "score",
	certificateNumber: "certificate number",
	certificateExpiresAt: "certificate expiry date",
	dueAt: "due date",
	recurrenceMonths: "renewal months",
};

/** Why a line is not done, in words: Monopane's reason, without its names for things. */
function reasonOf(reason: ImportRow["reason"]): string {
	switch (reason?.code) {
		case "USER_NOT_FOUND":
			return "Nobody here has this email address or reference. Add the person first.";
		case "AMBIGUOUS_EMAIL":
			return "More than one person here has this email address.";
		case "COURSE_NOT_FOUND":
			return "No course here has this code. Give the course its code below.";
		case "NOT_PUBLISHED":
			return "The course is not published yet.";
		default: {
			const message = (reason?.message ?? "Cannot be done.").replace(
				/\b(externalId|email|completedAt|score|certificateNumber|certificateExpiresAt|dueAt|recurrenceMonths)\b/g,
				(name) => COLUMN_NAMES[name] ?? name,
			);
			const sentence = `${message.charAt(0).toUpperCase()}${message.slice(1)}`;
			return sentence.endsWith(".") ? sentence : `${sentence}.`;
		}
	}
}

function whatOf(kind: Kind, result: ImportRow): string {
	if (result.action === "error" || result.action === "skip") return reasonOf(result.reason);
	if (kind === "assignments") {
		const again = result.reason ? ` ${reasonOf(result.reason)}` : "";
		return `Assigns the course, due on the date given.${again}`;
	}
	return result.action === "create"
		? "Records the completion, on its date"
		: "Completes their enrollment, on its date";
}

function countsOf(kind: Kind, report: ImportReport): { name: string; value: string }[] {
	return [
		...(kind === "completions"
			? [
					{ name: "New completions", value: String(report.created) },
					{ name: "Completing an enrollment", value: String(report.matched) },
				]
			: [{ name: "Assigned", value: String(report.created) }]),
		{ name: "Nothing to do", value: String(report.skipped) },
		{ name: "Cannot be done", value: String(report.errors) },
	];
}

/** Each course's codes in the old system, by course. */
async function coursesWithCodes(api: AdminApi): Promise<ImportData["courses"]> {
	const [courses, map] = await Promise.all([
		api.all<ApiCourse>("/courses"),
		api.get<{ data: { externalCourseId: string; courseId: string }[] }>("/imports/course-map"),
	]);
	const codes = new Map<string, string[]>();
	for (const entry of map.data) {
		codes.set(entry.courseId, [...(codes.get(entry.courseId) ?? []), entry.externalCourseId]);
	}
	return courses
		.map((course) => ({
			id: course.id,
			title: course.title,
			codes: (codes.get(course.id) ?? []).join(", "),
		}))
		.sort((a, b) => a.title.localeCompare(b.title));
}

/** `/admin/import`. */
export function importHistoryPage(context: PageContext): Promise<PageResult<ImportData>> {
	return signedIn(context, async (api, session) => {
		const may = await permissionsOf(api);
		const canRecords =
			may.has("project.enrollments.write") && may.has("project.assignments.manage");
		const canContent = may.has("project.content.write");
		const data: ImportData = {
			canRecords,
			canContent,
			whyNot: "Your role in this project lets you see the site, not bring records into it.",
			courses: [],
			check: null,
			outcome: null,
			packages: null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
		// Read after a form has done its work, so the page shows what it made.
		const withCourses = async () => {
			data.courses = await coursesWithCodes(api);
			return data;
		};
		if (context.request.method !== "POST") return withCourses();
		const form = await context.request.formData();
		const action = text(form, "do");
		try {
			if (action === "save-codes") {
				if (!canContent) throw new AdminRequestFailed(400, data.whyNot);
				return await saveCodes(context, api, await coursesWithCodes(api), form);
			}
			if (action === "package-addresses") {
				// Asked by the page's script, which then sends each zip to Monopane.
				if (!canContent) return Response.json({ error: data.whyNot }, { status: 400 });
				return await packageAddresses(api, form, {});
			}
			if (action === "complete-packages") {
				if (!canContent) throw new AdminRequestFailed(400, data.whyNot);
				data.packages = await completePackages(api, text(form, "job"));
				// The page is answered, not redirected to, so signedIn does not clear it.
				forgetContent();
				return withCourses();
			}
			if (!canRecords) throw new AdminRequestFailed(400, data.whyNot);
			const kind: Kind = text(form, "kind") === "assignments" ? "assignments" : "completions";
			if (action === "apply-records") {
				const csv = String(form.get("csv") ?? "");
				const job = await api.send<ImportJob>("POST", KINDS[kind].path, {
					csv,
					dryRun: false,
					expectedPlan: text(form, "plan"),
				});
				const result = job.result as Partial<ImportReport> | null;
				data.outcome =
					job.status === "completed" && result
						? { counts: countsOf(kind, { ...emptyReport, ...result }), running: false }
						: { counts: [], running: true };
				return withCourses();
			}
			const file = form.get("file");
			if (!(file instanceof File) || file.size === 0) {
				throw new AdminRequestFailed(400, "Choose a CSV file to check.");
			}
			if (file.size > LARGEST_FILE) {
				throw new AdminRequestFailed(
					400,
					"The file is too large: send at most 10,000 lines at a time.",
				);
			}
			const csv = await file.text();
			const report = await api.send<ImportReport>("POST", KINDS[kind].path, { csv, dryRun: true });
			await withCourses();
			const titles = new Map(data.courses.map((course) => [course.id, course.title]));
			// What needs a look first: what cannot be done, then what is done.
			const order = { error: 0, create: 1, match: 2, skip: 3 } as const;
			const listed = [...report.results].sort(
				// Then the rows to think twice about, so the cut below does not hide them.
				(a, b) =>
					order[a.action] - order[b.action] ||
					Number(!a.reason) - Number(!b.reason) ||
					a.row - b.row,
			);
			data.check = {
				kind,
				counts: countsOf(kind, report),
				lines: listed.slice(0, LINES_SHOWN).map((result) => ({
					line: result.row,
					who: result.externalId
						? plainReference(result.externalId.replace(/^(?:email|demo):/, ""))
						: "Nobody here",
					course: (result.courseId && titles.get(result.courseId)) || "No course here",
					what: whatOf(kind, result),
					refused: result.action === "error",
				})),
				more: Math.max(0, listed.length - LINES_SHOWN),
				ignored: report.ignoredColumns,
				csv,
				plan: report.plan,
				changes: report.created + report.matched > 0,
			};
			return data;
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error =
				failure.code === "IMPORT_CHANGED"
					? "Something changed since the file was checked, so nothing was changed. Check the file again."
					: failure.message;
			return withCourses();
		}
	});
}

const emptyReport: ImportReport = {
	plan: "",
	rows: 0,
	created: 0,
	matched: 0,
	skipped: 0,
	errors: 0,
	ignoredColumns: [],
	results: [],
};

/** Sets the codes typed for each course: those taken out of a course's box go. */
async function saveCodes(
	context: PageContext,
	api: AdminApi,
	courses: ImportData["courses"],
	form: FormData,
): Promise<Response> {
	const split = (value: string) =>
		value
			.split(",")
			.map((code) => code.trim())
			.filter(Boolean);
	const entries: { externalCourseId: string; courseId: string | null }[] = [];
	const given = new Set<string>();
	for (const course of courses) {
		for (const code of split(text(form, `codes-${course.id}`))) {
			if (given.has(code)) {
				throw new AdminRequestFailed(400, `The code ${code} is given to two courses.`);
			}
			given.add(code);
			entries.push({ externalCourseId: code, courseId: course.id });
		}
	}
	for (const course of courses) {
		for (const code of split(course.codes)) {
			if (!given.has(code)) entries.push({ externalCourseId: code, courseId: null });
		}
	}
	if (entries.length > 0) await api.send("PUT", "/imports/course-map", { entries });
	return go(context, "/admin/import", "Course codes saved", "codes");
}

/**
 * Asks Monopane for an upload address for each zip the page's script names,
 * with `into` saying what they become (a course each when empty), and answers
 * the script with them or with why not.
 */
export async function packageAddresses(
	api: AdminApi,
	form: FormData,
	into: { as?: "modules" | "lesson"; courseId?: string; moduleId?: string; courseTitle?: string },
): Promise<Response> {
	try {
		const packages = JSON.parse(text(form, "packages")) as { name: string; size: number }[];
		return Response.json(
			await api.send("POST", "/imports/scorm", {
				packages: packages.map((p) => ({ fileName: p.name, size: p.size })),
				status: text(form, "publish") === "on" ? "published" : "draft",
				...into,
			}),
		);
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return Response.json({ error: failure.message }, { status: 400 });
	}
}

/** Asks Monopane to check the packages sent, and says what became of each. */
export async function completePackages(api: AdminApi, jobId: string): Promise<PackageOutcome[]> {
	const job = await api.send<ImportJob>(
		"POST",
		`/imports/scorm/${encodeURIComponent(jobId)}/complete`,
	);
	const packages = (job.result?.packages ?? []) as {
		fileName: string;
		courseId: string | null;
		moduleId?: string | null;
		title: string | null;
		status: "published" | "draft" | null;
		error: { code: string; message: string } | null;
	}[];
	return packages.map((item) => ({
		name: item.fileName,
		course: item.courseId
			? {
					id: item.courseId,
					title: item.title ?? item.fileName.replace(/\.zip$/i, ""),
					href: `/admin/courses/${item.courseId}${item.moduleId ? `#${item.moduleId}` : ""}`,
				}
			: null,
		status: item.status ?? null,
		problem: item.error
			? item.error.code === "UPLOAD_NOT_RECEIVED"
				? "The file did not arrive. Add it again."
				: item.error.message
			: null,
	}));
}
