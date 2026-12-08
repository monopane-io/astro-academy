import type { AstroGlobal } from "astro";
import type { NavigationLink } from "./settings";

/** One of the academy's own pages in its navigation. */
export interface AcademyPage {
	href: string;
	label: string;
	/** The page being shown: give its link `aria-current="page"`. */
	current: boolean;
}

/**
 * What the academy needs from whatever header a site wears, as data:
 * `SiteHeader` renders it, and so can a company's own header (DESIGN.md,
 * "Bring your own header"). Every page of it must stay reachable, on a wide
 * window and on a phone.
 */
export interface AcademyNav {
	/** The academy's name, linked to its home page ("/"). */
	name: string;
	/** Its pages by who is looking: Courses, My learning, Leaderboard (when on), My team (a manager), Admin (an admin). */
	pages: AcademyPage[];
	/** The signed-in user, or null. */
	user: { name: string; email: string } | null;
	/** Signing in, shown while `user` is null: a plain link, not fetched ahead. */
	signIn: { href: string; label: string };
	/** Signing out, shown while `user` is set: a form that POSTs to this address, never a link. */
	signOut: string;
	/** The company's own links and call to action, from the settings (Import brand copies them). */
	company: { links: NavigationLink[]; action: NavigationLink | null };
}

/** The pages a visitor can go to from the top bar and the foot, by who they are. */
function sitePages(
	path: string,
	signedIn: boolean,
	admin: boolean,
	manager: boolean,
	leaderboard: boolean,
) {
	return [
		{ href: "/", label: "Courses", current: path === "/" },
		...(signedIn
			? [{ href: "/my-learning", label: "My learning", current: path === "/my-learning" }]
			: []),
		...(signedIn && leaderboard
			? [{ href: "/leaderboard", label: "Leaderboard", current: path === "/leaderboard" }]
			: []),
		...(signedIn && manager
			? [{ href: "/my-learning/team", label: "My team", current: path === "/my-learning/team" }]
			: []),
		...(admin ? [{ href: "/admin", label: "Admin", current: false }] : []),
	];
}

/** The academy's navigation for this request: `academyNav(Astro)` in any header. */
export function academyNav({ url, locals }: Pick<AstroGlobal, "url" | "locals">): AcademyNav {
	const { config, user, admin, settings, points } = locals;
	return {
		name: config.siteName,
		pages: sitePages(
			url.pathname,
			Boolean(user),
			Boolean(admin),
			Boolean(user?.manager),
			Boolean(points?.enabled && points.leaderboard),
		),
		user: user ? { name: user.name, email: user.email } : null,
		// Someone signed in to run the academy, not to learn in it, is asked to sign in to learn.
		signIn: { href: "/sign-in", label: admin ? "Sign in to learn" : "Sign in" },
		signOut: "/sign-out",
		company: settings?.navigation ?? { links: [], action: null },
	};
}
