/**
 * People, Admins (/admin/users/admins): the people who may run this academy
 * without a Monopane account. Each is a person of the academy given a role
 * here: Admin, Editor, Viewer or Recipient. They sign in at /admin with their work
 * email: Monopane emails them a code, or sends them through their
 * company's sign-in when it has one. The site never signs them in itself.
 *
 * A Recipient's company is one the academy has (`GET /companies`: its
 * people's and its dispatches'), chosen, never typed, so it matches what
 * they see. A row's Change role opens a form of its own, company included.
 *
 * Monopane decides who may give which role (up to their own) and refuses
 * anything else; the page shows the forms only to someone it lets change
 * them.
 */
import { normaliseEmail, referenceForEmail } from "../auth/types";
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { canAddAhead, signInMode } from "./people";
import { personByEmail } from "./work";

export const ADMINS_PATH = "/admin/users/admins";

export const ROLES = [
	{
		value: "admin",
		label: "Admin",
		hint: "Runs the academy: courses, people, sign-in, prices and other admins. Payments, the domain and a company's sign-in stay with the owners.",
	},
	{ value: "editor", label: "Editor", hint: "Changes courses and people." },
	{ value: "viewer", label: "Viewer", hint: "Sees everything, changes nothing." },
	{
		value: "recipient",
		label: "Recipient",
		hint: "A viewer who may also download the packages of courses sent to other learning systems: for a client collecting their own. Only an admin gives it, and it takes Monopane's Business plan. With a company, they see only that company's packages, its people and their training.",
	},
] as const;
type Role = (typeof ROLES)[number]["value"];
const ROLE_LABEL = Object.fromEntries(ROLES.map((role) => [role.value, role.label])) as Record<
	Role,
	string
>;
export const isRole = (value: string): value is Role => ROLES.some((role) => role.value === value);

export interface ApiAdminRole {
	userId: string;
	role: Role;
	/** A recipient's company: they see only its dispatches. */
	company: string | null;
	email: string | null;
	displayName: string | null;
	deactivated: boolean;
}

export interface AdminRow {
	userId: string;
	name: string;
	email: string | null;
	href: string;
	role: Role;
	roleLabel: string;
	company: string | null;
	deactivated: boolean;
}

export interface AdminsData extends AdminPage {
	admins: AdminRow[];
	canManage: boolean;
	/** The academy's client companies, to give a Recipient one. */
	companies: string[];
	/** The admin whose role is being changed (`?change=`), shown in a form of its own. */
	change: AdminRow | null;
	/** What was sent in that form, when Monopane refused it. */
	changeValues: Record<string, string>;
	/** A new person can be added from the form. */
	addsPeople: boolean;
	values: Record<string, string>;
}

export function adminsPage(context: PageContext): Promise<PageResult<AdminsData>> {
	return signedIn(context, async (api, session) => {
		const companies = () => api.get<{ data: string[] }>("/companies").then((list) => list.data);
		/** A recipient's company, one the academy has (or the one they have now); "" for none or another role. */
		const companyOf = async (form: FormData, role: string): Promise<string> => {
			const company = text(form, "company");
			if (role !== "recipient" || !company) return "";
			if (company !== text(form, "current") && !(await companies()).includes(company)) {
				throw new AdminRequestFailed(400, "Choose one of the academy's companies.");
			}
			return company;
		};
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "add-admin") {
				const email = normaliseEmail(text(form, "email"));
				const role = text(form, "role");
				if (!email) throw new AdminRequestFailed(400, "Enter a valid email address.");
				if (!isRole(role)) throw new AdminRequestFailed(400, "Choose a role.");
				const company = await companyOf(form, role);
				let personId = (await personByEmail(api, email))?.id;
				if (!personId) {
					// A new person is added here, as People, Add a person does.
					if (!canAddAhead(context)) {
						throw new AdminRequestFailed(
							404,
							"Nobody in the academy has that email address, and this site adds people when they first sign in. Ask them to sign in once, then add them here.",
						);
					}
					const externalId = referenceForEmail(signInMode(context), email) as string;
					try {
						const made = await api.send<{ id: string }>("POST", "/users", { externalId, email });
						personId = made.id;
					} catch (failure) {
						if (!(failure instanceof AdminRequestFailed) || failure.status !== 409) throw failure;
						// Here already under that reference: go on with them.
						const found = await api.get<{ data: { id: string }[] }>("/users", {
							externalId,
							limit: 1,
						});
						if (!found.data[0]) throw failure;
						personId = found.data[0].id;
					}
				}
				await api.send("PUT", `/users/${encodeURIComponent(personId)}/admin-role`, {
					role,
					...(company ? { company } : {}),
				});
				return go(context, ADMINS_PATH, `${email} is now ${ROLE_LABEL[role].toLowerCase()}`);
			}
			const userId = encodeURIComponent(text(form, "user"));
			if (action === "change-role") {
				const role = text(form, "role");
				if (!isRole(role)) throw new AdminRequestFailed(400, "Choose a role.");
				const company = await companyOf(form, role);
				// A recipient with none is a recipient of the whole academy.
				const body = role === "recipient" ? { role, company: company || null } : { role };
				await api.send("PUT", `/users/${userId}/admin-role`, body);
				return go(context, ADMINS_PATH, "Role changed");
			}
			if (action === "remove-admin" && text(form, "confirm") === "yes") {
				await api.send("DELETE", `/users/${userId}/admin-role`);
				return go(context, ADMINS_PATH, "No longer an admin");
			}
			throw new AdminRequestFailed(400, "That cannot be done here.");
		});
		if (result instanceof Response) return result;
		const [list, canManage] = await Promise.all([
			api.get<{ data: ApiAdminRole[] }>("/admin-roles"),
			mayChange(context, "project.admin_roles.manage"),
		]);
		const admins = list.data.map((entry) => ({
			userId: entry.userId,
			name: entry.displayName || entry.email || "A person with no name",
			email: entry.email,
			href: `/admin/users/${entry.userId}`,
			role: entry.role,
			roleLabel: ROLE_LABEL[entry.role] ?? "Viewer",
			company: entry.company ?? null,
			deactivated: entry.deactivated,
		}));
		const changing = result.typed?.do === "change-role";
		const changeOf = changing ? result.typed?.user : context.url.searchParams.get("change");
		return {
			admins,
			canManage,
			companies: canManage ? await companies() : [],
			change: canManage ? (admins.find((admin) => admin.userId === changeOf) ?? null) : null,
			changeValues: changing ? (result.typed ?? {}) : {},
			addsPeople: canAddAhead(context),
			values: (!changing && result.typed) || { role: "editor" },
			done: result.error ? undefined : doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
