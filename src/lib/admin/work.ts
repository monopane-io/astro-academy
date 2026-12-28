/**
 * What a company's HR system knows of each person, for the admin area: their
 * department, job title, location, employee number, cost center, start date
 * and manager. Shown on a person's page and changed there, and updated for
 * many people at once from a CSV file, checked first: the page lists what
 * would change, and nothing changes until the admin says so. A company with
 * a directory (People, Single sign-on) gets these from it instead.
 *
 * Monopane checks a manager: someone of this academy, never one who would end
 * up managing themselves. Its refusals are shown as they come.
 */
import { offeredLanguages } from "../i18n";
import { languageName } from "../metadata";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, type Page } from "./api";
import {
	doneMessage,
	found,
	go,
	handle,
	minutesLeft,
	permissionsOf,
	signedIn,
	text,
} from "./pages";
import { canAddAhead, emailReferencePrefix } from "./people";
import { plainReference } from "./plain-words";

/** A person as Monopane gives them, with their HR fields. Older Monopanes leave those out. */
export interface WorkUser {
	id: string;
	externalId: string;
	/** The two words shown for them, while the project hides names. */
	standIn?: string;
	displayName: string | null;
	email: string | null;
	department?: string | null;
	title?: string | null;
	location?: string | null;
	employeeNumber?: string | null;
	costCenter?: string | null;
	startDate?: string | null;
	managerId?: string | null;
	/** The client company they belong to, and the top company of its group. */
	company?: string | null;
	parentCompany?: string | null;
	/** The language they read: the language of Monopane's emails to them. */
	language?: string | null;
}

/** The fields, in the order a page shows them, with their names in words. */
export const WORK_FIELDS = [
	{ key: "department", label: "Department" },
	{ key: "title", label: "Job title" },
	{ key: "location", label: "Location" },
	{ key: "employeeNumber", label: "Employee number" },
	{ key: "costCenter", label: "Cost center" },
	{ key: "startDate", label: "Start date" },
	{ key: "company", label: "Company" },
	{ key: "parentCompany", label: "Parent company" },
] as const;
type WorkKey = (typeof WORK_FIELDS)[number]["key"];

/** A field's name in words, for what a file would change. */
const FIELD_NAMES: Record<string, string> = {
	displayName: "name",
	email: "email address",
	department: "department",
	title: "job title",
	location: "location",
	employeeNumber: "employee number",
	costCenter: "cost center",
	startDate: "start date",
	managerId: "manager",
	company: "company",
	parentCompany: "parent company",
};

const longDate = (day: string) =>
	new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

export const nameOf = (user: Pick<WorkUser, "displayName" | "email" | "externalId">) =>
	user.displayName ?? user.email ?? plainReference(user.externalId);

// --- On a person's page -------------------------------------------------------------

export interface WorkFacts {
	/** The fields that are set, in words. */
	facts: { name: string; value: string }[];
	/** Their company's page (its people, reports, sign-in and admins), when they have one. */
	company: { name: string; href: string } | null;
	/** Their manager's page, when they have one. */
	manager: { name: string; href: string } | null;
	/** How many report to them ("12", "100 or more"), the people list and the reports narrowed to them. */
	team: { count: string; href: string; reportsHref: string } | null;
	/** The form that changes these. */
	editHref: string;
}

/** What a person's page shows of their work: two reads, their manager and who reports to them. */
export async function workFacts(api: AdminApi, user: WorkUser): Promise<WorkFacts> {
	const [manager, reports] = await Promise.all([
		user.managerId
			? api.get<WorkUser>(`/users/${encodeURIComponent(user.managerId)}`).catch(() => null)
			: Promise.resolve(null),
		api
			.get<Page<WorkUser>>("/users", { managerId: user.id, limit: 100 })
			.catch((): Page<WorkUser> => ({ data: [], nextCursor: null, hasMore: false })),
	]);
	const facts: { name: string; value: string }[] = WORK_FIELDS.flatMap(({ key, label }) => {
		const value = user[key];
		if (!value) return [];
		return [{ name: label, value: key === "startDate" ? longDate(value) : value }];
	});
	if (manager) facts.push({ name: "Manager", value: nameOf(manager) });
	if (user.language) facts.push({ name: "Language", value: languageName(user.language, "en") });
	const count = reports.data.length;
	return {
		facts,
		company: user.company
			? { name: user.company, href: `/admin/users?company=${encodeURIComponent(user.company)}` }
			: null,
		manager: manager ? { name: nameOf(manager), href: `/admin/users/${manager.id}` } : null,
		team:
			count > 0
				? {
						count: reports.hasMore ? `${count} or more` : String(count),
						href: `/admin/users?manager=${encodeURIComponent(user.id)}`,
						reportsHref: `/admin/reports?manager=${encodeURIComponent(user.id)}`,
					}
				: null,
		editHref: `/admin/users/${user.id}/work`,
	};
}

