/**
 * Required training, for the admin area: what the pages under /admin/training
 * do. A course or path is assigned to people with a due date (once, or every
 * few months), by hand or by a rule that keeps a group assigned as people
 * join and leave; the report says, for each, who is on time, late, overdue,
 * excused or expired, now or as of a past date, and downloads as CSV.
 *
 * Each count of the report opens the assignments behind it, and Remind
 * emails people overdue a reminder, from the report or one assignment.
 *
 * Every call is made with the signed-in admin's token, so Monopane decides
 * what this person may do: anyone who edits courses assigns; only an owner
 * or admin excuses someone. As elsewhere in the admin area, every change is
 * a form post with a `do` field, answered with a redirect.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, FieldRefused, type Page, usersById } from "./api";
import { optional } from "./content";
import {
	type AdminPage,
	doneMessage,
	download,
	errorMessage,
	found,
	go,
	handle,
	keepMessage,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { pathLabel, withCoursesBefore } from "./people";
import { plainReference } from "./plain-words";

type State = "assigned" | "completed" | "overdue" | "excused" | "expired" | "withdrawn";

export interface ApiAssignment {
	id: string;
	userId: string;
	courseId: string | null;
	pathId: string | null;
	title: string | null;
	/** The enrollment a course's assignment follows, once there is one. */
	enrollmentId: string | null;
	ruleId: string | null;
	kind: "initial" | "renewal" | "recompletion";
	cycle: number;
	state: State;
	dueAt: string;
	dueChanges: { dueAt: string; changedAt: string }[];
	completedAt: string | null;
	completedOnTime: boolean | null;
	contentVersion: string | null;
	recurrenceMonths: number | null;
	validUntil: string | null;
	excusedAt: string | null;
	excusedReason: string | null;
	/** When its user was last reminded of it. Newer than some Monopanes. */
	lastRemindedAt?: string | null;
	createdAt: string;
}
interface ApiRule {
	id: string;
	name: string | null;
	audience:
		| { kind: "all" }
		| { kind: "metadata"; key: string; value: string | number | boolean }
		| { kind: "group"; groupId: string }
		| { kind: "hr"; field: WorkField; value: string };
	courseId: string | null;
	pathId: string | null;
	title: string | null;
	dueAt: string | null;
	dueDays: number | null;
	dueFrom: "assigned" | "startDate" | null;
	recurrenceMonths: number | null;
	/** How many people it has assigned now. */
	assignedCount: number;
}
export interface ApiSummary {
	courseId: string | null;
	pathId: string | null;
	title: string | null;
	group: string | null;
	total: number;
	assigned: number;
	completedOnTime: number;
	completedLate: number;
	overdue: number;
	excused: number;
	expired: number;
	/** Open assignments of people deactivated since. Older Monopanes leave it out. */
	deactivated?: number;
	olderVersion: number;
}
interface ApiReport {
	asOf: string;
	summary: ApiSummary[];
}
interface ApiUser {
	id: string;
	externalId: string;
	/** The two words shown for them, while the project hides names. */
	standIn?: string;
	displayName: string | null;
	email: string | null;
}
interface Named {
	id: string;
	title: string;
	status: string;
	/** The courses to complete before enrolling, for a course. Newer than some Monopanes. */
	prerequisites?: string[];
}

const trainingPath = "/admin/training";
const assignmentsPath = `${trainingPath}/assignments`;
const rulesPath = `${trainingPath}/rules`;
const remindersPath = `${trainingPath}/reminders`;

/** The states, as the pages name them. */
export const TRAINING_STATES: { value: State; label: string }[] = [
	{ value: "assigned", label: "To do" },
	{ value: "overdue", label: "Overdue" },
	{ value: "completed", label: "Completed" },
	{ value: "excused", label: "Excused" },
	{ value: "expired", label: "Expired" },
];
export const STATE_LABEL: Record<string, string> = {
	...Object.fromEntries(TRAINING_STATES.map((state) => [state.value, state.label])),
	withdrawn: "Withdrawn",
};

/** The colour of a state's badge: what needs doing now is red, what is done green. */
export function stateTone(state: string): "neutral" | "success" | "destructive" {
	if (state === "completed" || state === "excused") return "success";
	if (state === "overdue" || state === "expired") return "destructive";
	return "neutral";
}

/** The four tabs of the training pages. */
export function trainingTabs(current: "report" | "assignments" | "rules" | "reminders") {
	return [
		{ href: trainingPath, label: "Report", current: current === "report" },
		{ href: assignmentsPath, label: "Assignments", current: current === "assignments" },
		{ href: rulesPath, label: "Rules", current: current === "rules" },
		{ href: remindersPath, label: "Reminders", current: current === "reminders" },
	];
}

const nameOf = (user: ApiUser | null | undefined) =>
	user
		? (user.displayName ?? user.email ?? plainReference(user.externalId))
		: "Someone no longer a user";

/** A group of the company directory, as directory sync keeps it. */
interface DirectoryGroup {
	groupId: string;
	displayName: string;
	members: number;
}

/** The directory's groups, by name: none without directory sync. */
async function directoryGroups(api: AdminApi): Promise<DirectoryGroup[]> {
	return (await api.get<{ data: DirectoryGroup[] }>("/assignment-groups")).data;
}

