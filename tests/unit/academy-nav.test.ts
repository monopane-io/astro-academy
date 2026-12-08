import { describe, expect, it } from "vitest";
import { academyNav } from "../../src/lib/academy-nav";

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
			settings: {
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
