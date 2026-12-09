/**
 * The words of the academy's user pages, in the visitor's language.
 *
 * Every fixed word a user page shows is a message in `src/messages/<tag>.ts`,
 * one file per language, found here by itself: `en.ts` is the reference,
 * and every other file `satisfies` its type (a unit test also fails on a key
 * missing or extra, or a placeholder that differs from English's). To add a
 * language, copy `en.ts` to `<tag>.ts` (a BCP 47 tag: `it`, `ja`, `ar`),
 * translate each message and list the tag in the settings' `languages`.
 *
 * A message is plain text, never markup: `{name}` is a value the page fills
 * (a number is written in the language's own way, so a value that is not a
 * quantity, a year or a code, is given as a string), and a message that
 * counts something has one text per plural form (`{ one, other }`, and
 * `zero`, `two`, `few` or `many` where a language has them), chosen by
 * `{count}`; one that names a place (1st, 2nd) has one per ordinal
 * form, chosen by `{place}`. A sentence with a link in it is one message
 * with a `{link}` the page fills (`around`). Dates, numbers, prices, lists
 * and language names come from `Intl` in the page's language
 * (`src/lib/format.ts`).
 *
 * Which language a page is in (`chooseLanguage`): the visitor's choice
 * (`?lang=fr`, kept in the `lang` cookie, `__Host-lang` over https), else
 * the best match of their browser's languages, else the academy's own;
 * only ever one the academy offers. The admin area is in English.
 */
import type { AstroCookies } from "astro";
import en from "../messages/en";

/** A message counting something: one text per plural form of the language. */
export type Plural = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;

/** A key of the messages: `en.ts` has every one. */
export type MessageKey = keyof typeof en;

/** What every language's file holds: each key of `en.ts`, counted where English's is. */
export type Messages = { [K in MessageKey]: (typeof en)[K] extends string ? string : Plural };

export type Values = Record<string, string | number>;

/** A message in the page's language, its `{placeholders}` filled from `values`. */
export type Translate = (key: MessageKey, values?: Values) => string;

/** The language a page is in, and its words. */
export interface PageLanguage {
	/** Its BCP 47 tag, as its file is named: `en`, `pt-BR`. */
	lang: string;
	dir: "ltr" | "rtl";
	t: Translate;
}

/** The page's language and its words, for code that writes both text and dates or prices: `Astro.locals` is one. */
export type Words = Pick<PageLanguage, "t" | "lang">;

/** The English every page falls back to. */
export const ENGLISH = "en";

/** Every language this academy has words for, by tag: each file in src/messages. */
export const LANGUAGES: Readonly<Record<string, Messages>> = Object.fromEntries(
	Object.entries(import.meta.glob<{ default: Messages }>("../messages/*.ts", { eager: true })).map(
		([path, file]) => [path.replace(/^.*\/|\.ts$/g, ""), file.default],
	),
);

/** The tags of LANGUAGES, English first. */
export const LANGUAGE_TAGS: readonly string[] = Object.keys(LANGUAGES).sort((a, b) =>
	a === ENGLISH ? -1 : b === ENGLISH ? 1 : a.localeCompare(b),
);

/** Base languages written right to left, where the runtime cannot say (`Intl.Locale`'s text info). */
const RIGHT_TO_LEFT = new Set([
	"ar",
	"arc",
	"ckb",
	"dv",
	"fa",
	"he",
	"ks",
	"ps",
	"sd",
	"syr",
	"ug",
	"ur",
	"yi",
]);

/** "rtl" for a language written right to left. */
export function textDirection(lang: string): "ltr" | "rtl" {
	try {
		const locale = new Intl.Locale(lang) as Intl.Locale & {
			getTextInfo?: () => { direction?: string };
			textInfo?: { direction?: string };
		};
		const direction = (locale.getTextInfo?.() ?? locale.textInfo)?.direction;
		if (direction === "rtl" || direction === "ltr") return direction;
		return RIGHT_TO_LEFT.has(locale.language) ? "rtl" : "ltr";
	} catch {
		return "ltr";
	}
}

/** `{name}` in `text`, each from `values` (a number in the language's own digits). */
function fill(text: string, values: Values, numbers: Intl.NumberFormat): string {
	return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
		const value = values[name];
		if (value === undefined) return whole;
		return typeof value === "number" ? numbers.format(value) : value;
	});
}

/** The words of a page in `lang` (a tag of LANGUAGES; English for any other). */
export function pageLanguage(lang: string): PageLanguage {
	const tag = Object.hasOwn(LANGUAGES, lang) ? lang : ENGLISH;
	const messages = LANGUAGES[tag] ?? (en as Messages);
	const plurals = new Intl.PluralRules(tag);
	const ordinals = new Intl.PluralRules(tag, { type: "ordinal" });
	const numbers = new Intl.NumberFormat(tag);
	const t: Translate = (key, values = {}) => {
		const message: string | Plural | undefined = messages[key] ?? (en as Messages)[key];
		// A key no file has (a status Monopane added since, say) shows nothing rather than failing the page.
		if (message === undefined) return "";
		if (typeof message === "string") return fill(message, values, numbers);
		const form =
			values.place !== undefined
				? ordinals.select(Number(values.place))
				: plurals.select(Number(values.count ?? 0));
		return fill(message[form] ?? message.other, values, numbers);
	};
	return { lang: tag, dir: textDirection(tag), t };
}

