/**
 * People, for the admin area: adding someone, a list of people from a
 * spreadsheet, enrolling and dropping, deactivating, and an invitation by
 * email. What the pages under /admin/users change; users.ts reads.
 *
 * Every call is made with the signed-in admin's token, so Monopane decides
 * what this person may do: someone who may only look (a viewer) sees no
 * button that changes anything, and Monopane would refuse it anyway.
 *
 * Someone added here is given the reference (Monopane's `externalId`) this
 * site's own sign-in gives their address, so they are the same user when
 * they first sign in. Where people sign in elsewhere (AUTH_MODE jwt or oidc,
 * or only through their company's single sign-on) that reference cannot be
 * known before, so they are added when they first sign in, and the pages say so.
 */
import { env } from "cloudflare:workers";
import { getAuthAdapter } from "../auth";
import { resendSender } from "../auth/email";
import { INVITATION_TTL, makeSignInLink } from "../auth/magic-link";
import { normaliseEmail, normaliseName, referenceForEmail } from "../auth/types";
import type { AuthMode } from "../config";
import { offeredLanguages } from "../i18n";
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed, FieldRefused, type Page } from "./api";
import { type AdminPage, go, handle, minutesLeft, permissionsOf, signedIn, text } from "./pages";
import { type FileProblem, LARGEST_FILE, MOST_PEOPLE_AT_ONCE, readPeopleFile } from "./people-file";

interface ApiUser {
	id: string;
	externalId: string;
	displayName: string | null;
	email: string | null;
	deactivatedAt?: string | null;
}
interface Named {
	id: string;
	title: string;
	status: string;
	/** The courses to complete before enrolling, for a course. Newer than some Monopanes. */
	prerequisites?: string[];
	/** For a path: which earlier completions of its courses count. Newer than some Monopanes. */
	acceptCompletionsWithinMonths?: number | null;
}
interface ImportResult {
	created: ApiUser[];
	/** `userId`: for DUPLICATE_EXTERNAL_ID, the person who has the reference already. */
	failed: { index: number; code: string; message: string; userId?: string }[];
}

const usersPath = "/admin/users";

// --- What this person may do, and what this site can do --------------------------

/** The sign-in this site runs: the adapter's mode, whatever AUTH_MODE asked for. */
export function signInMode(context: PageContext): AuthMode {
	return getAuthAdapter(context.locals.config, env.MAGIC_LINKS).mode;
}

/**
 * Whether people can be added before they sign in: this site's own sign-in
 * decides their reference from their address (email link, or demo), and,
 * run from a template, the email link is on.
 */
/**
 * What this site's own sign-in puts before a person's address to name them
 * (`email:`), so a person added from a file is the one who signs in; null
 * where the site cannot know it before they sign in.
 */
export function emailReferencePrefix(context: PageContext): string | null {
	return referenceForEmail(signInMode(context), "");
}

export function canAddAhead(context: PageContext): boolean {
	const mode = signInMode(context);
	if (referenceForEmail(mode, "a@b.c") === null) return false;
	return mode !== "magic-link" || context.locals.settings.signIn.emailLink;
}

/** Whether this site can email someone an invitation: it signs people in by email link. */
export function canInvite(context: PageContext): boolean {
	return signInMode(context) === "magic-link" && context.locals.settings.signIn.emailLink;
}

/** What someone who may only look is told on a page that adds people. */
const ONLY_LOOKS = "Your role in this project lets you see people, not add or change them.";

/**
 * Whether this person may add people here, and if not, why, in words: their
 * role, or a site whose people are added when they first sign in.
 */
async function addingHere(
	context: PageContext,
	api: AdminApi,
): Promise<{ canAdd: boolean; whyNot: string }> {
	const may = await permissionsOf(api);
	if (!may.has("project.users.write")) return { canAdd: false, whyNot: ONLY_LOOKS };
	if (!canAddAhead(context)) return { canAdd: false, whyNot: addedWhenTheySignIn(context) };
	return { canAdd: true, whyNot: "" };
}

