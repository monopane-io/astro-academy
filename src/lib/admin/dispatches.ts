/**
 * Sending a course to another learning system (an LMS): what the course's
 * Dispatches tab does (/admin/courses/<id>/dispatches).
 *
 * A dispatch is the course sent to one place, such as a client's LMS, as a
 * small SCORM package. The package holds a launcher, not the course: the
 * course keeps playing from Monopane, so a change reaches every LMS at once,
 * and a dispatch turned off shows a short message there instead. Each
 * person that LMS sends becomes a user of this academy. Making, turning off
 * and deleting one, replacing its package's key, and downloading its package, are for the project's
 * owners and admins; Monopane refuses anyone else and the page says so.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	type ApiCourse,
	type CourseHead,
	courseHead,
	doneMessage,
	found,
	go,
	handle,
	minutesLeft,
	optional,
	text,
	valuesAfter,
} from "./content";
import { signedIn } from "./pages";

type DispatchState = "active" | "off" | "expired" | "full";
type Format = "scorm12" | "scorm2004";

interface ApiDispatch {
	id: string;
	courseId: string;
	name: string;
	enabled: boolean;
	state: DispatchState;
	maxUsers: number | null;
	expiresAt: string | null;
	allowedOrigins: string[];
	userCount: number;
	launchCount: number;
	lastLaunchAt: string | null;
}

/** One dispatch, as its row shows it. */
export interface DispatchRow {
	id: string;
	name: string;
	enabled: boolean;
	state: DispatchState;
	/** What the badge says. */
	stateLabel: string;
	/** Users, launches and end, in a line. */
	summary: string;
	/** Where its package is downloaded, by format. */
	packages: { label: string; href: string }[];
}

export interface DispatchesData extends AdminPage {
	course: CourseHead;
	dispatches: DispatchRow[];
	values: Record<string, string>;
}

const STATE_LABEL: Record<DispatchState, string> = {
	active: "Active",
	off: "Off",
	expired: "Ended",
	full: "Full",
};

const FORMATS: { format: Format; label: string }[] = [
	{ format: "scorm12", label: "SCORM 1.2" },
	{ format: "scorm2004", label: "SCORM 2004" },
];

const longDate = (iso: string) =>
	new Date(iso).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

function summary(dispatch: ApiDispatch): string {
	const users =
		dispatch.maxUsers === null
			? `${dispatch.userCount} ${dispatch.userCount === 1 ? "user" : "users"}`
			: `${dispatch.userCount} of ${dispatch.maxUsers} users`;
	const opened =
		dispatch.launchCount === 0 || !dispatch.lastLaunchAt
			? "not opened yet"
			: `opened ${dispatch.launchCount} ${dispatch.launchCount === 1 ? "time" : "times"}, last on ${longDate(dispatch.lastLaunchAt)}`;
	const ends = dispatch.expiresAt ? `ends ${longDate(dispatch.expiresAt)}` : null;
	return [users, opened, ends].filter(Boolean).join(" · ");
}

const dispatchesPath = (courseId: string) => `/admin/courses/${courseId}/dispatches`;

/** Where a dispatch's package is downloaded through this site. */
export const packagePath = (courseId: string, dispatchId: string, format: Format) =>
	`${dispatchesPath(courseId)}/${dispatchId}/package?format=${format}`;

/** The end of the day a date names, in UTC, or null when none was given. */
function endOfDay(value: string | undefined): string | null {
	if (!value) return null;
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
		throw new AdminRequestFailed(400, "Give the end date as a date, such as 2027-06-30.");
	}
	return new Date(`${value}T23:59:59Z`).toISOString();
}

async function make(context: PageContext, api: AdminApi, courseId: string, form: FormData) {
	const limit = text(form, "maxUsers");
	const maxUsers = limit === "" ? null : Number(limit);
	if (maxUsers !== null && (!Number.isInteger(maxUsers) || maxUsers < 1)) {
		throw new AdminRequestFailed(400, "The number of users is a whole number, 1 or more.");
	}
	await api.send<ApiDispatch>("POST", "/dispatches", {
		courseId,
		name: text(form, "name"),
		maxUsers,
		expiresAt: endOfDay(optional(form, "endsOn")),
		allowedOrigins: text(form, "allowedOrigins")
			.split(/[\s,]+/)
			.filter(Boolean),
	});
	return go(
		context,
		dispatchesPath(courseId),
		"Dispatch made. Download its package from its menu and load it into their LMS.",
	);
}

export function courseDispatchesPage(context: PageContext): Promise<PageResult<DispatchesData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			const id = text(form, "id");
			if (action === "toggle-dispatch") {
				const enabled = text(form, "enabled") === "true";
				await api.send("PATCH", `/dispatches/${id}`, { enabled });
				return go(
					context,
					dispatchesPath(courseId),
					enabled ? "Dispatch turned on" : "Dispatch turned off: its packages now show a message",
				);
			}
			if (action === "replace-dispatch-key") {
				await api.send("POST", `/dispatches/${id}/key`);
				return go(
					context,
					dispatchesPath(courseId),
					"Package key replaced: packages downloaded before no longer work. Download the package again.",
				);
			}
			if (action === "delete-dispatch") {
				await api.send("DELETE", `/dispatches/${id}`);
				return go(context, dispatchesPath(courseId), "Dispatch deleted");
			}
			return make(context, api, courseId, form);
		});
		if (result instanceof Response) return result;

		const course = await found(context, api.get<ApiCourse>(`/courses/${courseId}`));
		if (course instanceof Response) return course;
		const dispatches = await api.all<ApiDispatch>("/dispatches", { courseId });
		return {
			course: courseHead(course),
			dispatches: dispatches.map((dispatch) => ({
				id: dispatch.id,
				name: dispatch.name,
				enabled: dispatch.enabled,
				state: dispatch.state,
				stateLabel: STATE_LABEL[dispatch.state] ?? dispatch.state,
				summary: summary(dispatch),
				packages: FORMATS.map(({ format, label }) => ({
					label,
					href: packagePath(courseId, dispatch.id, format),
				})),
			})),
			values: valuesAfter({}, result.typed),
			done: doneMessage(context),
			// A package the download refused comes back here with Monopane's reason.
			error: result.error ?? (context.url.searchParams.get("error")?.slice(0, 300) || undefined),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/**
 * A dispatch's package, fetched with the admin's token and handed to the
 * browser as a download. A refusal (a member, not an owner or admin) goes
 * back to the tab with Monopane's reason.
 */
export async function dispatchPackage(context: PageContext): Promise<Response> {
	const courseId = context.params.courseId ?? "";
	const dispatchId = context.params.dispatchId ?? "";
	const format: Format =
		context.url.searchParams.get("format") === "scorm2004" ? "scorm2004" : "scorm12";
	// The file, or why Monopane refused it (a member, not an owner or admin).
	const page = await signedIn(
		context,
		async (api): Promise<{ file: Response } | { refusal: string }> => {
			try {
				return { file: await api.download(`/dispatches/${dispatchId}/package`, { format }) };
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				return { refusal: failure.message };
			}
		},
	);
	if (page.response) return page.response;
	if ("refusal" in page.data) {
		return context.redirect(
			`${dispatchesPath(courseId)}?error=${encodeURIComponent(page.data.refusal)}`,
			303,
		);
	}
	const { file } = page.data;
	return new Response(file.body, {
		status: 200,
		headers: {
			"Content-Type": "application/zip",
			"Content-Disposition":
				file.headers.get("Content-Disposition") ?? `attachment; filename="course-${format}.zip"`,
		},
	});
}