/**
 * A message with a link (or any markup) in it, as the text before and after
 * the placeholder `name`: `{before}<a>…</a>{after}`.
 */
export function around(
	t: Translate,
	key: MessageKey,
	name: string,
	values: Values = {},
): [string, string] {
	const mark = "\u0000";
	const [before = "", after = ""] = t(key, { ...values, [name]: mark }).split(mark);
	return [before, after];
}

/** The browser's languages from `Accept-Language`, most wanted first; none it refuses (q=0). */
function wanted(acceptLanguage: string | null | undefined): string[] {
	return (acceptLanguage ?? "")
		.split(",")
		.map((part, index) => {
			const [tag = "", ...params] = part.trim().split(";");
			const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
			const weight = q ? Number(q.slice(2)) : 1;
			return { tag: tag.trim(), weight: Number.isFinite(weight) ? weight : 0, index };
		})
		.filter((entry) => entry.tag && entry.tag !== "*" && entry.weight > 0)
		.sort((a, b) => b.weight - a.weight || a.index - b.index)
		.map((entry) => entry.tag);
}

const base = (tag: string) => tag.split("-")[0]?.toLowerCase() ?? "";

/**
 * The language of a page, among those the academy `offers`: the visitor's
 * own `choice` (the language cookie); else, for each language the browser
 * asks for in order, the same tag, then one of the same base language
 * (`fr-CA` gets `fr`, `pt` gets `pt-BR`); else the academy's `own`.
 */
export function chooseLanguage(
	offers: readonly string[],
	own: string,
	choice: string | null | undefined,
	acceptLanguage: string | null | undefined,
): string {
	const find = (tag: string) => offers.find((offer) => offer.toLowerCase() === tag.toLowerCase());
	const chosen = choice ? find(choice) : undefined;
	if (chosen) return chosen;
	for (const tag of wanted(acceptLanguage)) {
		const match = find(tag) ?? offers.find((offer) => base(offer) === base(tag));
		if (match) return match;
	}
	return own;
}

/**
 * The cookie that keeps a visitor's choice of language: a tag, nothing else.
 * Over https it has the `__Host-` prefix, as the site's other cookies, so no
 * other site on a shared domain can set it.
 */
export const languageCookieName = (url: URL) =>
	url.protocol === "https:" ? "__Host-lang" : "lang";

/** How long the choice is kept: a year, in seconds. */
export const LANGUAGE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** Keeps a visitor's choice of language for a year: host-only, HttpOnly, Lax, Secure over https. */
export function keepLanguage(cookies: Pick<AstroCookies, "set">, url: URL, tag: string): void {
	cookies.set(languageCookieName(url), tag, {
		path: "/",
		maxAge: LANGUAGE_COOKIE_MAX_AGE,
		sameSite: "lax",
		secure: url.protocol === "https:",
		httpOnly: true,
	});
}

/**
 * A visitor choosing a language (`?lang=fr`, the links of the footer's
 * list): the same address without it to send them to, and the language to
 * keep in the cookie, null when the academy does not offer it. Null when
 * the address chooses none.
 */
export function languageChoice(
	url: URL,
	offers: readonly string[],
): { to: string; keep: string | null } | null {
	const asked = url.searchParams.get("lang");
	if (asked === null) return null;
	const rest = new URL(url);
	rest.searchParams.delete("lang");
	const keep = offers.find((offer) => offer.toLowerCase() === asked.toLowerCase()) ?? null;
	return { to: `${rest.pathname}${rest.search}`, keep };
}

/**
 * The languages an academy offers and its own, from its settings, kept to
 * those it has words for: its own is offered, and English stands in for an
 * own language it has no file for.
 */
export function offeredLanguages(settings: { language: string; languages: string[] }): {
	own: string;
	offers: string[];
} {
	const known = (tag: string) =>
		LANGUAGE_TAGS.find((have) => have.toLowerCase() === tag.toLowerCase());
	const own = known(settings.language) ?? ENGLISH;
	const offers = [own, ...settings.languages.flatMap((tag) => known(tag) ?? [])];
	return { own, offers: [...new Set(offers)] };
}

/** A language's name in itself ("Français"), for the list of languages. */
export function nativeName(tag: string): string {
	try {
		const name = new Intl.DisplayNames([tag], { type: "language" }).of(tag) ?? tag;
		return name.charAt(0).toLocaleUpperCase(tag) + name.slice(1);
	} catch {
		return tag;
	}
}