/** The groups as a form's options. */
const groupOptions = (groups: DirectoryGroup[]) =>
	groups.map((group) => ({
		value: group.groupId,
		label: `${group.displayName} (${group.members} ${group.members === 1 ? "person" : "people"})`,
	}));

/** The work details a rule can reach people by, and how a page names them. */
type WorkField =
	| "department"
	| "location"
	| "title"
	| "costCenter"
	| "managerId"
	| "company"
	| "parentCompany";
const WORK_FIELDS: Record<WorkField, string> = {
	department: "department",
	location: "location",
	title: "job title",
	costCenter: "cost center",
	managerId: "manager",
	company: "company",
	parentCompany: "parent company",
};

/** Who a rule reaches, in words. `managers` names the managers it names. */
function audienceText(
	audience: ApiRule["audience"],
	groups: DirectoryGroup[] = [],
	managers: Map<string, string> = new Map(),
): string {
	if (audience.kind === "all") return "Everyone";
	if (audience.kind === "group") {
		const group = groups.find((g) => g.groupId === audience.groupId);
		return group
			? `Everyone in ${group.displayName}`
			: "Everyone in a directory group that was deleted";
	}
	if (audience.kind === "hr") {
		if (audience.field === "managerId") {
			return `Everyone who reports to ${managers.get(audience.value) ?? "a person who was deleted"}`;
		}
		return `Everyone whose ${WORK_FIELDS[audience.field]} is ${audience.value}`;
	}
	return `Everyone whose ${audience.key} is ${String(audience.value)}`;
}

/** The managers the rules name, by their names, for `audienceText`. */
async function managerNames(api: AdminApi, rules: ApiRule[]): Promise<Map<string, string>> {
	const managers = rules.flatMap(({ audience }) =>
		audience.kind === "hr" && audience.field === "managerId" ? [audience.value] : [],
	);
	const names = new Map<string, string>();
	// All of them in one request; one deleted since is left out, and audienceText says so.
	for (const [id, user] of await usersById<ApiUser>(api, managers)) {
		if (user) names.set(id, user.displayName ?? user.email ?? "a person without a name");
	}
	return names;
}

/** "Every 12 months", or "Once". */
const recurrenceText = (months: number | null) =>
	months ? `Every ${months} ${months === 1 ? "month" : "months"}` : "Once";

/** What can be assigned: the published courses and paths, by title; and `also`, whatever its status. */
export async function assignable(api: AdminApi, also?: string) {
	const [courses, paths] = await Promise.all([
		api.all<Named>("/courses"),
		api.all<Named>("/paths"),
	]);
	const offered = (kind: string, items: Named[]) =>
		items
			.filter((item) => item.status === "published" || `${kind}:${item.id}` === also)
			.sort((a, b) => a.title.localeCompare(b.title));
	return [
		...offered("course", courses).map((course) => ({
			value: `course:${course.id}`,
			label: withCoursesBefore(course, courses),
		})),
		...offered("path", paths).map((path) => ({
			value: `path:${path.id}`,
			label: pathLabel(path),
		})),
	];
}

/** `course:crs_...` or `path:pth_...` as the API's fields. */
export function targetOf(value: string): { courseId: string } | { pathId: string } {
	const [kind, id] = value.split(":");
	if (!id || (kind !== "course" && kind !== "path")) {
		throw new AdminRequestFailed(400, "Choose a course or a path.");
	}
	return kind === "course" ? { courseId: id } : { pathId: id };
}

/** A whole number from a form field, or undefined when it is empty. */
function whole(form: FormData, name: string, label: string): number | undefined {
	const value = text(form, name);
	if (!value) return undefined;
	const number = Number(value);
	if (!Number.isInteger(number) || number < 0) {
		throw new FieldRefused(name, `${label} must be a whole number.`);
	}
	return number;
}

/** The person an address or reference names: the exact one, or the one person a search finds. */
export async function findPerson(api: AdminApi, name: string): Promise<ApiUser | undefined> {
	const page = await api.get<Page<ApiUser>>("/users", { q: name, limit: 100 });
	// The person whose address or reference it is; else the one whose
	// reference holds the address (demo:<email>). Never someone whose address
	// only contains what was typed.
	const lower = name.toLowerCase();
	return (
		page.data.find(
			(user) =>
				user.email?.toLowerCase() === lower ||
				user.standIn?.toLowerCase() === lower ||
				user.externalId === name,
		) ?? page.data.find((user) => user.externalId.toLowerCase().endsWith(`:${lower}`))
	);
}

