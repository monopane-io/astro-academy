/**
 * People, Admins (/admin/users/admins): the people who may run this academy
 * without a Monopane account. Each is a person of the academy given a role
 * here: Admin, Editor, Viewer or Recipient. They sign in at /admin with their work
 * email: Monopane emails them a code, or sends them through their
 * company's sign-in when it has one. The site never signs them in itself.
 *
 * Monopane decides who may give which role (up to their own) and refuses
 * anything else; the page shows the forms only to someone it lets change
 * them.
 */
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
		hint: "A viewer who may also download the packages of courses sent to other learning systems: for a client collecting their own. Only an admin gives it. With a company, they see only that company's packages and nothing else.",
	},
] as const;
type Role = (typeof ROLES)[number]["value"];
const ROLE_LABEL = Object.fromEntries(ROLES.map((role) => [role.value, role.label])) as Record<
	Role,
	string
>;
export const isRole = (value: string): value is Role => ROLES.some((role) => role.value === value);

interface ApiAdminRole {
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
	values: Record<string, string>;
}

export function adminsPage(context: PageContext): Promise<PageResult<AdminsData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "add-admin") {
				const email = text(form, "email").toLowerCase();
				const role = text(form, "role");
				if (!email) throw new AdminRequestFailed(400, "Enter the person's email address.");
				if (!isRole(role)) throw new AdminRequestFailed(400, "Choose a role.");
				// A recipient's company keeps them to its dispatches; no other role has one.
				const company = role === "recipient" ? text(form, "company") : "";
				const person = await personByEmail(api, email);
				if (!person) {
					throw new AdminRequestFailed(
						404,
						"Nobody in the academy has that email address. Add them under People first.",
					);
				}
				await api.send("PUT", `/users/${encodeURIComponent(person.id)}/admin-role`, {
					role,
					...(company ? { company } : {}),
				});
				return go(context, ADMINS_PATH, `${email} is now ${ROLE_LABEL[role].toLowerCase()}`);
			}
			const userId = encodeURIComponent(text(form, "user"));
			if (action === "change-role") {
				const role = text(form, "role");
				if (!isRole(role)) throw new AdminRequestFailed(400, "Choose a role.");
				await api.send("PUT", `/users/${userId}/admin-role`, { role });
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
		return {
			admins: list.data.map((entry) => ({
				userId: entry.userId,
				name: entry.displayName || entry.email || "A person with no name",
				email: entry.email,
				href: `/admin/users/${entry.userId}`,
				role: entry.role,
				roleLabel: ROLE_LABEL[entry.role] ?? "Viewer",
				company: entry.company ?? null,
				deactivated: entry.deactivated,
			})),
			canManage,
			values: result.typed ?? { role: "editor" },
			done: result.error ? undefined : doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
