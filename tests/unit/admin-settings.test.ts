import { describe, expect, it } from "vitest";
import { AdminRequestFailed, refusedFields } from "../../src/lib/admin/api";
import {
	FIELD_NAMES,
	TINTS,
	badgesNamingDomain,
	choices,
	documentFrom,
	fieldErrors,
	ownHeaderPrompt,
	summaryOf,
	valuesOf,
	workDomain,
} from "../../src/lib/admin/settings";

/**
 * The Settings page of the admin area (src/lib/admin/settings.ts): the form
 * is the settings document, a refused value is shown by the field it came
 * from, and someone who may not change them reads them as text.
 */
function form(values: Record<string, string>): FormData {
	const data = new FormData();
	for (const [name, value] of Object.entries(values)) data.set(name, value);
	return data;
}

describe("the settings form", () => {
	it("is the settings document: empty is unset, a box not ticked is off", () => {
		const document = documentFrom(
			form({
				"look.color": " #2F4BDB ",
				"look.darkColor": "#ABD000",
				"look.headerColor": "#4D148C",
				"look.font": "inter",
				"look.radius": "0.25",
				"look.tint": "",
				"look.logoUrl": "https://acme.test/logo.svg",
				"look.iconUrl": "",
				"words.name": "Acme Academy",
				"words.heading": "Learn Acme",
				"words.text": "",
				"words.termsUrl": "https://acme.test/terms",
				"words.privacyUrl": "",
				"words.language": "fr",
				"header.style": "floating",
				"features.catalog": "on",
				"features.selling": "on",
				"signIn.emailLink": "on",
				"signIn.access": "signed_in",
			}),
		);
		expect(document).toEqual({
			look: {
				color: "#2f4bdb",
				darkColor: "#abd000",
				headerColor: "#4d148c",
				colorScheme: "auto",
				font: "inter",
				radius: 0.25,
				tint: null,
				logoUrl: "https://acme.test/logo.svg",
				iconUrl: null,
			},
			words: {
				name: "Acme Academy",
				heading: "Learn Acme",
				text: null,
				termsUrl: "https://acme.test/terms",
				privacyUrl: null,
				language: "fr",
				// No box ticked: none, which Monopane refuses by name.
				languages: [],
			},
			header: { style: "floating" },
			navigation: { links: [], action: null },
			features: {
				catalog: true,
				paths: false,
				selling: true,
				certificates: false,
				userConnector: false,
				dispatches: false,
				accessCodes: false,
			},
			signIn: { emailLink: true, singleSignOn: false, access: "signed_in" },
		});
		// And back: the form shows what the document holds.
		const values = valuesOf(document);
		expect(values["look.radius"]).toBe("0.25");
		expect(values["look.tint"]).toBe("");
		expect(values["features.catalog"]).toBe("on");
		expect(values["features.paths"]).toBe("");
		expect(values["signIn.access"]).toBe("signed_in");
		expect(Object.keys(values).sort()).toEqual([...FIELD_NAMES].sort());
	});

	it("sends a number that is not one as typed, so Monopane names the field", () => {
		expect(documentFrom(form({ "look.radius": "round" })).look.radius).toBe("round");
	});

	it("keeps a value set elsewhere among the choices", () => {
		expect(choices(TINTS, "0.006")).toBe(TINTS);
		expect(choices(TINTS, "0.03").at(-1)).toEqual({ value: "0.03", label: "As set before (0.03)" });
	});
});

describe("a refused setting", () => {
	it("is shown by the field it came from, the template's names or the branding's", () => {
		const refused = new AdminRequestFailed(422, "look.color: Give a colour as #rrggbb", [
			{ field: "look.color", message: "Give a colour as #rrggbb" },
			{ field: "name", message: "The name may not contain control characters" },
			{ field: "settings", message: "Something else" },
		]);
		const { errors, rest } = fieldErrors(refused, FIELD_NAMES);
		expect(errors).toEqual({
			"look.color": "Give a colour as #rrggbb",
			"words.name": "The name may not contain control characters",
		});
		expect(rest).toBe("2 settings were not saved: see the fields marked below. Something else");
	});

	it("without fields named, is the message at the top", () => {
		const { errors, rest } = fieldErrors(new AdminRequestFailed(403, "Only owners"), FIELD_NAMES);
		expect(errors).toEqual({});
		expect(rest).toBe("Only owners");
	});

	it("is read from either shape of Monopane's answer", () => {
		expect(
			refusedFields({ fields: [{ field: "look.color", message: "No" }, { field: 1 }] }),
		).toEqual([{ field: "look.color", message: "No" }]);
		expect(refusedFields({ formErrors: [], fieldErrors: { color: ["Give a colour"] } })).toEqual([
			{ field: "color", message: "Give a colour" },
		]);
		expect(refusedFields(undefined)).toEqual([]);
	});
});