/** Who to assign to, from the form: everyone, a group, or people named one per line. */
async function audienceFromForm(
	api: AdminApi,
	form: FormData,
): Promise<{ audience: ApiRule["audience"] } | { userIds: string[]; unknown: string[] }> {
	const who = text(form, "who");
	if (who === "all") return { audience: { kind: "all" } };
	if (who === "work") {
		const field = text(form, "workField") as WorkField;
		const value = text(form, "workValue");
		if (!(field in WORK_FIELDS)) throw new FieldRefused("workField", "Choose a work detail.");
		if (!value) {
			throw new FieldRefused(
				"workValue",
				field === "managerId"
					? "Give the manager's email address."
					: `Give the ${WORK_FIELDS[field]}, such as Finance.`,
			);
		}
		if (field === "managerId") {
			const manager = await findPerson(api, value);
			if (!manager)
				throw new FieldRefused("workValue", `No user has the address or reference ${value}.`);
			return { audience: { kind: "hr", field, value: manager.id } };
		}
		return { audience: { kind: "hr", field, value } };
	}
	if (who === "directory") {
		const groupId = text(form, "directoryGroup");
		if (!groupId) throw new FieldRefused("directoryGroup", "Choose a directory group.");
		return { audience: { kind: "group", groupId } };
	}
	if (who === "group") {
		const key = text(form, "groupKey");
		const value = text(form, "groupValue");
		if (!key || !value)
			throw new FieldRefused(
				key ? "groupValue" : "groupKey",
				"Name the group: a field and its value.",
			);
		return { audience: { kind: "metadata", key, value } };
	}
	const named = text(form, "people")
		.split(/[\r\n,]+/)
		.map((line) => line.trim())
		.filter(Boolean);
	if (named.length === 0) throw new FieldRefused("people", "Name at least one person.");
	if (named.length > 200) throw new FieldRefused("people", "Name at most 200 people at once.");
	const found = await findPeople(api, named);
	const userIds: string[] = [];
	const unknown: string[] = [];
	for (const name of named) {
		const person = found.get(name);
		if (person) userIds.push(person.id);
		else unknown.push(name);
	}
	return { userIds, unknown };
}

/** The most values Monopane's user list takes in one of its list filters. */
const LOOKUP_AT_ONCE = 100;

/**
 * The people names (addresses or references) are, as findPerson finds one,
 * a hundred names at a time rather than a request each: the exact address or
 * reference first, then a reference this site's sign-in makes from the
 * address (email:… or demo:…). Commas never reach here: the form splits on
 * them.
 */
export async function findPeople(api: AdminApi, names: string[]): Promise<Map<string, ApiUser>> {
	const found = new Map<string, ApiUser>();
	const slices = <T>(items: T[], size: number) =>
		Array.from({ length: Math.ceil(items.length / size) }, (_, i) =>
			items.slice(i * size, (i + 1) * size),
		);
	const lookUp = async (filter: "emails" | "externalIds", values: string[]) =>
		(
			await Promise.all(
				slices(values, LOOKUP_AT_ONCE).map((slice) =>
					api.get<Page<ApiUser>>("/users", {
						[filter]: slice.join(","),
						limit: LOOKUP_AT_ONCE,
					}),
				),
			)
		).flatMap((page) => page.data);

	const addresses = names.filter((name) => name.includes("@"));
	let byEmail: ApiUser[];
	let byReference: ApiUser[];
	try {
		[byEmail, byReference] = await Promise.all([
			lookUp(
				"emails",
				addresses.map((name) => name.toLowerCase()),
			),
			lookUp("externalIds", names),
		]);
	} catch (failure) {
		if (!(failure instanceof AdminRequestFailed) || failure.code !== "NAMES_HIDDEN") throw failure;
		// Names are hidden: each is looked for by the two words shown for them.
		// shortcut: a search each, ten at a time; a list filter by stand-in if lists of hundreds are typed.
		for (const slice of slices(names, 10)) {
			await Promise.all(
				slice.map(async (name) => {
					const person = await findPerson(api, name);
					if (person) found.set(name, person);
				}),
			);
		}
		return found;
	}
	for (const name of names) {
		const lower = name.toLowerCase();
		const person =
			byEmail.find((user) => user.email?.toLowerCase() === lower) ??
			byReference.find((user) => user.externalId === name);
		if (person) found.set(name, person);
	}
	// What is left: an address whose person has none on record, only in their reference.
	const rest = addresses.filter((name) => !found.has(name));
	if (rest.length > 0) {
		const references = rest.flatMap((name) => [
			`email:${name.toLowerCase()}`,
			`demo:${name.toLowerCase()}`,
		]);
		const byAddress = await lookUp("externalIds", references);
		for (const name of rest) {
			const lower = name.toLowerCase();
			const person = byAddress.find((user) => user.externalId.toLowerCase().endsWith(`:${lower}`));
			if (person) found.set(name, person);
		}
	}
	return found;
}

// --- Reminding ----------------------------------------------------------------

/** Reminds `userIds` of all they have to do, or, without them, everyone overdue. */
export async function remind(
	context: PageContext,
	api: AdminApi,
	back: string,
	userIds?: string[],
): Promise<Response> {
	const result = await api.send<{ sent: number; skipped: number }>(
		"POST",
		"/users/reminders",
		userIds ? { userIds } : {},
	);
	if (result.sent > 0) {
		return go(context, back, `Reminded ${result.sent} ${result.sent === 1 ? "person" : "people"}`);
	}
	// Nothing sent: say the one reason that holds, never a list of possible ones.
	const off = !(await remindersOn(api));
	const reason = off
		? "Nobody was emailed: email reminders are off."
		: userIds
			? "Nobody was emailed: they were reminded today already, or have nothing left to remind them of."
			: "Nobody was emailed: everyone overdue was reminded today already, or has nothing left to remind them of.";
	return context.redirect(
		`${back}${back.includes("?") ? "&" : "?"}error=${encodeURIComponent(reason)}${off ? "&reminders=off" : ""}`,
		303,
	);
}

/** Whether Monopane emails reminders; true when the setting cannot be read. */
export async function remindersOn(api: AdminApi): Promise<boolean> {
	try {
		return (await api.get<ApiReminderSettings>("/assignment-settings")).remindersEnabled;
	} catch (failure) {
		if (failure instanceof AdminRequestFailed) return true;
		throw failure;
	}
}