/** Why people cannot be added here, in words, for the pages that would offer it. */
export function addedWhenTheySignIn(context: PageContext): string {
	return signInMode(context) === "magic-link"
		? "People here sign in through their company's own sign-in, so they appear the first time they sign in."
		: "People here sign in through your own product, so they appear the first time they sign in.";
}

// --- Enrolling ------------------------------------------------------------------------

/**
 * A course's name in a list to enrol or assign from, saying when it needs
 * other (published) courses completed first: enrolling or assigning from the
 * admin area lets the person in anyway.
 */
export function withCoursesBefore(
	course: { title: string; prerequisites?: string[] },
	courses: { id: string; status: string }[],
): string {
	const before = (course.prerequisites ?? []).some((id) =>
		courses.some((item) => item.id === id && item.status === "published"),
	);
	return before ? `${course.title} (has courses before it)` : course.title;
}

/**
 * A path's name in the same lists, saying when it asks for finished courses
 * again: putting someone in it can start those over. An older Monopane sends
 * no such field, and starts nothing over.
 */
export function pathLabel(path: {
	title: string;
	acceptCompletionsWithinMonths?: number | null;
}): string {
	return path.acceptCompletionsWithinMonths != null
		? `${path.title} (path, can ask for finished courses again)`
		: `${path.title} (path)`;
}

/** What someone can be enrolled in: published courses and paths, by title. */
export async function enrollable(api: AdminApi): Promise<{ value: string; label: string }[]> {
	const [courses, paths] = await Promise.all([
		api.all<Named>("/courses"),
		api.all<Named>("/paths"),
	]);
	const live = (items: Named[]) =>
		items
			.filter((item) => item.status === "published")
			.sort((a, b) => a.title.localeCompare(b.title));
	return [
		...live(courses).map((course) => ({
			value: `course:${course.id}`,
			label: withCoursesBefore(course, courses),
		})),
		...live(paths).map((path) => ({ value: `path:${path.id}`, label: pathLabel(path) })),
	];
}

/** `course:crs_...` or `path:pth_...` from a form, or null for none. */
function targetOf(value: string): { kind: "course" | "path"; id: string } | null {
	if (!value) return null;
	const [kind, id] = value.split(":");
	if (!id || (kind !== "course" && kind !== "path")) {
		throw new AdminRequestFailed(400, "Choose a course or a path.");
	}
	return { kind, id };
}

/**
 * Enrol one person. In a course, as someone who runs the academy grants it:
 * past a price, and past the order of a path they are on. In a path, as the
 * path itself enrols.
 */
export async function enrolPerson(
	api: AdminApi,
	userId: string,
	target: { kind: "course" | "path"; id: string },
): Promise<"enrolled" | "already"> {
	try {
		if (target.kind === "course") {
			await api.send("POST", `/courses/${encodeURIComponent(target.id)}/enrollments`, {
				userId,
				grant: true,
			});
		} else {
			await api.send("POST", `/paths/${encodeURIComponent(target.id)}/enrollments`, { userId });
		}
		return "enrolled";
	} catch (failure) {
		if (failure instanceof AdminRequestFailed && failure.status === 409) return "already";
		throw failure;
	}
}

// --- Inviting ------------------------------------------------------------------------

/**
 * Email someone an invitation: a link that signs them in once, within seven
 * days. Sent with the admin's token through Monopane when the site sends its
 * sign-in emails that way, or through the site's own email account.
 */