// --- Changing one person's -----------------------------------------------------------

export interface WorkFormData {
	name: string;
	userId: string;
	values: Record<WorkKey | "manager" | "language", string>;
	/** The languages to choose from: the academy's, and the person's own if another. */
	languages: { value: string; label: string }[];
	/** A manager the email field cannot show, by name; the form offers to remove them. */
	unaddressedManager: string | null;
	removeManager: boolean;
	canChange: boolean;
	done?: string;
	error?: string;
	minutesLeft: number;
}

/** How many people a file names: its lines after the first. */
export const linesIn = (csv: string) => csv.trimEnd().split(/\r?\n/).length - 1;

/** The person whose address this is (or whose stand-in, where names are hidden); null when nobody's. */
export async function personByEmail(api: AdminApi, email: string): Promise<WorkUser | null> {
	const found = await api.get<Page<WorkUser>>("/users", { q: email, limit: 100 });
	const lower = email.toLowerCase();
	return (
		found.data.find(
			(user) => user.email?.toLowerCase() === lower || user.standIn?.toLowerCase() === lower,
		) ?? null
	);
}

/** `/admin/users/<id>/work`: one person's work details, and the form that changes them. */
export function workPage(context: PageContext): Promise<PageResult<WorkFormData>> {
	return signedIn(context, async (api, session) => {
		const userId = context.params.userId ?? "";
		const user = await found(context, api.get<WorkUser>(`/users/${encodeURIComponent(userId)}`));
		if (user instanceof Response) return user;
		const may = await permissionsOf(api);
		const canChange = may.has("project.users.write");
		const manager = user.managerId
			? await api.get<WorkUser>(`/users/${encodeURIComponent(user.managerId)}`).catch(() => null)
			: null;
		// The manager as the form shows them: blank when they have no address.
		const shownManager = manager?.email ?? "";
		const tags = [
			...new Set([
				...offeredLanguages(context.locals.settings).offers,
				...(user.language ? [user.language] : []),
			]),
		];
		const result = await handle(context, async (form) => {
			if (!canChange || text(form, "do") !== "save-work") {
				throw new AdminRequestFailed(400, "That cannot be done here.");
			}
			const change: Record<string, string | null | undefined> = {};
			for (const { key } of WORK_FIELDS) change[key] = text(form, key).slice(0, 200) || null;
			// Hidden with the names, so shown empty: left as it is unless one is typed.
			if (user.standIn && !change.employeeNumber) change.employeeNumber = undefined;
			const language = text(form, "language");
			if (language && !tags.includes(language)) {
				throw new AdminRequestFailed(400, "Choose one of the academy's languages.");
			}
			change.language = language || null;
			const managerEmail = text(form, "manager");
			if (managerEmail === shownManager && text(form, "noManager") !== "on") {
				// Left as it was shown: the manager stays, even one the form cannot show.
			} else if (!managerEmail) {
				change.managerId = null;
			} else {
				const manager = await personByEmail(api, managerEmail);
				if (!manager) {
					throw new AdminRequestFailed(400, "Nobody in the academy has that email address.");
				}
				change.managerId = manager.id;
			}
			await api.send("PATCH", `/users/${encodeURIComponent(user.id)}`, change);
			return go(context, `/admin/users/${user.id}`, "Work details saved", "work");
		});
		if (result instanceof Response) return result;
		const stored = {
			department: user.department ?? "",
			title: user.title ?? "",
			location: user.location ?? "",
			employeeNumber: user.employeeNumber ?? "",
			costCenter: user.costCenter ?? "",
			startDate: user.startDate ?? "",
			company: user.company ?? "",
			parentCompany: user.parentCompany ?? "",
			manager: shownManager,
			language: user.language ?? "",
		};
		return {
			name: nameOf(user),
			userId: user.id,
			values: { ...stored, ...(result.typed ?? {}) } as WorkFormData["values"],
			languages: tags.map((tag) => ({ value: tag, label: languageName(tag, "en") })),
			canChange,
			unaddressedManager: manager && !manager.email ? nameOf(manager) : null,
			removeManager: result.typed?.noManager === "on",
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- Many people's from a file -------------------------------------------------------

interface ImportRow {
	row: number;
	action: "create" | "update" | "unchanged" | "error";
	userId: string | null;
	externalId: string | null;
	changes: string[];
	error: { code: string; message: string } | null;
}

interface ImportReport {
	dryRun: boolean;
	plan: string;
	rows: number;
	created: number;
	updated: number;
	unchanged: number;
	errors: number;
	ignoredColumns: string[];
	results: ImportRow[];
}

interface ImportJob {
	id: string;
	type: string;
	status: string;
}

/** One line of the file, as the page lists it. */
export interface DetailsLine {
	line: number;
	who: string;
	/** "Changes department and manager", "Adds them", or why it cannot be done. */
	what: string;
	refused: boolean;
}

export interface DetailsData {
	/** May change people here. */
	canChange: boolean;
	whyNot: string;
	/** People the file names who are not here yet are added. */
	adds: boolean;
	/** What the file would do, after checking it; null before. */
	check: {
		counts: { name: string; value: string }[];
		lines: DetailsLine[];
		/** More lines than shown. */
		more: number;
		ignored: string[];
		/** What to send back to make the changes. */
		csv: string;
		plan: string;
		/** Something would change. */
		changes: boolean;
	} | null;
	/** What happened, after making the changes; null before. */
	outcome: { counts: { name: string; value: string }[]; running: boolean } | null;
	done?: string;
	error?: string;
	minutesLeft: number;
}

/** The largest file this page takes: ten thousand people with every column. */
const LARGEST_DETAILS_FILE = 4_000_000;
/** How many lines the check lists: those that change or cannot be done come first. */
const LINES_SHOWN = 200;

/** Why a line cannot be done, in words: Monopane's reason, without its names for things. */
function refusalOf(error: ImportRow["error"]): string {
	switch (error?.code) {
		case "AMBIGUOUS_EMAIL":
			return "More than one person here has this email address.";
		case "MANAGER_NOT_FOUND":
			return "The manager is nobody here and nobody in the file.";
		case "AMBIGUOUS_MANAGER":
			return "More than one person here could be this manager: name them by email address.";
		case "MANAGER_LOOP":
			return "This manager would end up managing themselves.";
		case "NOT_FOUND":
			return "Nobody here has this email address.";
		default: {
			// The rest name a column: say it as the page does.
			const message = (error?.message ?? "Cannot be done.").replace(
				/\b(externalId|displayName|email|department|title|location|employeeNumber|costCenter|startDate|managerId|company|parentCompany)\b/g,
				(name) => (name === "externalId" ? "reference" : (FIELD_NAMES[name] ?? name)),
			);
			const sentence = `${message.charAt(0).toUpperCase()}${message.slice(1)}`;
			return sentence.endsWith(".") ? sentence : `${sentence}.`;
		}
	}
}

/** Who a line is about: the address this site's sign-in names them by, or the reference. */
const whoOf = (result: ImportRow) =>
	result.externalId
		? plainReference(result.externalId.replace(/^(?:email|demo):/, ""))
		: `Line ${result.row}`;

function lineOf(result: ImportRow): DetailsLine {
	const who = whoOf(result);
	if (result.action === "error") {
		return { line: result.row, who, what: refusalOf(result.error), refused: true };
	}
	const fields = result.changes.map((change) => FIELD_NAMES[change] ?? change);
	const list =
		fields.length <= 1
			? (fields[0] ?? "")
			: `${fields.slice(0, -1).join(", ")} and ${fields[fields.length - 1]}`;
	const what =
		result.action === "create"
			? `Adds them${list ? `, with their ${list}` : ""}`
			: result.action === "update"
				? `Changes their ${list}`
				: "Nothing to change";
	return { line: result.row, who, what, refused: false };
}

function countsOf(report: ImportReport, adds: boolean): { name: string; value: string }[] {
	return [
		...(adds || report.created > 0 ? [{ name: "Added", value: String(report.created) }] : []),
		{ name: "Changed", value: String(report.updated) },
		{ name: "Already up to date", value: String(report.unchanged) },
		{ name: "Cannot be done", value: String(report.errors) },
	];
}

/**
 * `/admin/users/details`: a CSV file of people's work details. Sending it
 * checks it and lists what would change, line by line, changing nothing; the
 * second form makes exactly those changes, or none if anything changed in
 * between. A large file is done in the background.
 */
export function detailsPage(context: PageContext): Promise<PageResult<DetailsData>> {
	return signedIn(context, async (api, session) => {
		const may = await permissionsOf(api);
		const canChange = may.has("project.users.write");
		const adds = canAddAhead(context);
		const prefix = emailReferencePrefix(context);
		const data: DetailsData = {
			canChange,
			whyNot: canChange ? "" : "Your role in this project lets you see people, not change them.",
			adds,
			check: null,
			outcome: null,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
		if (context.request.method !== "POST") return data;
		const form = await context.request.formData();
		const options = {
			...(prefix ? { externalIdPrefix: prefix } : {}),
			createUsers: adds,
		};
		try {
			if (!canChange) throw new AdminRequestFailed(400, data.whyNot);
			if (text(form, "do") === "apply-details") {
				const csv = String(form.get("csv") ?? "");
				const answer = await api.send<ImportReport | ImportJob>("POST", "/users/import/csv", {
					csv,
					dryRun: false,
					expectedPlan: text(form, "plan"),
					...options,
				});
				if ("results" in answer) {
					data.outcome = { counts: countsOf(answer, adds), running: false };
				} else {
					data.outcome = {
						counts: [{ name: "Lines", value: String(linesIn(csv)) }],
						running: true,
					};
				}
				return data;
			}
			const file = form.get("file");
			if (!(file instanceof File) || file.size === 0) {
				throw new AdminRequestFailed(400, "Choose a CSV file to check.");
			}
			if (file.size > LARGEST_DETAILS_FILE) {
				throw new AdminRequestFailed(
					400,
					"The file is too large: send at most 10,000 people at a time.",
				);
			}
			const csv = await file.text();
			const report = await api.send<ImportReport>("POST", "/users/import/csv", {
				csv,
				dryRun: true,
				...options,
			});
			// What needs a look first: what cannot be done, then what changes.
			const order = { error: 0, create: 1, update: 2, unchanged: 3 } as const;
			const listed = [...report.results]
				.filter((result) => result.action !== "unchanged")
				.sort((a, b) => order[a.action] - order[b.action] || a.row - b.row);
			data.check = {
				counts: countsOf(report, adds),
				lines: listed.slice(0, LINES_SHOWN).map(lineOf),
				more: Math.max(0, listed.length - LINES_SHOWN),
				ignored: report.ignoredColumns,
				csv,
				plan: report.plan,
				changes: report.created + report.updated > 0,
			};
			return data;
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error =
				failure.code === "IMPORT_CHANGED"
					? "Someone's details changed since the file was checked, so nothing was changed. Check the file again."
					: failure.message;
			return data;
		}
	});
}

// --- The people list ----------------------------------------------------------------

/** The company, department and location values the academy's people have, each sorted, for a filter to offer. */
export async function workValues(api: AdminApi) {
	// Suggestions only: a read that fails leaves the fields to be typed in.
	// One page of people, so a big academy costs one read, not one per hundred.
	const people = await api
		.get<{ data: WorkUser[] }>("/users", { limit: 100 })
		.then((page) => page.data)
		.catch((failure) => {
			if (failure instanceof AdminRequestFailed) return [];
			throw failure;
		});
	const distinct = (pick: (user: WorkUser) => string | null | undefined) =>
		[...new Set(people.map(pick).filter((value): value is string => Boolean(value)))].sort((a, b) =>
			a.localeCompare(b),
		);
	return {
		company: distinct((user) => user.company),
		department: distinct((user) => user.department),
		location: distinct((user) => user.location),
	};
}

/** The person a list is narrowed to the team of, by name; null when it is not. */
export async function managerNamed(api: AdminApi, managerId: string): Promise<string | null> {
	if (!managerId) return null;
	const manager = await api
		.get<WorkUser>(`/users/${encodeURIComponent(managerId)}`)
		.catch((failure) => {
			// Only a manager who is gone is no one: any other failure is shown, not a list of everyone.
			if (failure instanceof AdminRequestFailed && failure.status === 404) return null;
			throw failure;
		});
	return manager ? nameOf(manager) : null;
}