/** "Last reminded on 3 March 2027", or that they never were; nothing from a Monopane that does not say. */
const remindedText = (a: ApiAssignment) =>
	a.lastRemindedAt === undefined
		? null
		: a.lastRemindedAt
			? `Last reminded on ${longDate(a.lastRemindedAt)}`
			: "Not reminded yet";

// --- The report ----------------------------------------------------------------

/** What the report says of the company's agents, or null when there is nothing to say. */
async function agentsLine(api: AdminApi): Promise<string | null> {
	try {
		const { data } = await api.get<{
			data: { courses: { courseId: string; status: string }[] }[];
		}>("/agents/training");
		// No agents, or no course marked for them: nothing to count.
		const marked = data[0]?.courses.length;
		if (!marked) return null;
		// `no_quiz` is given per agent: an agent that passed before the quiz was deleted is out of date.
		const noQuiz = new Set(
			data
				.flatMap((agent) => agent.courses)
				.filter((course) => course.status === "no_quiz")
				.map((course) => course.courseId),
		);
		const intro = "AI agents are not counted among the people in this report.";
		if (noQuiz.size === marked) {
			return `${intro} The ${marked === 1 ? "course marked for agents has" : "courses marked for agents have"} no quiz to pass.`;
		}
		const passed = data.filter((agent) =>
			agent.courses.every((course) => noQuiz.has(course.courseId) || course.status === "passed"),
		).length;
		const without = !noQuiz.size
			? ""
			: noQuiz.size === 1
				? " 1 course marked for agents has no quiz, so there is nothing to pass in it."
				: ` ${noQuiz.size} courses marked for agents have no quiz, so there is nothing to pass in them.`;
		return `${intro} ${passed} of ${data.length} ${data.length === 1 ? "agent has" : "agents have"} passed every course marked for agents${noQuiz.size ? " that has a quiz" : ""}, on its version now: an agent passes a course when it was given this version and passed its quizzes.${without} The Agents page of the Monopane console lists them.`;
	} catch (failure) {
		// Refused, or a Monopane without agents: the page says nothing of them.
		if (!(failure instanceof AdminRequestFailed)) throw failure;
		return null;
	}
}

export interface ReportRow {
	title: string;
	group: string | null;
	total: number;
	onTime: number;
	late: number;
	overdue: number;
	excused: number;
	expired: number;
	/** Still open for people who were deactivated: in none of the other counts. */
	deactivated: number;
	olderVersion: number;
	/** The assignments behind the row; null when its course or path was deleted. */
	href: string | null;
	/**
	 * The assignments behind each count, by the count's name; none while the
	 * report is grouped or of a past date, which the list cannot show.
	 */
	links: Partial<Record<"total" | "onTime" | "late" | "overdue" | "excused" | "expired", string>>;
}

export interface ReportData extends AdminPage {
	/** The line under the report on the company's agents; null when there is none to say. */
	agents: string | null;
	asOf: string;
	/** The date asked for, as the field holds it; empty for now. */
	asOfValue: string;
	group: string;
	totals: { label: string; value: number; hint?: string }[];
	rows: ReportRow[];
	csvHref: string;
}

