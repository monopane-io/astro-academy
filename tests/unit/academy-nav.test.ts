import { describe, expect, it } from "vitest";
import { academyNav } from "../../src/lib/academy-nav";
import { pageLanguage } from "../../src/lib/i18n";

/**
 * academyNav (src/lib/academy-nav.ts): what any header needs to show the
 * academy, by who is looking (DESIGN.md, "Bring your own header").
 */
function nav(path: string, locals: Record<string, unknown>) {
	return academyNav({
		url: new URL(`https://academy.example.com${path}`),
		locals: {
			config: { siteName: "Acme Academy" },
			user: null,
			admin: null,
			...pageLanguage("en"),
			reading: "en",
			languages: [],
			settings: {
				language: "en",
				languages: ["en"],
				navigation: {
					links: [{ label: "Pricing", url: "https://acme.com/pricing" }],
					action: null,
				},
			},
			...locals,
		} as unknown as App.Locals,
	});
}

describe("the academy's navigation", () => {
	it("gives a visitor the catalogue and Sign in, with the company's links", () => {
		const signedOut = nav("/", {});
		expect(signedOut.name).toBe("Acme Academy");
		expect(signedOut.pages).toEqual([{ href: "/", label: "Courses", current: true }]);
		expect(signedOut.user).toBe(null);
		expect(signedOut.signIn).toEqual({ href: "/sign-in", label: "Sign in" });
		expect(signedOut.company.links).toEqual([
			{ label: "Pricing", url: "https://acme.com/pricing" },
		]);
		// One language offered: no list of languages.
		expect(signedOut.languages).toEqual([]);
	});

	it("shows a visitor of a closed academy none of its pages, and someone signed in all of them", () => {
		const closed = (locals: Record<string, unknown>) =>
			nav("/credentials/abc", {
				settings: {
					language: "en",
					languages: ["en"],
					navigation: { links: [], action: null },
					signIn: { access: "signed_in" },
				},
				...locals,
			});
		expect(closed({}).pages).toEqual([]);
		expect(closed({}).signIn.href).toBe("/sign-in");
		expect(closed({ user: { name: "Ada", email: "ada@example.dev" } }).pages.length).toBe(2);
		expect(closed({ admin: { name: "Bo" } }).pages.map((page) => page.href)).toContain("/");
	});

	it("names its pages in the page's language, and links this page in each language to choose", () => {
		const french = nav("/courses/sql?from=home", {
			...pageLanguage("fr"),
			reading: "fr",
			languages: ["en", "fr", "de"],
		});
		expect(french.pages).toEqual([{ href: "/", label: "Cours", current: false }]);
		expect(french.languages).toEqual([
			{ tag: "en", name: "English", href: "/courses/sql?from=home&lang=en", current: false },
			{ tag: "fr", name: "Français", href: "/courses/sql?from=home&lang=fr", current: true },
			{ tag: "de", name: "Deutsch", href: "/courses/sql?from=home&lang=de", current: false },
		]);
	});

	it("marks the language courses are read in, though the academy's words are in another", () => {
		const japanese = nav("/", { reading: "ja", languages: ["en", "ja"] });
		expect(japanese.pages[0]?.label).toBe("Courses");
		expect(japanese.languages.map((item) => [item.name, item.current])).toEqual([
			["English", false],
			["日本語", true],
		]);
	});

	it("gives a signed-in manager who runs the academy every page", () => {
		const everything = nav("/my-learning", {
			user: { name: "Ada", email: "ada@example.com", manager: true },
			admin: {},
		});
		expect(everything.pages.map((p) => [p.label, p.current])).toEqual([
			["Courses", false],
			["My learning", true],
			["My team", false],
			["Admin", false],
		]);
		expect(everything.user).toEqual({ name: "Ada", email: "ada@example.com" });
		expect(everything.signOut).toBe("/sign-out");
	});

	it("lists the leaderboard for a signed-in user when the academy has it on", () => {
		const user = { name: "Ada", email: "ada@example.com" };
		const on = nav("/leaderboard", { user, points: { enabled: true, leaderboard: true } });
		expect(on.pages.find((p) => p.label === "Leaderboard")).toEqual({
			href: "/leaderboard",
			label: "Leaderboard",
			current: true,
		});
		const off = nav("/", { user, points: { enabled: true, leaderboard: false } });
		expect(off.pages.map((p) => p.label)).not.toContain("Leaderboard");
	});

	it("asks someone signed in only to run the academy to sign in to learn", () => {
		expect(nav("/", { admin: {} }).signIn.label).toBe("Sign in to learn");
	});
});