export async function invite(
	context: PageContext,
	api: AdminApi,
	person: { email: string; name: string | null; language?: string | null },
): Promise<void> {
	const { config } = context.locals;
	const store = env.MAGIC_LINKS;
	if (!canInvite(context) || !store) {
		throw new AdminRequestFailed(400, "This site does not sign people in by email link.");
	}
	const link = await makeSignInLink(
		store,
		{
			email: person.email,
			name: normaliseName(person.name ?? "", person.email),
			next: "/my-learning",
			origin: context.url.origin,
		},
		INVITATION_TTL,
	);
	const siteName = config.siteName;
	if (config.emailVia === "monopane") {
		try {
			await api.send("POST", "/sign-in-emails", {
				to: person.email,
				link,
				siteName,
				purpose: "invitation",
				// The person's language, else the academy's (#609).
				language: person.language || offeredLanguages(context.locals.settings).own,
			});
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			throw new AdminRequestFailed(
				failure.status,
				failure.status === 409
					? `${person.email} signs in through their company's own sign-in: no invitation is needed. They can sign in from the site.`
					: failure.status === 429
						? "Too many invitations and sign-in emails were sent for now. Try again later."
						: failure.status === 422
							? "Invitations can be sent only from the site's own address, not from this copy of it."
							: `The invitation could not be sent: ${failure.message}`,
			);
		}
		return;
	}
	if (!config.resendApiKey || !config.emailFrom) {
		throw new AdminRequestFailed(400, "This site has no way to send email set up.");
	}
	try {
		await resendSender(config.resendApiKey, config.emailFrom).send({
			to: person.email,
			link,
			siteName,
			purpose: "invitation",
			subject: `You have been added to ${siteName}`,
			text: [
				`You have been added to ${siteName}. Use this link to sign in:`,
				"",
				link,
				"",
				"It works once and expires in 7 days. After that, sign in from the site with this email address.",
				"If you were not expecting it, ignore this email.",
			].join("\n"),
		});
	} catch (error) {
		console.error("An invitation could not be sent:", error);
		throw new AdminRequestFailed(503, "The invitation could not be sent. Try again in a moment.");
	}
}

// --- Adding one person -----------------------------------------------------------------

export interface NewPersonData extends AdminPage {
	targets: { value: string; label: string }[];
	values: Record<string, string>;
	/** People can be added here before they sign in. */
	canAdd: boolean;
	/** Why not, when they cannot. */
	whyNot: string;
	/** An invitation can be emailed. */
	canInvite: boolean;
}

