/**
 * Learners, Live sessions: the times each live session activity runs, and
 * the people in them. Scheduling, changing and cancelling a session take
 * `project.live_sessions.manage`; marking who came, one by one, everyone at
 * once or from the meeting tool's attendance file (checked by Monopane's dry
 * run first), takes `project.live_session_attendance.manage`. Monopane says
 * who may; a viewer reads. What a session teaches is its activity, edited in
 * the lesson.
 */
import { ENGLISH, pageLanguage } from "../i18n";
import { whenText } from "../live-session";
import type { LiveSession } from "../monopane";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page, usersById } from "./api";
import {
	type AdminPage,
	doneMessage,
	download,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

interface ApiRegistration {
	userId: string;
	enrollmentId: string;
	status: "registered" | "waitlisted" | "cancelled";
	waitlistPosition: number | null;
	attendance: "attended" | "absent" | null;
	attendedMinutes?: number | null;
	registeredAt: string;
	user?: { displayName: string | null; email: string | null };
}
interface ApiAttendance {
	plan: string | null;
	attended: string[];
	absent: string[];
	added: string[];
	unmatched: { line: number | null; value: string }[];
}
interface ApiUser {
	id: string;
	displayName?: string | null;
	email?: string | null;
}

const PAGE = "/admin/live-sessions";
const PAGE_SIZE = 30;
/** The largest attendance file this page takes. */
const LARGEST_FILE = 2_000_000;

export const sessionHref = (id: string) => `${PAGE}/${encodeURIComponent(id)}`;

/** "12 of 30 places taken", or "12 registered" with no limit. */
export const placesText = (session: LiveSession) =>
	session.capacity === null
		? `${session.registered} registered`
		: `${session.registered} of ${session.capacity} places taken`;

// --- Times in a session's own time zone -------------------------------------

/** When a session runs, as the admin area says it: in English. */
export const adminWhen = (session: LiveSession) =>
	whenText(session, new Date(), pageLanguage(ENGLISH));

/** The date and time a session's form shows, in its time zone. */
function localParts(iso: string, timeZone: string): { date: string; time: string } {
	const parts = Object.fromEntries(
		new Intl.DateTimeFormat("en-CA", {
			timeZone,
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			hourCycle: "h23",
		})
			.formatToParts(new Date(iso))
			.map((part) => [part.type, part.value]),
	);
	return {
		date: `${parts.year}-${parts.month}-${parts.day}`,
		time: `${parts.hour}:${parts.minute}`,
	};
}

/** The instant a date and time are in a time zone. */
export function instantIn(date: string, time: string, timeZone: string): string {
	const wanted = Date.parse(`${date}T${time}:00Z`);
	if (!Number.isFinite(wanted)) throw new AdminRequestFailed(400, "Give the date and the time.");
	// The zone's offset at a moment, then once more at the moment that gives.
	const offset = (at: number) => {
		const { date: d, time: t } = localParts(new Date(at).toISOString(), timeZone);
		return Date.parse(`${d}T${t}:00Z`) - at;
	};
	const first = wanted - offset(wanted);
	return new Date(wanted - offset(first)).toISOString();
}

/** Every time zone this server knows, for the form's list. */
const ZONES = Intl.supportedValuesOf("timeZone");

/** What a session's form sends, as Monopane takes it. */
function sessionFields(form: FormData) {
	const zone = text(form, "timeZone");
	const capacity = text(form, "capacity");
	// Zoom gives the link of a meeting made there, so none is sent with it.
	const zoom = text(form, "meeting") === "zoom";
	return {
		startsAt: instantIn(text(form, "date"), text(form, "time"), zone),
		timeZone: zone,
		durationMinutes: Number(text(form, "durationMinutes")),
		capacity: capacity ? Number(capacity) : null,
		...(zoom
			? { attendancePercent: Number(text(form, "attendancePercent")) }
			: { joinUrl: text(form, "joinUrl") || null }),
		location: text(form, "location") || null,
		host: text(form, "host") || null,
	};
}

function sessionValues(session: LiveSession): Record<string, string> {
	const { date, time } = localParts(session.startsAt, session.timeZone);
	return {
		date,
		time,
		timeZone: session.timeZone,
		durationMinutes: String(session.durationMinutes),
		capacity: session.capacity === null ? "" : String(session.capacity),
		joinUrl: session.joinUrl ?? "",
		attendancePercent: String(session.attendancePercent ?? ""),
		location: session.location ?? "",
		host: session.host ?? "",
		recordingUrl: session.recordingUrl ?? "",
	};
}

// --- The meeting at Zoom ----------------------------------------------------------

const RECONNECT =
	"Zoom no longer accepts the connection. An owner or admin connects it again in the Monopane console, under Settings, Meetings.";
const OTHER_ACCOUNT =
	"The meeting belongs to another Zoom account than the one connected now. An owner or admin connects that account again in the Monopane console, under Settings, Meetings.";

/** What differs between a session and its meeting at Zoom, and what to do; null while they agree. */
export function meetingTrouble(meeting: LiveSession["meeting"]): string | null {
	if (!meeting || meeting.state === "synced") return null;
	const differs = "The meeting at Zoom does not have this session's latest changes.";
	switch (meeting.reason) {
		case "reconnect":
			return `${differs} ${RECONNECT}`;
		case "other_account":
			return `${differs} ${OTHER_ACCOUNT}`;
		case "meeting_deleted":
			return "Someone deleted this session's meeting at Zoom, so its links no longer work. Cancel the session and schedule another.";
		case "rate_limited":
			return `${differs} Zoom limits how many changes it takes in a day, so Monopane tries again later.`;
		case "plan":
			return `${differs} The Zoom plan does not allow it. Change the meeting at Zoom by hand.`;
		case "refused":
			return `${differs} Zoom refused them. Change the meeting at Zoom by hand.`;
		default:
			return `${differs} Monopane tries again by itself.`;
	}
}

/** Why nobody is marked from Zoom once a session is over; null when they are, or it is not over. */
export function attendanceTrouble(meeting: LiveSession["meeting"], ended: boolean): string | null {
	if (!meeting || !ended || meeting.attendance === "read") return null;
	const waiting = meeting.attendance === "waiting";
	const byHand = "Mark who came by hand, or upload an attendance file.";
	switch (meeting.attendanceReason) {
		case "plan":
			return `This Zoom plan does not say who came to a meeting. ${byHand}`;
		case "reconnect":
			return `Who came is not read from Zoom yet. ${RECONNECT}`;
		case "other_account":
			return `Who came is not read from Zoom yet. ${OTHER_ACCOUNT}`;
		case "meeting_deleted":
			return `Someone deleted the meeting at Zoom, so it does not say who came. ${byHand}`;
		case "not_held":
			return waiting
				? "Zoom has no record of anyone in the meeting yet. Monopane asks again by itself."
				: `Zoom has no record of anyone in the meeting. ${byHand}`;
		default:
			return waiting
				? "Who came is read from Zoom a quarter of an hour after the session ends, or once the meeting is over."
				: `Zoom did not say who came. ${byHand}`;
	}
}

// --- The list -------------------------------------------------------------------

export interface SessionRow {
	href: string;
	title: string;
	course: string;
	when: string;
	places: string;
	/** "2 waiting", or "". */
	waiting: string;
	cancelled: boolean;
}

export interface LiveSessionsData extends AdminPage {
	tab: "coming" | "past";
	tabs: { href: string; label: string; current: boolean }[];
	rows: SessionRow[];
	course: string;
	courses: { value: string; label: string }[];
	clearHref: string | null;
	moreHref: string | null;
	firstHref: string | null;
}

/** The sessions from today on ("Coming"), or those before now ("Past"), by course. */
export function liveSessionsPage(context: PageContext): Promise<PageResult<LiveSessionsData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const tab = asked.get("show") === "past" ? "past" : "coming";
		const course = asked.get("course") ?? "";
		const cursor = asked.get("after") ?? undefined;
		const href = (extra: Record<string, string>) => {
			const query = new URLSearchParams(extra);
			for (const [name, value] of [...query]) if (!value) query.delete(name);
			return `${PAGE}${query.size > 0 ? `?${query}` : ""}`;
		};
		// Sessions of the last day stay under Coming, for marking who came; Past is before them.
		const since = new Date(Date.now() - 86_400_000).toISOString();
		const [page, courses] = await Promise.all([
			api.get<Page<LiveSession>>("/live-sessions", {
				limit: PAGE_SIZE,
				cursor,
				courseId: course || undefined,
				...(tab === "coming" ? { from: since } : { to: since }),
			}),
			api.all<{ id: string; title: string }>("/courses"),
		]);
		const titles = new Map(courses.map((item) => [item.id, item.title]));
		const show = tab === "past" ? "past" : "";
		return {
			tab,
			tabs: [
				{ href: href({ course }), label: "Coming", current: tab === "coming" },
				{ href: href({ show: "past", course }), label: "Past", current: tab === "past" },
			],
			rows: page.data.map((item) => ({
				href: sessionHref(item.id),
				title: item.title,
				course: titles.get(item.courseId) ?? "A course",
				when: adminWhen(item),
				places: placesText(item),
				waiting: item.waitlisted > 0 ? `${item.waitlisted} waiting` : "",
				cancelled: item.status === "cancelled",
			})),
			course,
			courses: courses.map((item) => ({ value: item.id, label: item.title })),
			clearHref: course ? href({ show }) : null,
			moreHref:
				page.hasMore && page.nextCursor ? href({ show, course, after: page.nextCursor }) : null,
			firstHref: cursor ? href({ show, course }) : null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Scheduling one -------------------------------------------------------------

export interface ScheduleData extends AdminPage {
	courses: { value: string; label: string }[];
	/** The course chosen; its live session activities to choose from. */
	course: string;
	activities: { value: string; label: string }[];
	zones: string[];
	/** Whether a Zoom account is connected that can make the meeting. */
	zoom: boolean;
	values: Record<string, string>;
}

/**
 * A new session: choose a course, then one of its live session activities,
 * and when, how long, how many places, and where.
 */
export function schedulePage(context: PageContext): Promise<PageResult<ScheduleData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const result = await handle(context, async (form) => {
			const [lessonId = "", activityId = ""] = text(form, "activity").split(":");
			const made = await api.send<LiveSession>(
				"POST",
				`/courses/${encodeURIComponent(text(form, "course"))}/lessons/${encodeURIComponent(lessonId)}/activities/${encodeURIComponent(activityId)}/live-sessions`,
				{
					...sessionFields(form),
					...(text(form, "meeting") === "zoom" && { meetingProvider: "zoom" }),
				},
			);
			return go(context, sessionHref(made.id), "Session scheduled");
		});
		if (result instanceof Response) return result;
		const course = result.typed?.course ?? asked.get("course") ?? "";
		const [courses, activities, next, meetings] = await Promise.all([
			api.all<{ id: string; title: string }>("/courses"),
			course
				? api.all<{ id: string; lessonId: string; title: string }>("/activities", {
						type: "live_session",
						courseId: course,
					})
				: Promise.resolve([]),
			// The time zone of the next session ahead is offered first.
			api.get<Page<LiveSession>>("/live-sessions", { limit: 1, from: new Date().toISOString() }),
			course
				? api.get<{ data: { state: string }[] }>("/meeting-connections").catch(() => ({ data: [] }))
				: { data: [] },
		]);
		const zoom = meetings.data.some((item) => item.state === "active");
		const lastZone = next.data[0]?.timeZone ?? "UTC";
		return {
			courses: courses.map((item) => ({ value: item.id, label: item.title })),
			course,
			activities: activities.map((item) => ({
				value: `${item.lessonId}:${item.id}`,
				label: item.title,
			})),
			zones: [lastZone, ...ZONES.filter((zone) => zone !== lastZone)],
			zoom,
			values: result.typed ?? {
				activity: asked.get("activity") ?? "",
				timeZone: lastZone,
				durationMinutes: "60",
				meeting: zoom ? "zoom" : "own",
			},
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One session -----------------------------------------------------------------

export interface PersonRow {
	userId: string;
	name: string;
	email: string;
	registered: string;
	/** "Registered", "Waiting: number 2". */
	place: string;
	attendance: "attended" | "absent" | null;
	attendanceLabel: string;
	/** "45 minutes in the meeting", or "". */
	stayed: string;
}

export interface AttendanceCheck {
	csv: string;
	plan: string;
	attended: string[];
	added: string[];
	absent: string[];
	unmatched: string[];
}

export interface SessionData extends AdminPage {
	session: LiveSession;
	course: { title: string; href: string };
	when: string;
	facts: { name: string; value: string }[];
	people: PersonRow[];
	waiting: PersonRow[];
	ended: boolean;
	cancelled: boolean;
	/** `change` or `cancel`, when asked for. */
	editing: "change" | "cancel" | null;
	values: Record<string, string>;
	zones: string[];
	check: AttendanceCheck | null;
	/** What is wrong at Zoom, for a session whose meeting Monopane made there. */
	meetingTrouble: string | null;
	attendanceTrouble: string | null;
	/** Who came to the meeting and matches nobody registered. */
	strangers: { id: string; name: string; email: string; minutes: string }[];
	downloadHref: string;
}

const nameOf = (user: { displayName?: string | null; email?: string | null } | null | undefined) =>
	user?.displayName?.trim() || user?.email || "Someone";

const minutes = (count: number) => `${count} ${count === 1 ? "minute" : "minutes"}`;

/** A session's details and people. Each form changes one thing and comes back here. */
export function sessionPage(context: PageContext): Promise<PageResult<SessionData>> {
	return signedIn(context, async (api, session) => {
		const id = context.params.sessionId ?? "";
		const base = `/live-sessions/${encodeURIComponent(id)}`;
		const here = sessionHref(id);
		let check: AttendanceCheck | null = null;
		const result = await handle(context, async (form) => {
			const mark = (body: unknown) => api.send<ApiAttendance>("POST", `${base}/attendance`, body);
			switch (text(form, "do")) {
				case "change":
					await api.send("PATCH", base, sessionFields(form));
					return go(context, here, "Session changed");
				case "recording":
					await api.send("PATCH", base, { recordingUrl: text(form, "recordingUrl") || null });
					return go(context, here, "Recording saved");
				case "cancel":
					await api.send(
						"POST",
						`${base}/cancel`,
						text(form, "message") ? { message: text(form, "message") } : {},
					);
					return go(context, here, "Session cancelled");
				case "mark": {
					const attended = text(form, "attended") === "yes";
					await mark({ marks: [{ userId: text(form, "user"), attended }] });
					return go(context, here, attended ? "Marked attended" : "Marked absent", "people");
				}
				case "match":
					await mark({
						marks: [
							{
								userId: text(form, "user"),
								attended: true,
								participantId: text(form, "participant"),
							},
						],
					});
					return go(context, here, "Marked attended", "people");
				case "mark-all": {
					const all = text(form, "all") === "attended" ? "attended" : "absent";
					await mark({ all });
					return go(
						context,
						here,
						all === "attended" ? "Everyone marked attended" : "Everyone marked absent",
						"people",
					);
				}
				case "add-person":
					return addPerson(api, context, form, id, here);
				case "check-attendance": {
					const file = form.get("file");
					if (!(file instanceof File) || file.size === 0) {
						throw new AdminRequestFailed(400, "Choose the attendance file to check.");
					}
					if (file.size > LARGEST_FILE) {
						throw new AdminRequestFailed(400, "The file is too large: send at most 2 MB.");
					}
					const csv = await file.text();
					const plan = await mark({ csv, dryRun: true });
					check = await checkOf(api, csv, plan);
					return {};
				}
				case "apply-attendance": {
					const done = await mark({
						csv: String(form.get("csv") ?? ""),
						expectedPlan: text(form, "plan"),
					}).catch((failure) => {
						if (failure instanceof AdminRequestFailed && failure.code === "ATTENDANCE_CHANGED") {
							throw new AdminRequestFailed(
								409,
								"Who is in the session changed since the file was checked, so nothing was marked. Check the file again.",
							);
						}
						throw failure;
					});
					return go(
						context,
						here,
						`Attendance marked: ${done.attended.length} attended, ${done.absent.length} absent`,
						"people",
					);
				}
				default:
					throw new AdminRequestFailed(400, "That form is not one this page knows.");
			}
		});
		if (result instanceof Response) return result;

		const read = await found(
			context,
			Promise.all([api.get<LiveSession>(base), api.all<ApiRegistration>(`${base}/registrations`)]),
		);
		if (read instanceof Response) return read;
		const [live, registrations] = read;
		const course = await api.get<{ title: string }>(`/courses/${live.courseId}`).catch(() => null);
		// Those with a place or waiting, and those whose attendance is marked.
		const rowOf = (item: ApiRegistration): PersonRow => ({
			userId: item.userId,
			name: nameOf(item.user),
			email: item.user?.email ?? "",
			registered: longDate(item.registeredAt),
			place:
				item.status === "waitlisted"
					? `Waiting: number ${item.waitlistPosition ?? 1}`
					: item.status === "cancelled"
						? "Cancelled"
						: "Registered",
			attendance: item.attendance,
			attendanceLabel:
				item.attendance === "attended"
					? "Attended"
					: item.attendance === "absent"
						? "Absent"
						: "Not marked",
			stayed: item.attendedMinutes == null ? "" : `${minutes(item.attendedMinutes)} in the meeting`,
		});
		const ended = Date.parse(live.endsAt) <= Date.now();
		// Once the session is cancelled, everyone who was in it, its rows kept.
		const kept = registrations.filter(
			(item) => item.status !== "cancelled" || item.attendance || live.status === "cancelled",
		);
		const asked = context.url.searchParams.get("edit");
		const facts = [
			{ name: "Course", value: course?.title ?? "A course" },
			{ name: "Length", value: `${live.durationMinutes} minutes` },
			{ name: "Places", value: placesText(live) },
			{
				name: "Where",
				value: [live.location, live.joinUrl && "Online"].filter(Boolean).join(", "),
			},
			...(live.joinUrl ? [{ name: "Meeting link", value: live.joinUrl }] : []),
			...(live.meeting
				? [
						{
							name: "Meeting",
							value: `Made at Zoom. Someone attended once they stayed ${live.attendancePercent}% of the time.`,
						},
					]
				: []),
			...(live.host ? [{ name: "Host", value: live.host }] : []),
			...(live.cancelMessage
				? [{ name: "Message to those registered", value: live.cancelMessage }]
				: []),
		];
		return {
			session: live,
			course: { title: course?.title ?? "A course", href: `/admin/courses/${live.courseId}` },
			when: adminWhen(live),
			facts,
			people: kept.filter((item) => item.status !== "waitlisted").map(rowOf),
			waiting: kept.filter((item) => item.status === "waitlisted").map(rowOf),
			ended,
			cancelled: live.status === "cancelled",
			editing: asked === "change" || asked === "cancel" ? asked : null,
			values: result.typed ?? sessionValues(live),
			zones: ZONES,
			check,
			meetingTrouble: meetingTrouble(live.meeting),
			attendanceTrouble:
				live.status === "cancelled" ? null : attendanceTrouble(live.meeting, ended),
			strangers: (live.meeting?.unmatched ?? []).map((item) => ({
				id: item.participantId,
				name: item.name ?? "Someone",
				email: item.email ?? "",
				minutes: minutes(item.minutes),
			})),
			downloadHref: `${here}/registrations.csv`,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** The dry run of an attendance file, with each person named. */
async function checkOf(api: AdminApi, csv: string, plan: ApiAttendance): Promise<AttendanceCheck> {
	const people = await usersById<ApiUser>(api, [...plan.attended, ...plan.absent]);
	const named = (ids: string[]) => ids.map((userId) => nameOf(people.get(userId)));
	const added = new Set(plan.added);
	return {
		csv,
		plan: plan.plan ?? "",
		attended: named(plan.attended.filter((userId) => !added.has(userId))),
		added: named(plan.added),
		absent: named(plan.absent),
		unmatched: plan.unmatched.map((item) =>
			item.line === null ? item.value : `Line ${item.line}: ${item.value}`,
		),
	};
}

/**
 * Someone enrolled in the course, found by their email address: registered
 * on their behalf, or marked as having come without registering.
 */
async function addPerson(
	api: AdminApi,
	context: PageContext,
	form: FormData,
	sessionId: string,
	here: string,
): Promise<Response> {
	const email = text(form, "email");
	const live = await api.get<LiveSession>(`/live-sessions/${encodeURIComponent(sessionId)}`);
	const person = (await api.get<Page<ApiUser>>("/users", { emails: email, limit: 1 })).data[0];
	const enrollment = person
		? (
				await api.all<{ id: string; courseId: string; status: string }>(
					`/users/${person.id}/enrollments`,
				)
			).find((item) => item.courseId === live.courseId && item.status !== "dropped")
		: undefined;
	if (!person || !enrollment) {
		throw new AdminRequestFailed(
			400,
			`Nobody with the address ${email} is enrolled in this course.`,
		);
	}
	if (text(form, "what") === "attended") {
		await api.send("POST", `/live-sessions/${encodeURIComponent(sessionId)}/attendance`, {
			marks: [{ userId: person.id, attended: true }],
		});
		return go(context, here, `${nameOf(person)} marked attended`, "people");
	}
	await api.send(
		"PUT",
		`/enrollments/${enrollment.id}/live-sessions/${encodeURIComponent(sessionId)}`,
		{},
	);
	return go(context, here, `${nameOf(person)} registered`, "people");
}

/** The session's registrations as CSV, Monopane's own. */
export function registrationsFile(context: PageContext): Promise<Response> {
	const id = context.params.sessionId ?? "";
	return download(
		context,
		sessionHref(id),
		(api) =>
			api.download(`/live-sessions/${encodeURIComponent(id)}/registrations`, undefined, "text/csv"),
		"text/csv",
		"registrations.csv",
	);
}

/** A person's live sessions, for their page: each with when, and their place or attendance. */
export async function personSessions(api: AdminApi, userId: string) {
	const read = await api
		.get<{ data: (ApiRegistration & { sessionId: string; session?: LiveSession })[] }>(
			`/users/${encodeURIComponent(userId)}/live-sessions`,
			{ from: "2000-01-01T00:00:00Z" },
		)
		.catch(() => ({ data: [] }));
	return read.data.flatMap((item) =>
		item.session
			? [
					{
						href: sessionHref(item.sessionId),
						title: item.session.title,
						when: adminWhen(item.session),
						state:
							item.attendance === "attended"
								? "Attended"
								: item.attendance === "absent"
									? "Absent"
									: item.session.status === "cancelled"
										? "Cancelled"
										: item.status === "waitlisted"
											? "Waiting"
											: "Registered",
					},
				]
			: [],
	);
}
