import { describe, expect, it } from "vitest";
import { toBrand } from "../../src/lib/brand";
import { ALL_ON, brandOf, codeSettings, templateSettings } from "../../src/lib/settings";

/**
 * The academy's settings (src/lib/settings.ts): as code of its own,
 * everything is on; run by Monopane from a template, what Monopane answers,
 * checked value by value before any page shows it.
 */
describe("the academy's settings", () => {
	it("are everything on when the academy runs as code of its own", () => {
		expect(codeSettings("Courses for you")).toEqual({
			template: null,
			heading: null,
			text: "Courses for you",
			iconUrl: null,
			termsUrl: null,
			privacyUrl: null,
			features: ALL_ON,
			signIn: { emailLink: true, singleSignOn: true },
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
			features: {
				catalog: false,
				paths: true,
				selling: false,
				certificates: true,
				userConnector: true,
				dispatches: false,
			},
			signIn: { emailLink: false, singleSignOn: true },
		});
		expect(settings).toEqual({
			template: "academy",
			heading: "Learn Acme",
			text: "Line one\nLine two",
			iconUrl: "https://acme.test/icon.png",
			termsUrl: "https://acme.test/terms",
			privacyUrl: "https://acme.test/privacy",
			features: {
				catalog: false,
				paths: true,
				selling: false,
				certificates: true,
				userConnector: true,
				dispatches: false,
			},
			signIn: { emailLink: false, singleSignOn: true },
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
			features: { catalog: "yes" },
			signIn: { emailLink: false, singleSignOn: false },
		});
		expect(settings.iconUrl).toBeNull();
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
		});
		// Someone must be able to sign in.
		expect(settings.signIn).toEqual({ emailLink: true, singleSignOn: false });
	});

	it("are every default when Monopane could not be asked", () => {
		const settings = templateSettings("academy", null);
		expect(settings.heading).toBeNull();
		expect(settings.features.catalog).toBe(true);
		expect(settings.features.userConnector).toBe(false);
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
			font: "inter",
			radius: 1,
			tint: null,
			logoUrl: null,
			name: "Acme Academy",
		});
	});
});
