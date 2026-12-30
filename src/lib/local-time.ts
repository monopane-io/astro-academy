/** A moment in the reader's own time zone. `timeZone` is for tests. */
export const localTime = (iso: string, timeZone?: string) =>
	new Date(iso).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone });
