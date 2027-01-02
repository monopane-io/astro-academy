/**
 * "45 minutes", "3 hours", "2 days": about how long, in the page's language.
 * On its own, since the lab page's script uses it too: nothing else of the
 * site's words goes to the browser with it.
 */
export function timeText(seconds: number, lang: string): string {
	const minutes = Math.ceil(seconds / 60);
	const [value, unit] =
		seconds <= 60
			? [Math.max(0, Math.ceil(seconds)), "second"]
			: minutes < 180
				? [minutes, "minute"]
				: minutes < 48 * 60
					? [Math.ceil(minutes / 60), "hour"]
					: [Math.ceil(minutes / 1440), "day"];
	return new Intl.NumberFormat(lang, { style: "unit", unit, unitDisplay: "long" }).format(value);
}