describe("the settings as text", () => {
	it("offers the academy's pages in each language ticked", () => {
		const ticked = form({ "words.language": "fr" });
		ticked.append("words.languages", "fr");
		ticked.append("words.languages", "en");
		expect(documentFrom(ticked).words).toMatchObject({ language: "fr", languages: ["fr", "en"] });
		expect(valuesOf(documentFrom(ticked))["words.languages"]).toBe("fr,en");
	});

	it("say what each one is, in words, for someone who may not change them", () => {
		const values = valuesOf(
			documentFrom(form({ "look.font": "lora", "features.paths": "on", "signIn.emailLink": "on" })),
		);
		const [look, words, languages, header, features, signIn] = summaryOf(values, true);
		// No language chosen: English, offered alone.
		expect(languages?.items).toEqual([
			{ name: "The academy's language", value: "English" },
			{ name: "Offered to visitors", value: "English" },
		]);
		expect(header?.items).toEqual([
			{ name: "Style", value: "A bar across the page" },
			{ name: "Links", value: "None" },
		]);
		expect(look?.items).toContainEqual({
			name: "Light or dark",
			value: "Each reader's own setting",
		});
		// Run by Monopane, the colours, typeface and corners are the stylesheet's (#698).
		expect(look?.items.map((item) => item.name)).toEqual(["Light or dark", "Logo", "Icon"]);
		expect(summaryOf(values, false)[0]?.items).toContainEqual({
			name: "Typeface",
			value: "Lora (serif)",
		});
		expect(words?.items).toContainEqual({ name: "Name", value: "The project's name" });
		expect(features?.items).toContainEqual({ name: "Learning paths", value: "On" });
		expect(features?.items).toContainEqual({ name: "Catalogue", value: "Off" });
		expect(signIn?.items).toContainEqual({ name: "A link by email", value: "On" });
		// As code of its own, only the look and the name are settings.
		expect(summaryOf(values, false).map((section) => section.title)).toEqual(["Look"]);
	});
});

describe("the domain Import brand starts from", () => {
	it("is the work address's, never a personal mailbox's", () => {
		expect(workDomain("ada@Acme.com")).toBe("acme.com");
		expect(workDomain("ada@gmail.com")).toBe("");
		expect(workDomain(undefined)).toBe("");
	});
});

describe("removing a domain that Open Badges name", () => {
	it("reads the count from Monopane's refusal, and from nothing else", () => {
		const refused = new AdminRequestFailed(
			409,
			"Send confirm=true to remove it anyway.",
			[],
			"DOMAIN_NAMES_BADGES",
			{ badges: 2, domains: ["learn.acme.com"] },
		);
		expect(badgesNamingDomain(refused)).toBe(2);
		const other = new AdminRequestFailed(409, "Nope.", [], "OTHER", { badges: 2 });
		expect(badgesNamingDomain(other)).toBeNull();
		expect(badgesNamingDomain(new AdminRequestFailed(400, "Bad."))).toBeNull();
	});
});

describe("Bring your own header (#639)", () => {
	it("tells the agent how the website is built and what its header holds", () => {
		const prompt = ownHeaderPrompt(
			"https://nuxt.com/",
			"nuxt",
			[{ label: "Docs", url: "https://nuxt.com/docs" }],
			{ label: "Get started", url: "https://nuxt.com/docs/getting-started" },
			"https://nuxt.com/logo.svg",
		);
		expect(prompt).toContain(
			"Built with: Nuxt (Vue). Add Astro's Vue integration: npx astro add vue.",
		);
		expect(prompt).toContain("layouts/default.vue");
		expect(prompt).toContain("Its header's links: Docs (https://nuxt.com/docs)");
		expect(prompt).toContain(
			"Its call to action: Get started (https://nuxt.com/docs/getting-started)",
		);
		expect(prompt).toContain("Its logo: https://nuxt.com/logo.svg");
		expect(prompt).toContain("academyNav(Astro)");
	});

	it("sends the agent to the academy's own source on a template (#704)", () => {
		const source = "https://api.monopane.io/projects/prj_1/source/commits";
		const prompt = ownHeaderPrompt("https://nuxt.com/", "nuxt", [], null, null, source);
		expect(prompt).toContain(`The academy's source: ${source} (the newest commit is the first).`);
		expect(prompt).toContain("its steps for an academy on a template");
		expect(prompt).toContain("Built with: Nuxt (Vue). Rebuild its header as an Astro component");
		expect(prompt).not.toContain("npx astro add");
		expect(prompt).toContain("commit the files you changed on top of the newest commit");
		expect(prompt).not.toContain("push a branch");
		expect(prompt).not.toContain("This repository is a copy");
		// An edit to SiteHeader.astro conflicts with each version that changes it (#1121).
		expect(prompt).toContain("point the SiteHeader import of src/layouts/Base.astro at that file");
		expect(prompt).not.toContain("Render it in src/components/blocks/SiteHeader.astro");
	});

	it("says what to do with a website it cannot tell, or a site builder's", () => {
		expect(ownHeaderPrompt("https://acme.com/", "other", [], null, null)).toContain(
			"Built with: not known.",
		);
		expect(ownHeaderPrompt("https://acme.com/", undefined, [], null, null)).toContain(
			"Built with: not known.",
		);
		expect(ownHeaderPrompt("https://acme.com/", "webflow", [], null, null)).toContain(
			"rebuild it as an Astro component",
		);
	});
});
