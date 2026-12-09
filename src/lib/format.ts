import { ENGLISH, type Translate } from "./i18n";

/** "45 min", "1 h", "1 h 30 min", in the page's language. */
export function formatMinutes(minutes: number, t: Translate): string {
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (hours === 0) return t("length.minutes", { minutes: rest });
	return rest === 0
		? t("length.hours", { hours })
		: t("length.hoursMinutes", { hours, minutes: rest });
}

/** "6 min", "1 h 2 min": a video's length, rounded up to whole minutes. */
export function formatSeconds(seconds: number, t: Translate): string {
	return formatMinutes(Math.max(1, Math.ceil(seconds / 60)), t);
}

/** The locale dates are written in: English's day first ("1 December 2026"), as the academy always has. */
export function dateLocale(lang: string): string {
	return lang === ENGLISH ? "en-GB" : lang;
}

/** "1 December 2026", "1 décembre 2026": a day, in UTC. */
export function longDate(iso: string, lang: string): string {
	return new Date(iso).toLocaleDateString(dateLocale(lang), { dateStyle: "long", timeZone: "UTC" });
}

/** "Ann, Bo and Cy", "Ann, Bo et Cy". */
export function andList(items: string[], lang: string): string {
	return new Intl.ListFormat(lang, { type: "conjunction" }).format(items);
}

/**
 * Currencies with no smaller unit: an amount of 500 is ¥500, not ¥5.00.
 * Others are counted in hundredths, or thousandths (below).
 */
const WHOLE_UNIT_CURRENCIES = new Set([
	"bif",
	"clp",
	"djf",
	"gnf",
	"jpy",
	"kmf",
	"krw",
	"mga",
	"pyg",
	"rwf",
	"vnd",
	"vuv",
	"xaf",
	"xof",
	"xpf",
]);

/** Counted in thousandths: 10000 is KWD 10.000. */
const THREE_DECIMAL = new Set(["bhd", "jod", "kwd", "omr", "tnd"]);

/** "$49.00", "49,00 €", "¥500": an amount in a currency's smallest unit, as a price in the page's language. */
export function formatPrice(amount: number, currency: string, lang: string): string {
	const code = currency.toLowerCase();
	const digits = WHOLE_UNIT_CURRENCIES.has(code) ? 0 : THREE_DECIMAL.has(code) ? 3 : 2;
	const value = amount / 10 ** digits;
	try {
		return new Intl.NumberFormat(lang, {
			style: "currency",
			currency: currency.toUpperCase(),
			minimumFractionDigits: digits,
			maximumFractionDigits: digits,
		}).format(value);
	} catch {
		// A currency code this runtime does not know: the number and the code.
		return `${value.toFixed(digits)} ${currency.toUpperCase()}`;
	}
}