export function newPersonPage(context: PageContext): Promise<PageResult<NewPersonData>> {
	return signedIn(context, async (api, session) => {
		const adding = await addingHere(context, api);
		const result = await handle(context, async (form) => {
			if (!adding.canAdd) throw new AdminRequestFailed(403, adding.whyNot);
			const email = normaliseEmail(text(form, "email"));
			if (!email) throw new FieldRefused("email", "Enter a valid email address.");
			const name = text(form, "name").replace(/\s+/g, " ").slice(0, 500) || null;
			const target = targetOf(text(form, "target"));
			const reference = referenceForEmail(signInMode(context), email) as string;
			let person: ApiUser;
			let added = true;
			try {
				person = await api.send<ApiUser>("POST", "/users", {
					externalId: reference,
					email,
					...(name ? { displayName: name } : {}),
				});
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed) || failure.status !== 409) throw failure;
				// Here already: go on with them.
				const found = await api.get<Page<ApiUser>>("/users", { externalId: reference, limit: 1 });
				if (!found.data[0]) throw failure;
				person = found.data[0];
				added = false;
				if (person.deactivatedAt && text(form, "invite") === "on") {
					throw new AdminRequestFailed(400, "Make them active again before inviting them.");
				}
			}
			const said = [added ? `${name ?? email} added` : `${name ?? email} was here already`];
			if (target) {
				const enrolled = await enrolPerson(api, person.id, target);
				said.push(enrolled === "enrolled" ? "enrolled" : "was enrolled already");
			}
			if (text(form, "invite") === "on") {
				await invite(context, api, { email, name });
				said.push("invited by email");
			}
			return go(context, `${usersPath}/${person.id}`, `${said.join(", ")}.`);
		});
		if (result instanceof Response) return result;
		return {
			targets: adding.canAdd ? await enrollable(api) : [],
			values: result.typed ?? { invite: canInvite(context) ? "on" : "" },
			canAdd: adding.canAdd,
			whyNot: adding.whyNot,
			canInvite: canInvite(context),
			error: result.error,
			errors: result.errors,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

// --- A list of people from a file ---------------------------------------------------------

export interface ImportOutcome {
	added: number;
	already: number;
	/** Lines Monopane did not add, and why. */
	refused: FileProblem[];
	/** Enrolled in what was chosen, and what in. */
	enrolled: number;
	enrolledIn: string | null;
	/** Lines that could not be enrolled, and why. */
	notEnrolled: FileProblem[];
}

export interface ImportData extends AdminPage {
	targets: { value: string; label: string }[];
	target: string;
	canAdd: boolean;
	whyNot: string;
	/** What is wrong with the file, line by line: nobody was added. */
	problems: FileProblem[];
	/** What happened, once a good file was sent. */
	outcome: ImportOutcome | null;
	most: number;
}

/** What Monopane's import said about one line it did not add, in words. */
function refusalText(code: string, email: string): string {
	if (code === "DUPLICATE_EMAIL") {
		return `${email} is already used by someone who signs in another way. They were not added again.`;
	}
	return `${email} could not be added.`;
}

export function importPage(context: PageContext): Promise<PageResult<ImportData>> {
	return signedIn(context, async (api, session) => {
		const adding = await addingHere(context, api);
		const targets = adding.canAdd ? await enrollable(api) : [];
		const data: ImportData = {
			targets,
			target: "",
			canAdd: adding.canAdd,
			whyNot: adding.whyNot,
			problems: [],
			outcome: null,
			most: MOST_PEOPLE_AT_ONCE,
			minutesLeft: minutesLeft(session.expires),
		};
		if (context.request.method !== "POST") return data;

		const form = await context.request.formData();
		data.target = text(form, "target");
		try {
			if (!data.canAdd) throw new AdminRequestFailed(400, data.whyNot);
			const file = form.get("file");
			if (!(file instanceof File) || file.size === 0) {
				throw new AdminRequestFailed(400, "Choose a CSV file to upload.");
			}
			if (file.size > LARGEST_FILE) {
				throw new AdminRequestFailed(
					400,
					"The file is too large. Upload at most 500 people at a time.",
				);
			}
			const { people, problems } = readPeopleFile(await file.text());
			if (problems.length > 0) {
				data.problems = problems;
				return data;
			}
			const target = targetOf(data.target);
			data.outcome = await addPeople(context, api, people, target, targets);
			return data;
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			data.error = failure.message;
			return data;
		}
	});
}

/**
 * Add the people of a checked file in one request to Monopane, then enrol
 * those added and those here already, if asked. Every line is accounted for
 * in what comes back.
 */
async function addPeople(
	context: PageContext,
	api: AdminApi,
	people: { line: number; email: string; name: string | null }[],
	target: { kind: "course" | "path"; id: string } | null,
	targets: { value: string; label: string }[],
): Promise<ImportOutcome> {
	const mode = signInMode(context);
	const rows = people.map((person) => ({
		externalId: referenceForEmail(mode, person.email) as string,
		email: person.email,
		...(person.name ? { displayName: person.name } : {}),
	}));
	const result = await api.send<ImportResult>("POST", "/users/import", { users: rows });
	const outcome: ImportOutcome = {
		added: result.created.length,
		already: 0,
		refused: [],
		enrolled: 0,
		enrolledIn: target
			? (targets.find((item) => item.value === `${target.kind}:${target.id}`)?.label ?? null)
			: null,
		notEnrolled: [],
	};
	const ids = new Map<number, string>();
	const byReference = new Map(result.created.map((user) => [user.externalId, user.id]));
	rows.forEach((row, index) => {
		const id = byReference.get(row.externalId);
		if (id) ids.set(index, id);
	});
	for (const failed of result.failed) {
		const person = people[failed.index];
		if (!person) continue;
		if (failed.code === "DUPLICATE_EXTERNAL_ID") {
			outcome.already++;
			// Monopane names the person here already, to enrol them too.
			if (failed.userId) ids.set(failed.index, failed.userId);
			continue;
		}
		outcome.refused.push({ line: person.line, text: refusalText(failed.code, person.email) });
	}
	if (!target) return outcome;
	const lineOf = new Map([...ids].map(([index, userId]) => [userId, people[index]]));
	// A hundred at a time. A course as a grant: past a price, as one person is
	// enrolled. A path as one person is: its courses as the path allows.
	const userIds = [...ids.values()];
	const bulk =
		target.kind === "course"
			? `/courses/${encodeURIComponent(target.id)}/enrollments/bulk`
			: `/paths/${encodeURIComponent(target.id)}/enrollments/bulk`;
	for (let start = 0; start < userIds.length; start += 100) {
		let batch: {
			created: unknown[];
			failed: { userId: string; code: string; message: string }[];
		};
		try {
			batch = await api.send<typeof batch>("POST", bulk, {
				userIds: userIds.slice(start, start + 100),
				...(target.kind === "course" ? { grant: true } : {}),
			});
		} catch (failure) {
			// Those added stay added: say so, and why the rest were not enrolled.
			if (!(failure instanceof AdminRequestFailed)) throw failure;
			outcome.notEnrolled.push({ line: null, text: failure.message });
			break;
		}
		outcome.enrolled += batch.created.length;
		for (const failed of batch.failed) {
			if (failed.code === "ALREADY_ENROLLED") {
				outcome.enrolled++;
				continue;
			}
			const person = lineOf.get(failed.userId);
			outcome.notEnrolled.push({
				line: person?.line ?? null,
				text: `${person?.email ?? "Someone"}: ${failed.message}`,
			});
		}
	}
	return outcome;
}

// --- On a person's page -----------------------------------------------------------------

/**
 * What a person's page changes, from its forms (`do`): enrol, drop or bring
 * back an enrolment, deactivate or make active again, and invite. Returns the
 * redirect, or null when the form was not one of these.
 */
export async function personAction(
	context: PageContext,
	api: AdminApi,
	user: ApiUser,
	form: FormData,
): Promise<Response | null> {
	const here = `${usersPath}/${user.id}`;
	const name = user.displayName ?? user.email ?? "They";
	const action = text(form, "do");
	if (action === "enrol") {
		const target = targetOf(text(form, "target"));
		if (!target) throw new AdminRequestFailed(400, "Choose a course or a path.");
		const done = await enrolPerson(api, user.id, target);
		return go(context, here, done === "enrolled" ? "Enrolled" : "Enrolled already", "courses");
	}
	if (action === "drop" && text(form, "confirm") === "yes") {
		await api.send("PATCH", `/enrollments/${encodeURIComponent(text(form, "enrollment"))}`, {
			status: "dropped",
		});
		return go(context, here, `Dropped from ${text(form, "course").slice(0, 100)}`, "courses");
	}
	if (action === "restore") {
		await api.send("PATCH", `/enrollments/${encodeURIComponent(text(form, "enrollment"))}`, {
			status: "active",
			grant: true,
		});
		return go(context, here, `Enrolled again in ${text(form, "course").slice(0, 100)}`, "courses");
	}
	if (action === "deactivate" && text(form, "confirm") === "yes") {
		await api.send("PATCH", `/users/${encodeURIComponent(user.id)}`, { deactivated: true });
		return go(context, here, `${name} can no longer sign in`);
	}
	if (action === "reactivate") {
		await api.send("PATCH", `/users/${encodeURIComponent(user.id)}`, { deactivated: false });
		return go(context, here, `${name} can sign in again`);
	}
	if (action === "invite") {
		if (!user.email) throw new AdminRequestFailed(400, "There is no email address to send it to.");
		if (user.deactivatedAt) {
			throw new AdminRequestFailed(400, "Make them active again before inviting them.");
		}
		await invite(context, api, {
			email: user.email,
			name: user.displayName,
			language: (user as { language?: string | null }).language,
		});
		return go(context, here, `Invitation sent to ${user.email}`);
	}
	return null;
}