export function reportPage(context: PageContext): Promise<PageResult<ReportData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const asOfValue = /^\d{4}-\d{2}-\d{2}$/.test(asked.get("asOf") ?? "")
			? (asked.get("asOf") as string)
			: "";
		const group = (asked.get("group") ?? "").trim().slice(0, 100);
		// A date is the report at the end of that day, or now for today.
		const end = asOfValue ? new Date(`${asOfValue}T23:59:59Z`) : null;
		const asOf = end && end.getTime() < Date.now() ? end.toISOString() : undefined;
		let error = errorMessage(context);
		// Agents are only known as they stand now: a past report says nothing of them.
		const agents = asOf ? null : agentsLine(api);
		// Awaited below: should /compliance throw first, this one must not go unhandled.
		agents?.catch(() => {});
		let report: ApiReport = { asOf: new Date().toISOString(), summary: [] };
		try {
			report = await api.get<ApiReport>("/compliance", {
				asOf,
				group: group || undefined,
				limit: 1,
			});
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			error = failure.message;
		}
		const query = new URLSearchParams();
		if (asOf) query.set("asOf", asOf);
		if (group) query.set("group", group);
		const totals = reportTotals(report.summary);
		return {
			agents: await agents,
			asOf: longDate(report.asOf),
			asOfValue,
			group,
			totals,
			rows: report.summary.map((row) => ({
				title: row.title ?? "A course that was deleted",
				group: group ? (row.group ?? "Not set") : null,
				total: row.total,
				onTime: row.completedOnTime,
				late: row.completedLate,
				overdue: row.overdue,
				excused: row.excused,
				expired: row.expired,
				deactivated: row.deactivated ?? 0,
				olderVersion: row.olderVersion,
				href: row.title
					? assignmentsHref("", row.courseId ? `course:${row.courseId}` : `path:${row.pathId}`)
					: null,
				links: row.title && !asOf && !group ? countLinks(row) : {},
			})),
			csvHref: `${trainingPath}/report.csv${query.size > 0 ? `?${query}` : ""}`,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** Where each count of a row opens the assignments behind it: a count of none, nowhere. */
function countLinks(row: ApiSummary): ReportRow["links"] {
	const target = row.courseId ? `course:${row.courseId}` : `path:${row.pathId}`;
	const counts = {
		total: [row.total, ""],
		// The list says which completions were late.
		onTime: [row.completedOnTime, "completed"],
		late: [row.completedLate, "completed"],
		overdue: [row.overdue, "overdue"],
		excused: [row.excused, "excused"],
		expired: [row.expired, "expired"],
	} as const;
	return Object.fromEntries(
		Object.entries(counts)
			.filter(([, [count]]) => count > 0)
			.map(([name, [, state]]) => [name, assignmentsHref(state, target)]),
	);
}

/** The report's summary in four numbers: assigned, completed, overdue, excused. */
export function reportTotals(summary: ApiSummary[]): ReportData["totals"] {
	const sum = (key: keyof ApiSummary) =>
		summary.reduce((total, row) => total + Number(row[key] ?? 0), 0);
	return [
		{ label: "Assigned", value: sum("total") },
		{
			label: "Completed",
			value: sum("completedOnTime") + sum("completedLate"),
			hint: `${sum("completedLate")} late`,
		},
		{
			label: "Overdue",
			value: sum("overdue") + sum("expired"),
			hint: `${sum("expired")} expired`,
		},
		{ label: "Excused", value: sum("excused") },
	];
}

/** The report's rows as CSV, from Monopane as it made them, handed on as a download. */
export function reportCsv(context: PageContext, back = trainingPath): Promise<Response> {
	const asked = context.url.searchParams;
	const query = {
		asOf: asked.get("asOf") || undefined,
		group: asked.get("group") || undefined,
	};
	return download(
		context,
		back,
		(api) => api.download("/compliance", query, "text/csv"),
		"text/csv; charset=utf-8",
		"training.csv",
	);
}

// --- Assignments ------------------------------------------------------------------

export interface AssignmentRow {
	id: string;
	person: string;
	title: string;
	state: State;
	stateLabel: string;
	tone: "neutral" | "success" | "destructive";
	/** "Due 31 December 2026", "Completed on ...". */
	when: string;
	/** When an open one's person was last reminded of it. */
	reminded: string | null;
	kind: string | null;
	href: string;
	userId: string;
	/** Still to do: Remind is on its menu. */
	open: boolean;
}

export interface AssignmentsData extends AdminPage {
	rows: AssignmentRow[];
	state: string;
	target: string;
	targets: { value: string; label: string }[];
	clearHref: string | null;
	moreHref: string | null;
	firstHref: string | null;
	summary: string;
	/** People with something overdue (those the first 100 overdue assignments show) and whether Monopane emails reminders. */
	overduePeople: number;
	remindersOn: boolean;
}

const PAGE_SIZE = 50;
const KIND: Record<string, string> = { renewal: "Renewal", recompletion: "Required again" };

/** Still to do: it can get a new due date, be excused, and be reminded of. */
const isOpen = (a: ApiAssignment) => !a.completedAt && !a.excusedAt && a.state !== "withdrawn";

function whenText(a: ApiAssignment): string {
	if (a.completedAt) {
		return `Completed on ${longDate(a.completedAt)}${a.completedOnTime === false ? ", late" : ""}`;
	}
	if (a.excusedAt) return `Excused on ${longDate(a.excusedAt)}`;
	return `Due ${longDate(a.dueAt)}`;
}

function assignmentsHref(state: string, target: string, after?: string): string {
	const params = new URLSearchParams();
	if (state) params.set("state", state);
	if (target) params.set("target", target);
	if (after) params.set("after", after);
	const query = params.toString();
	return query ? `${assignmentsPath}?${query}` : assignmentsPath;
}

/** Reads the people a page names, each once, in one request. */
function people(api: AdminApi, ids: string[]): Promise<Map<string, ApiUser | null>> {
	return usersById<ApiUser>(api, ids);
}

export function assignmentsPage(context: PageContext): Promise<PageResult<AssignmentsData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const sent = await handle(context, async (form) => {
			if (text(form, "do") !== "remind") throw new AdminRequestFailed(400, "Nothing to do.");
			const userId = text(form, "userId");
			return remind(
				context,
				api,
				assignmentsHref(asked.get("state") ?? "", asked.get("target") ?? ""),
				userId ? [userId] : undefined,
			);
		});
		if (sent instanceof Response) return sent;
		const state = TRAINING_STATES.some((s) => s.value === asked.get("state"))
			? (asked.get("state") as string)
			: "";
		const target = asked.get("target") ?? "";
		const targets = await assignable(api, target);
		// A target that is gone lists nothing, never everything.
		const gone = target !== "" && !targets.some((t) => t.value === target);
		if (gone) targets.push({ value: target, label: "A deleted course or path" });
		const cursor = asked.get("after") ?? undefined;
		const page: Page<ApiAssignment> = gone
			? { data: [], hasMore: false, nextCursor: null }
			: await api.get<Page<ApiAssignment>>("/assignments", {
					limit: PAGE_SIZE,
					cursor,
					state: state || undefined,
					...(target ? targetOf(target) : {}),
				});
		const users = await people(
			api,
			page.data.map((a) => a.userId),
		);
		const on = await remindersOn(api);
		// Whom "Remind everyone overdue" emails, as far as the first 100 overdue show.
		const overdue =
			on && !gone
				? await api.get<Page<ApiAssignment>>("/assignments", { limit: 100, state: "overdue" })
				: null;
		const overdueIds = new Set(overdue?.data.map((a) => a.userId));
		const shown = page.data.length;
		return {
			rows: page.data.map((a) => ({
				id: a.id,
				person: nameOf(users.get(a.userId)),
				title: a.title ?? "A course that was deleted",
				state: a.state,
				stateLabel: STATE_LABEL[a.state] ?? a.state,
				tone: stateTone(a.state),
				when: whenText(a),
				reminded: isOpen(a) ? remindedText(a) : null,
				kind: KIND[a.kind] ?? null,
				href: `${assignmentsPath}/${a.id}`,
				userId: a.userId,
				open: isOpen(a),
			})),
			overduePeople: overdueIds.size,
			remindersOn: on,
			state,
			target,
			targets,
			clearHref: state || target ? assignmentsPath : null,
			moreHref:
				page.hasMore && page.nextCursor ? assignmentsHref(state, target, page.nextCursor) : null,
			firstHref: cursor ? assignmentsHref(state, target) : null,
			summary: cursor
				? `${shown} more`
				: page.hasMore
					? `The newest ${shown}`
					: `${shown} ${state || target ? "found" : "in all"}`,
			done: doneMessage(context),
			keep: keepMessage(context),
			error: sent.error ?? errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- One assignment ---------------------------------------------------------------

export interface AssignmentData extends AdminPage {
	id: string;
	person: string;
	title: string;
	state: State;
	stateLabel: string;
	tone: "neutral" | "success" | "destructive";
	facts: { name: string; value: string; code?: boolean; href?: string }[];
	/** Open: it can get a new due date, and be excused. */
	open: boolean;
	/** Monopane emails reminders: Remind is offered. */
	remindersOn: boolean;

	/** Can be withdrawn: not withdrawn already. */
	current: boolean;
	dueValue: string;
	values: Record<string, string>;
}

export function assignmentPage(context: PageContext): Promise<PageResult<AssignmentData>> {
	return signedIn(context, async (api, session) => {
		const id = context.params.assignmentId ?? "";
		const base = `/assignments/${encodeURIComponent(id)}`;
		const here = `${assignmentsPath}/${id}`;
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "change-due") {
				const due = text(form, "dueAt");
				if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new AdminRequestFailed(400, "Choose a date.");
				await api.send("PATCH", base, { dueAt: due });
				return go(context, here, "Due date changed");
			}
			if (action === "excuse") {
				const reason = text(form, "reason");
				if (!reason) throw new AdminRequestFailed(400, "Say why: an excusal takes a reason.");
				await api.send("PATCH", base, { excused: true, excusedReason: reason });
				return go(context, here, "Excused");
			}
			if (action === "remind") {
				const { userId } = await api.get<ApiAssignment>(base);
				return remind(context, api, here, [userId]);
			}
			if (action === "withdraw" && text(form, "confirm") === "yes") {
				await api.send("DELETE", base);
				return go(context, assignmentsPath, "Assignment withdrawn");
			}
			throw new AdminRequestFailed(400, "Nothing to do.");
		});
		if (result instanceof Response) return result;
		const assignment = await found(context, api.get<ApiAssignment>(base));
		if (assignment instanceof Response) return assignment;
		const user = (await people(api, [assignment.userId])).get(assignment.userId);
		const facts = [
			{ name: "Person", value: nameOf(user), href: `/admin/users/${assignment.userId}` },
			{ name: "Due", value: longDate(assignment.dueAt) },
			...assignment.dueChanges.map((change) => ({
				name: "Was due",
				value: `${longDate(change.dueAt)}, changed on ${longDate(change.changedAt)}`,
			})),
			{ name: "Assigned on", value: longDate(assignment.createdAt) },
			{ name: "Repeats", value: recurrenceText(assignment.recurrenceMonths) },
			...(assignment.kind !== "initial"
				? [{ name: "Cycle", value: `${KIND[assignment.kind]}, number ${assignment.cycle}` }]
				: []),
			...(assignment.completedAt
				? [
						{
							name: "Completed on",
							value: `${longDate(assignment.completedAt)}${assignment.completedOnTime ? ", on time" : ", late"}`,
						},
					]
				: []),
			...(assignment.contentVersion
				? [{ name: "Version", value: assignment.contentVersion.slice(0, 12), code: true }]
				: []),
			...(assignment.validUntil
				? [{ name: "Holds until", value: longDate(assignment.validUntil) }]
				: []),
			...(assignment.excusedAt
				? [
						{ name: "Excused on", value: longDate(assignment.excusedAt) },
						{ name: "Why", value: assignment.excusedReason ?? "" },
					]
				: []),
		];
		const open = isOpen(assignment);
		const reminded = open ? remindedText(assignment) : null;
		if (reminded) facts.push({ name: "Reminders", value: reminded });
		return {
			id: assignment.id,
			person: nameOf(user),
			title: assignment.title ?? "A course that was deleted",
			state: assignment.state,
			stateLabel: STATE_LABEL[assignment.state] ?? assignment.state,
			tone: stateTone(assignment.state),
			facts,
			open,
			remindersOn: await remindersOn(api),
			current: assignment.state !== "withdrawn",
			dueValue: assignment.dueAt.slice(0, 10),
			values: result.typed ?? {},
			done: doneMessage(context),
			error: result.error ?? errorMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Assigning --------------------------------------------------------------------

export interface AssignData extends AdminPage {
	targets: { value: string; label: string }[];
	/** The company directory's groups: empty without directory sync. */
	groups: { value: string; label: string }[];
	values: Record<string, string>;
}

export function assignPage(context: PageContext): Promise<PageResult<AssignData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const target = targetOf(text(form, "target"));
			const due = text(form, "dueAt");
			if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new FieldRefused("dueAt", "Choose a due date.");
			const who = await audienceFromForm(api, form);
			if ("unknown" in who && who.userIds.length === 0) {
				throw new FieldRefused(
					"people",
					`No user has the address or reference ${who.unknown.join(", ")}.`,
				);
			}
			const recurrenceMonths = whole(form, "recurrenceMonths", "Repeat every");
			const made = await api.send<{ created: number; data: unknown[] }>("POST", "/assignments", {
				...target,
				...("audience" in who ? { audience: who.audience } : { userIds: who.userIds }),
				dueAt: due,
				...(recurrenceMonths ? { recurrenceMonths } : {}),
			});
			const missed =
				"unknown" in who && who.unknown.length > 0
					? `Not found, so not assigned: ${who.unknown.slice(0, 20).join(", ")}${who.unknown.length > 20 ? ` and ${who.unknown.length - 20} more` : ""}.`
					: "";
			const count = made.created;
			return go(
				context,
				assignmentsPath,
				`${count} ${count === 1 ? "person" : "people"} assigned; ${made.data.length - count} had it already.`,
				"",
				missed,
			);
		});
		if (result instanceof Response) return result;
		return {
			targets: await assignable(api),
			groups: groupOptions(await directoryGroups(api)),
			values: result.typed ?? {
				who: "people",
				target: context.url.searchParams.get("target") ?? "",
			},
			error: result.error,
			errors: result.errors,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Rules ---------------------------------------------------------------------------

export interface RuleRow {
	id: string;
	/** How many people it has assigned. */
	reach: string;
	name: string;
	title: string;
	who: string;
	due: string;
	repeats: string;
	href: string | null;
}

const reachText = (count: number) =>
	count === 0 ? "Has assigned nobody yet" : `Has assigned ${peopleText(count)}`;

const peopleText = (count: number) => `${count} ${count === 1 ? "person" : "people"}`;

export interface RulesData extends AdminPage {
	rules: RuleRow[];
}

export function rulesPage(context: PageContext): Promise<PageResult<RulesData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const id = text(form, "rule");
			if (text(form, "do") === "delete-rule" && text(form, "confirm") === "yes" && id) {
				await api.send("DELETE", `/assignment-rules/${encodeURIComponent(id)}`);
				return go(context, rulesPath, "Rule deleted. Its open assignments were withdrawn.");
			}
			throw new AdminRequestFailed(400, "Nothing to do.");
		});
		if (result instanceof Response) return result;
		const rules = await api.all<ApiRule>("/assignment-rules");
		const groups = rules.some((rule) => rule.audience.kind === "group")
			? await directoryGroups(api)
			: [];
		const managers = await managerNames(api, rules);
		return {
			rules: rules.map((rule) => ({
				id: rule.id,
				reach: reachText(rule.assignedCount),
				name: rule.name ?? audienceText(rule.audience, groups, managers),
				title: rule.title ?? "A course that was deleted",
				who: audienceText(rule.audience, groups, managers),
				due: rule.dueAt
					? `By ${longDate(rule.dueAt)}`
					: `Within ${rule.dueDays} ${rule.dueDays === 1 ? "day" : "days"}${rule.dueFrom === "startDate" ? " of starting" : ""}`,
				repeats: recurrenceText(rule.recurrenceMonths),
				href: rule.title
					? assignmentsHref("", rule.courseId ? `course:${rule.courseId}` : `path:${rule.pathId}`)
					: null,
			})),
			done: doneMessage(context),
			keep: keepMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export interface NewRuleData extends AdminPage {
	targets: { value: string; label: string }[];
	/** The company directory's groups: empty without directory sync. */
	groups: { value: string; label: string }[];
	values: Record<string, string>;
}

export function newRulePage(context: PageContext): Promise<PageResult<NewRuleData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const target = targetOf(text(form, "target"));
			const dueDays = whole(form, "dueDays", "Due within");
			if (dueDays === undefined)
				throw new FieldRefused("dueDays", "Say within how many days it is due.");
			const choice = text(form, "who");
			if (!["all", "group", "directory", "work"].includes(choice))
				throw new AdminRequestFailed(400, "Choose who the rule reaches.");
			const who = await audienceFromForm(api, form);
			if (!("audience" in who)) throw new AdminRequestFailed(400, "Choose who the rule reaches.");
			const recurrenceMonths = whole(form, "recurrenceMonths", "Repeat every");
			const made = await api.send<ApiRule>("POST", "/assignment-rules", {
				name: optional(form, "name"),
				audience: who.audience,
				...target,
				dueDays,
				...(text(form, "fromStart") === "on" ? { dueFrom: "startDate" } : {}),
				...(recurrenceMonths ? { recurrenceMonths } : {}),
			});
			return made.assignedCount === 0
				? go(
						context,
						rulesPath,
						"Rule made.",
						"",
						"This rule has assigned nobody. Either nobody is in the group, department or company it names (check it for a typo), or everyone in it already had the course. It assigns each person who joins later.",
					)
				: go(context, rulesPath, `Rule made. ${peopleText(made.assignedCount)} assigned.`);
		});
		if (result instanceof Response) return result;
		return {
			targets: await assignable(api),
			groups: groupOptions(await directoryGroups(api)),
			values: result.typed ?? { dueDays: "30" },
			error: result.error,
			errors: result.errors,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Reminders -----------------------------------------------------------------------

/** The emails about a person's certifications, each of which can be off. */
export const CERTIFICATION_EMAILS = {
	earned: "When someone earns or renews a certification",
	renewal_open: "When they can renew it",
	ending_soon: "When it ends soon",
	ended: "When it has ended",
} as const;
export type CertificationEmail = keyof typeof CERTIFICATION_EMAILS;
const certificationEmails = Object.keys(CERTIFICATION_EMAILS) as CertificationEmail[];

interface ApiReminderSettings {
	remindersEnabled: boolean;
	/** Newer than some Monopanes: read with a default. */
	gradingEmailsEnabled?: boolean;
	/** The emails about certifications that are off. */
	certificationEmailsOff?: CertificationEmail[];
	daysBefore: number;
	overdueEveryDays: number;
	senderName: string | null;
	academyUrl: string | null;
	email: { perDay: number; sentToday: number; heldBackToday: number };
}

export interface RemindersData extends AdminPage {
	/** What the form shows: what is stored, or what was typed in a refused form. */
	values: {
		remindersEnabled: boolean;
		gradingEmailsEnabled: boolean;
		/** The emails about certifications that go. */
		certificationEmails: CertificationEmail[];
		daysBefore: string;
		overdueEveryDays: string;
		senderName: string;
		academyUrl: string;
	};
	/** The same, in words, for someone who may not change them. */
	summary: { name: string; value: string }[];
	limit: { perDay: number; sentToday: number; heldBackToday: number };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** A number of days from 1 to 60, from a form field. */
function reminderDays(form: FormData, name: string, label: string): number {
	const number = Number(text(form, name));
	if (!Number.isInteger(number) || number < 1 || number > 60) {
		throw new AdminRequestFailed(400, `${label} must be a whole number of days from 1 to 60.`);
	}
	return number;
}

/**
 * Whether Monopane emails the people who must take a course before its due
 * date, on it and while it is overdue; when; from which name; and which
 * address the email links to. The day's limit of reminder emails is
 * Monopane's, over every academy, and the page says what it held back.
 * Owners and admins change these; everyone else sees them.
 */
export function remindersPage(context: PageContext): Promise<PageResult<RemindersData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			if (text(form, "do") !== "save-reminders")
				throw new AdminRequestFailed(400, "Nothing to do.");
			const academyUrl = text(form, "academyUrl");
			if (academyUrl && !/^https:\/\/\S+$/.test(academyUrl)) {
				throw new AdminRequestFailed(400, "Give the site's address as an https address.");
			}
			await api.send("PUT", "/assignment-settings", {
				remindersEnabled: text(form, "remindersEnabled") === "on",
				gradingEmailsEnabled: text(form, "gradingEmailsEnabled") === "on",
				certificationEmailsOff: certificationEmails.filter((one) => text(form, one) !== "on"),
				daysBefore: reminderDays(form, "daysBefore", "Days before the due date"),
				overdueEveryDays: reminderDays(form, "overdueEveryDays", "Again while overdue"),
				senderName: text(form, "senderName") || null,
				academyUrl: academyUrl || null,
			});
			return go(context, remindersPath, "Saved. The next reminders go out with these settings.");
		});
		if (result instanceof Response) return result;
		const stored = await api.get<ApiReminderSettings>("/assignment-settings");
		const typed = result.typed;
		const going = certificationEmails.filter(
			(one) => !stored.certificationEmailsOff?.includes(one),
		);
		const values = typed
			? {
					remindersEnabled: typed.remindersEnabled === "on",
					gradingEmailsEnabled: typed.gradingEmailsEnabled === "on",
					certificationEmails: certificationEmails.filter((one) => typed[one] === "on"),
					daysBefore: typed.daysBefore ?? "",
					overdueEveryDays: typed.overdueEveryDays ?? "",
					senderName: typed.senderName ?? "",
					academyUrl: typed.academyUrl ?? "",
				}
			: {
					remindersEnabled: stored.remindersEnabled,
					gradingEmailsEnabled: stored.gradingEmailsEnabled !== false,
					certificationEmails: going,
					daysBefore: String(stored.daysBefore),
					overdueEveryDays: String(stored.overdueEveryDays),
					senderName: stored.senderName ?? "",
					academyUrl: stored.academyUrl ?? "",
				};
		return {
			values,
			summary: [
				{ name: "Email reminders", value: stored.remindersEnabled ? "On" : "Off" },
				{
					name: "Email about grading",
					value: stored.gradingEmailsEnabled === false ? "Off" : "On",
				},
				...certificationEmails.map((one) => ({
					name: CERTIFICATION_EMAILS[one],
					value: going.includes(one) ? "On" : "Off",
				})),
				{
					name: "Before the due date",
					value: plural(stored.daysBefore, "day before", "days before"),
				},
				{
					name: "Again while overdue",
					value: `Every ${plural(stored.overdueEveryDays, "day", "days")}`,
				},
				{ name: "From", value: stored.senderName ?? "The site's name" },
				{
					name: "Site address",
					value: stored.academyUrl ?? "The site's own address",
				},
			],
			limit: stored.email,
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
