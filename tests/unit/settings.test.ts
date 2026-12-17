import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { toBrand } from "../../src/lib/brand";
import {
	ALL_ON,
	accessOf,
	brandOf,
	codeSettings,
	fileSettings,
	templateSettings,
} from "../../src/lib/settings";

const STARTER = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/**
 * The academy's settings (src/lib/settings.ts): as code of its own,
 * everything is on; run by Monopane from a template, what Monopane answers,
 * checked value by value before any page shows it.
 */
describe("the academy's settings", () => {
	it("are everything on when the academy runs as code of its own", () => {
		expect(codeSettings("Courses for you")).toEqual({
			template: null,
			language: "en",
			languages: ["en"],
			heading: null,
			text: "Courses for you",
			iconUrl: null,
			termsUrl: null,
			privacyUrl: null,
			header: { style: "bar" },
			navigation: { links: [], action: null },
			features: ALL_ON,
			signIn: { emailLink: true, singleSignOn: true, access: "open" },
		});
	});

	it("take what Monopane answers for a template", () => {
		const settings = templateSettings("academy", {
			look: { color: "#2f4bdb", iconUrl: "https://acme.test/icon.png" },
			words: {
				name: "Acme Academy",
				heading: "Learn Acme",
				text: "Line one\nLine two",
				termsUrl: "https://acme.test/terms",
				privacyUrl: "https://acme.test/privacy",
			},
			header: { style: "floating" },
			navigation: {
				links: [
					{ label: "Pricing", url: "https://acme.test/pricing" },
					{ label: "Not https", url: "http://acme.test/x" },
					{ label: "", url: "https://acme.test/empty" },
					{ label: "Blog\u0000", url: "https://acme.test/blog" },
				],
				action: { label: "Get a demo", url: "https://acme.test/demo" },
			},
			features: {
				catalog: false,
				paths: true,
				selling: false,
				certificates: true,
				userConnector: true,
				dispatches: false,
			},
			signIn: { emailLink: false, singleSignOn: true, access: "signed_in" },
		});
		expect(settings).toEqual({
			template: "academy",
			language: "en",
			languages: ["en"],
			heading: "Learn Acme",
			text: "Line one\nLine two",
			iconUrl: "https://acme.test/icon.png",
			termsUrl: "https://acme.test/terms",
			privacyUrl: "https://acme.test/privacy",
			header: { style: "floating" },
			// Only links with words and an https address.
			navigation: {
				links: [
					{ label: "Pricing", url: "https://acme.test/pricing" },
					{ label: "Blog", url: "https://acme.test/blog" },
				],
				action: { label: "Get a demo", url: "https://acme.test/demo" },
			},
			features: {
				catalog: false,
				paths: true,
				selling: false,
				certificates: true,
				userConnector: true,
				dispatches: false,
				accessCodes: true,
			},
			signIn: { emailLink: false, singleSignOn: true, access: "signed_in" },
		});
	});

	it("drop what is not an https address or plain text, and keep Monopane's defaults", () => {
		const settings = templateSettings("academy", {
			look: { iconUrl: "javascript:alert(1)" },
			words: {
				heading: "  Hi\u0000 there  ",
				termsUrl: "http://acme.test/terms",
				privacyUrl: "https://user:pw@acme.test/privacy",
			},
			header: { style: "<script>" },
			features: { catalog: "yes" },
			signIn: { emailLink: false, singleSignOn: false, access: "everyone" },
		});
		expect(settings.iconUrl).toBeNull();
		expect(settings.header).toEqual({ style: "bar" });
		expect(settings.heading).toBe("Hi there");
		expect(settings.termsUrl).toBeNull();
		expect(settings.privacyUrl).toBeNull();
		expect(settings.features).toEqual({
			catalog: true,
			paths: true,
			selling: true,
			certificates: true,
			userConnector: false,
			dispatches: false,
			accessCodes: true,
		});
		// Someone must be able to sign in; an access it does not know is closed.
		expect(settings.signIn).toEqual({ emailLink: true, singleSignOn: false, access: "signed_in" });
	});

	it("are the academy's own file, as the starter ships it: everything on, the tagline as its text", () => {
		const file = JSON.parse(readFileSync(join(STARTER, "academy.json"), "utf8"));
		expect(fileSettings(file, "Courses for you")).toEqual(codeSettings("Courses for you"));
		expect(toBrand(brandOf(file))).toEqual(toBrand({}));
	});

	it("take a template's settings written into the file, as Monopane writes them on turning it into code", () => {
		const settings = fileSettings(
			{
				look: { color: "#2f4bdb", iconUrl: "https://acme.test/icon.png" },
				words: { name: "Acme Academy", heading: "Learn Acme", text: "", termsUrl: null },
				header: { style: "floating" },
				features: { paths: false, userConnector: false, dispatches: false },
				signIn: { emailLink: false, singleSignOn: false },
			},
			"Courses for you",
		);
		expect(settings).toEqual({
			template: null,
			language: "en",
			languages: ["en"],
			heading: "Learn Acme",
			// "": no text, not the tagline, as the template showed none.
			text: null,
			iconUrl: "https://acme.test/icon.png",
			termsUrl: null,
			privacyUrl: null,
			// The header the template wore, as Monopane writes it into the file (#640).
			header: { style: "floating" },
			navigation: { links: [], action: null },
			features: { ...ALL_ON, paths: false, userConnector: false, dispatches: false },
			signIn: { emailLink: true, singleSignOn: false, access: "open" },
		});
		// The same document read as a template's gives the same academy.
		expect({
			...templateSettings("academy", {
				look: { color: "#2f4bdb", iconUrl: "https://acme.test/icon.png" },
				words: { name: "Acme Academy", heading: "Learn Acme", text: "", termsUrl: null },
				header: { style: "floating" },
				features: { paths: false, userConnector: false, dispatches: false },
				signIn: { emailLink: false, singleSignOn: false },
			}),
			template: null,
		}).toEqual(settings);
	});

	it("read who may see the academy, a value it does not know as closed (#1025)", () => {
		const access = (value: unknown) =>
			templateSettings("academy", { signIn: { access: value } }).signIn.access;
		expect(access(undefined)).toBe("open");
		expect(access("signed_in")).toBe("signed_in");
		expect(access("invited")).toBe("invited");
		expect(access("members")).toBe("signed_in");
	});

	it("keep an academy closed when its settings cannot be read (#1025)", () => {
		const read = (access: string) =>
			templateSettings("academy", { signIn: { emailLink: true, access } });
		// Never read: closed.
		expect(accessOf(templateSettings("academy", null), null)).toBe("signed_in");
		expect(accessOf(read("open"), {})).toBe("open");
		expect(accessOf(templateSettings("academy", null), null)).toBe("open");
		expect(accessOf(read("signed_in"), {})).toBe("signed_in");
		expect(accessOf(templateSettings("academy", null), null)).toBe("signed_in");
	});

	it("are every default when Monopane could not be asked", () => {
		const settings = templateSettings("academy", null);
		expect(settings.heading).toBeNull();
		expect(settings.features.catalog).toBe(true);
		expect(settings.features.userConnector).toBe(false);
	});

	it("take the header's links and logo from the company's Sanity when Monopane answers them", () => {
		const raw = {
			look: { logoUrl: "https://acme.com/old.svg" },
			navigation: { links: [{ label: "Copied", url: "https://acme.com" }], action: null },
			navigationSource: {
				navigation: {
					links: [
						{ label: "Pricing", url: "https://acme.com/pricing" },
						{ label: "Bad", url: "http://acme.com" },
					],
					action: { label: "Get a demo", url: "https://acme.com/demo" },
				},
				logoUrl: "https://cdn.sanity.io/logo.svg",
			},
		};
		expect(templateSettings("academy", raw).navigation).toEqual({
			links: [{ label: "Pricing", url: "https://acme.com/pricing" }],
			action: { label: "Get a demo", url: "https://acme.com/demo" },
		});
		expect(brandOf(raw).logoUrl).toBe("https://cdn.sanity.io/logo.svg");
		const none = { ...raw, navigationSource: null };
		expect(templateSettings("academy", none).navigation.links[0]?.label).toBe("Copied");
		expect(brandOf(none).logoUrl).toBe("https://acme.com/old.svg");
	});

	it("hand the look and the name to the brand, which checks them again", () => {
		expect(
			toBrand(
				brandOf({
					look: { color: "#2F4BDB", font: "inter", radius: 1, tint: 9, logoUrl: "ftp://x" },
					words: { name: "Acme Academy" },
				}),
			),
		).toEqual({
			color: "#2f4bdb",
			darkColor: null,
			headerColor: null,
			colorScheme: null,
			font: "inter",
			radius: 1,
			tint: null,
			logoUrl: null,
			name: "Acme Academy",
		});
	});
});
