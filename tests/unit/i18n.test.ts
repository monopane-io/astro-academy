import { describe, expect, it } from "vitest";
import { formatMinutes, formatPrice, longDate } from "../../src/lib/format";
import {
	around,
	chooseLanguage,
	languageChoice,
	nativeName,
	offeredLanguages,
	pageLanguage,
	textDirection,
} from "../../src/lib/i18n";
import { languageName } from "../../src/lib/metadata";
import { codeSettings, fileSettings, templateSettings } from "../../src/lib/settings";

/**
 * The language of a page (src/lib/i18n.ts): the visitor's choice, else
 * their browser's, else the academy's own, and only ever one it offers.
 */

const OFFERS = ["en", "fr", "de"];

describe("choosing a page's language", () => {
	it("takes the visitor's choice, kept in the cookie, before their browser's", () => {
		expect(chooseLanguage(OFFERS, "en", "de", "fr-CA,fr;q=0.9")).toBe("de");
		expect(chooseLanguage(OFFERS, "en", "DE", null)).toBe("de");
	});

	it("never shows a language the academy does not offer, whatever the cookie says", () => {
		expect(chooseLanguage(OFFERS, "en", "es", null)).toBe("en");
		expect(chooseLanguage(["en"], "en", "fr", "fr")).toBe("en");
		expect(chooseLanguage(OFFERS, "en", "<script>", "es-ES,es;q=0.9")).toBe("en");
	});

	it("matches the browser's languages in order: the same tag, then its base language", () => {
		expect(chooseLanguage(OFFERS, "en", null, "fr-CA,fr;q=0.9")).toBe("fr");
		expect(chooseLanguage(["en", "pt-BR"], "en", null, "pt")).toBe("pt-BR");
		expect(chooseLanguage(["en", "pt-BR"], "en", null, "pt-PT,pt;q=0.8")).toBe("pt-BR");
		expect(chooseLanguage(OFFERS, "en", null, "es,de;q=0.5,fr;q=0.7")).toBe("fr");
		// Refused (q=0) and anything at all (*) choose nothing.
		expect(chooseLanguage(OFFERS, "en", null, "fr;q=0,*;q=0.5")).toBe("en");
	});

	it("falls back to the academy's language when the browser asks for none it offers", () => {
		expect(chooseLanguage(["en", "fr"], "fr", null, "ja,zh;q=0.8")).toBe("fr");
		expect(chooseLanguage(["en"], "en", null, "fr-CA,fr;q=0.9")).toBe("en");
		expect(chooseLanguage(OFFERS, "de", null, null)).toBe("de");
	});

	it("keeps a choice made in the address and goes back to the address without it", () => {
		expect(languageChoice(new URL("https://a.test/courses/sql?lang=de&tab=1"), OFFERS)).toEqual({
			to: "/courses/sql?tab=1",
			keep: "de",
		});
		// A language not offered is not kept; the address still loses it.
		expect(languageChoice(new URL("https://a.test/?lang=es"), OFFERS)).toEqual({
			to: "/",
			keep: null,
		});
		expect(languageChoice(new URL("https://a.test/?q=sql"), OFFERS)).toBeNull();
	});

	it("offers the academy's own language and those it has words for", () => {
		expect(offeredLanguages({ language: "fr", languages: ["en", "fr", "ja"] })).toEqual({
			own: "fr",
			offers: ["fr", "en"],
		});
		// An own language with no words stands in English.
		expect(offeredLanguages({ language: "ja", languages: ["ja"] })).toEqual({
			own: "en",
			offers: ["en"],
		});
	});
});

describe("a page's words", () => {
	it("fill placeholders and count in the page's language", () => {
		const { t } = pageLanguage("fr");
		expect(t("home.courses", { count: 1 })).toBe("1 cours");
		expect(t("teamPage.reminded", { count: 0 })).toBe("Rappel envoyé à 0 personne.");
		expect(pageLanguage("en").t("teamPage.reminded", { count: 0 })).toBe(
			"Reminder sent to 0 people.",
		);
		expect(pageLanguage("de").t("points.points", { count: 1240 })).toBe("1.240 Punkte");
	});

	it("are nothing for a key no file has, rather than a failed page", () => {
		expect(pageLanguage("fr").t("labs.unknownStatus" as never)).toBe("");
	});

	it("are English for a language the academy has no words for", () => {
		expect(pageLanguage("ja")).toMatchObject({ lang: "en", dir: "ltr" });
		expect(pageLanguage("ja").t("nav.courses")).toBe("Courses");
	});

	it("split a sentence around the link it holds", () => {
		const { t } = pageLanguage("en");
		expect(around(t, "outline.opensAfter", "lesson")).toEqual(["Opens when you finish ", ""]);
	});

	it("know which way a language is written", () => {
		expect(textDirection("ar")).toBe("rtl");
		expect(textDirection("he-IL")).toBe("rtl");
		expect(textDirection("ar-XB")).toBe("rtl");
		expect(textDirection("fr")).toBe("ltr");
		expect(textDirection("not a tag")).toBe("ltr");
	});

	it("name each language in itself", () => {
		expect(nativeName("fr")).toBe("Français");
		expect(nativeName("de")).toBe("Deutsch");
		expect(nativeName("pt-BR")).toBe("Português (Brasil)");
	});
});

describe("dates, prices, lengths and language names", () => {
	it("follow the page's language", () => {
		expect(longDate("2026-12-01T10:00:00Z", "en")).toBe("1 December 2026");
		expect(longDate("2026-12-01T10:00:00Z", "fr")).toBe("1 décembre 2026");
		expect(formatPrice(4900, "eur", "fr")).toBe("49,00 €");
		expect(formatPrice(4900, "usd", "en")).toBe("$49.00");
		expect(formatMinutes(90, pageLanguage("en").t)).toBe("1 h 30 min");
		expect(formatMinutes(45, pageLanguage("de").t)).toBe("45 Min.");
		expect(languageName("es", "en")).toBe("Spanish");
		expect(languageName("es", "fr")).toBe("espagnol");
	});
});

describe("the academy's language settings", () => {
	it("are English, and English only, when nothing sets them", () => {
		expect(codeSettings("")).toMatchObject({ language: "en", languages: ["en"] });
		expect(templateSettings("academy", {})).toMatchObject({ language: "en", languages: ["en"] });
	});

	it("always offer the academy's own language, and drop what is not a language tag", () => {
		expect(
			fileSettings({ words: { language: "fr", languages: ["de", "<b>", 3, "fr", "de"] } }, ""),
		).toMatchObject({ language: "fr", languages: ["fr", "de"] });
		expect(templateSettings("academy", { words: { language: "fr" } })).toMatchObject({
			language: "fr",
			languages: ["fr"],
		});
		expect(templateSettings("academy", { words: { language: "javascript:x" } })).toMatchObject({
			language: "en",
		});
	});
});
