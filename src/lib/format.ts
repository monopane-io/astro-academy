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
 * Every other currency is counted in hundredths.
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
	"ugx",
	"vnd",
	"vuv",
	"xaf",
	"xof",
	"xpf",
]);

/** "$49.00", "€9.00", "¥500": an amount in a currency's smallest unit, as a price. */
export function formatPrice(amount: number, currency: string): string {
	const whole = WHOLE_UNIT_CURRENCIES.has(currency.toLowerCase());
	try {
		return new Intl.NumberFormat("en", {
			style: "currency",
			currency: currency.toUpperCase(),
			minimumFractionDigits: whole ? 0 : 2,
			maximumFractionDigits: whole ? 0 : 2,
		}).format(whole ? amount : amount / 100);
	} catch {
		// A currency code this runtime does not know: the number and the code.
		return `${whole ? amount : (amount / 100).toFixed(2)} ${currency.toUpperCase()}`;
	}
}
