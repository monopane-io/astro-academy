/** "45 min", "1 h", "1 h 30 min". */
export function formatMinutes(minutes: number): string {
	const hours = Math.floor(minutes / 60);
	const rest = minutes % 60;
	if (hours === 0) return `${rest} min`;
	return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/** "6 min", "1 h 2 min": a video's length, rounded up to whole minutes. */
export function formatSeconds(seconds: number): string {
	return formatMinutes(Math.max(1, Math.ceil(seconds / 60)));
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

/** "$49.00", "€9.00", "¥500": an amount in a currency's smallest unit, as a price. */
export function formatPrice(amount: number, currency: string): string {
	const code = currency.toLowerCase();
	const digits = WHOLE_UNIT_CURRENCIES.has(code) ? 0 : THREE_DECIMAL.has(code) ? 3 : 2;
	const value = amount / 10 ** digits;
	try {
		return new Intl.NumberFormat("en", {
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
