/**
 * The project's LTI platforms: what the LTI platforms page does
 * (/admin/platforms, and /admin/platforms/<id> for one).
 *
 * A platform is another LMS registered with the project once, through LTI
 * 1.3. Its teachers then add any course it offers to their own courses from
 * their content selection (Deep Linking), and each person is launched and
 * graded as with a dispatch of its own. A course is offered on a platform
 * by its dispatch (the course's Dispatches tab, or the dispatch's LTI
 * page). Adding, registering and deleting platforms are for the project's
 * owners and admins; Monopane refuses anyone else and the page says so.
 */
import type { PageContext, PageResult } from "../pages";
import { type AdminApi, AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";

/** The values an LMS gives when Monopane is added to it as a tool. */
export interface ApiLtiRegistration {
	issuer: string;
	clientId: string;
	deploymentIds: string[];
	authLoginUrl: string;
	authTokenUrl: string | null;
	jwksUrl: string;
	method: "manual" | "dynamic";
	platformName: string | null;
	/** Launches only through the LMS's storage. */
	requireStorage?: boolean;
}

export interface ApiLtiPlatform {
	id: string;
	name: string;
	registration: ApiLtiRegistration | null;
	tool: { loginUrl: string; launchUrl: string; jwksUrl: string; deepLinkingUrl: string };
	dispatchCount: number;
}

/** One platform, as its row shows it. */
export interface PlatformRow {
	id: string;
	name: string;
	registered: boolean;
	/** What the badge says. */
	stateLabel: string;
	/** Who it is registered with, and the courses it offers, in a line. */
	summary: string;
	href: string;
}

export interface PlatformsData extends AdminPage {
	platforms: PlatformRow[];
	values: Record<string, string>;
}

export interface PlatformData extends AdminPage {
	platform: { id: string; name: string };
	platformsHref: string;
	/** What the LMS asks for. */
	tool: { name: string; value: string }[];
	/** The LMS it is registered with, if it is. */
	registered: { title: string; items: { name: string; value: string; code?: boolean }[] } | null;
	/** The courses it offers, in a line. */
	offers: string;
	/** A dynamic registration link, when one was just made. */
	link: { url: string; until: string } | null;
	linkHref: string;
	values: Record<string, string>;
}

export const PLATFORMS_PATH = "/admin/platforms";
export const platformPath = (platformId: string) => `${PLATFORMS_PATH}/${platformId}`;

/** Who an LMS called itself, or its address. */
export const registeredWith = (r: ApiLtiRegistration) =>
	`${r.platformName ?? new URL(r.issuer).host}${r.method === "dynamic" ? " (dynamic registration)" : ""}`;

const courses = (count: number) =>
	count === 0 ? "offers no courses yet" : `offers ${count} ${count === 1 ? "course" : "courses"}`;

/** What a registration holds, to show; `grades` says where grades go. */
export function registrationFacts(r: ApiLtiRegistration, grades: string) {
	return {
		title: `Registered with ${registeredWith(r)}`,
		items: [
			{ name: "Platform ID", value: r.issuer },
			{ name: "Client ID", value: r.clientId, code: true },
			{
				name: "Deployments",
				value: r.deploymentIds.length > 0 ? r.deploymentIds.join(", ") : "Any",
				code: true,
			},
			{ name: "Grades", value: grades },
			{
				name: "Launches",
				value: r.requireStorage
					? "Only from inside their LMS"
					: "From their LMS, in a frame or a window",
			},
		],
	};
}

/** The registration's values in a form: what it has, for changing them. */
export function registrationValues(r: ApiLtiRegistration | null): Record<string, string> {
	return {
		issuer: r?.issuer ?? "",
		clientId: r?.clientId ?? "",
		deploymentIds: r?.deploymentIds.join(" ") ?? "",
		authLoginUrl: r?.authLoginUrl ?? "",
		authTokenUrl: r?.authTokenUrl ?? "",
		jwksUrl: r?.jwksUrl ?? "",
		requireStorage: r?.requireStorage ? "on" : "",
	};
}

/** What the form of an LMS's values sends to Monopane. */
export function registrationFrom(form: FormData) {
	return {
		issuer: text(form, "issuer"),
		clientId: text(form, "clientId"),
		deploymentIds: text(form, "deploymentIds")
			.split(/[\s,]+/)
			.filter(Boolean),
		authLoginUrl: text(form, "authLoginUrl"),
		authTokenUrl: text(form, "authTokenUrl") || null,
		jwksUrl: text(form, "jwksUrl"),
		requireStorage: text(form, "requireStorage") === "on",
	};
}

/** The project's platforms, newest first. */
export async function listPlatforms(api: AdminApi): Promise<ApiLtiPlatform[]> {
	const list = await api.get<{ data: ApiLtiPlatform[] }>("/lti/platforms");
	return list.data;
}

export function platformsPage(context: PageContext): Promise<PageResult<PlatformsData>> {
	return signedIn(context, async (api, session) => {
		const result = await handle(context, async (form) => {
			const made = await api.send<ApiLtiPlatform>("POST", "/lti/platforms", {
				name: text(form, "name"),
			});
			return go(
				context,
				platformPath(made.id),
				"Platform added. Give their LMS the URLs below, then register it here.",
			);
		});
		if (result instanceof Response) return result;

		const platforms = await listPlatforms(api);
		return {
			platforms: platforms.map((platform) => ({
				id: platform.id,
				name: platform.name,
				registered: platform.registration !== null,
				stateLabel: platform.registration ? "Registered" : "Not registered",
				summary: [
					platform.registration ? `Registered with ${registeredWith(platform.registration)}` : null,
					courses(platform.dispatchCount),
				]
					.filter(Boolean)
					.join(" · "),
				href: platformPath(platform.id),
			})),
			values: result.typed ?? {},
			done: doneMessage(context),
			error: result.error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

export function platformPage(context: PageContext): Promise<PageResult<PlatformData>> {
	return signedIn(context, async (api, session) => {
		const platformId = context.params.platformId ?? "";
		const path = platformPath(platformId);
		const result = await handle(context, async (form) => {
			const action = text(form, "do");
			if (action === "delete-platform") {
				await api.send("DELETE", `/lti/platforms/${platformId}`);
				return go(
					context,
					PLATFORMS_PATH,
					"Platform deleted: its launches are refused, and the courses it offered play from their packages again",
				);
			}
			if (action === "rename-platform") {
				await api.send("PATCH", `/lti/platforms/${platformId}`, { name: text(form, "name") });
				return go(context, path, "Platform renamed");
			}
			if (action === "unregister-platform") {
				await api.send("PATCH", `/lti/platforms/${platformId}`, { registration: null });
				return go(
					context,
					path,
					"Registration removed: nothing launches from their LMS until it is registered again",
				);
			}
			await api.send("PATCH", `/lti/platforms/${platformId}`, {
				registration: registrationFrom(form),
			});
			return go(context, path, "Registered: their teachers can add the courses it offers now");
		});
		if (result instanceof Response) return result;

		const platform = await found(context, api.get<ApiLtiPlatform>(`/lti/platforms/${platformId}`));
		if (platform instanceof Response) return platform;

		// A link is made when asked for, and shown once: it is not kept anywhere.
		let link: PlatformData["link"] = null;
		let error = result.error;
		if (context.url.searchParams.get("link") === "new" && context.request.method === "GET") {
			try {
				const made = await api.send<{ url: string; expiresAt: string }>(
					"POST",
					`/lti/platforms/${platformId}/registration-link`,
				);
				link = { url: made.url, until: longDate(made.expiresAt) };
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
			}
		}
		const r = platform.registration;
		return {
			platform: { id: platform.id, name: platform.name },
			platformsHref: PLATFORMS_PATH,
			tool: [
				{ name: "Login URL", value: platform.tool.loginUrl },
				{
					name: "Tool URL (also the redirect and content selection URL)",
					value: platform.tool.launchUrl,
				},
				{ name: "Public keyset URL", value: platform.tool.jwksUrl },
			],
			registered: r
				? registrationFacts(
						r,
						r.authTokenUrl ? "Sent to their LMS" : "Not sent: no access token URL",
					)
				: null,
			offers: `It ${courses(platform.dispatchCount)}. Offer a course on it from the course's Dispatches tab.`,
			link,
			linkHref: `${path}?link=new#register`,
			// What was typed into a refused form, the stored values in the others.
			values:
				result.typed?.do === "register-platform"
					? { name: platform.name, ...result.typed }
					: { ...registrationValues(r), name: platform.name, ...result.typed },
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
