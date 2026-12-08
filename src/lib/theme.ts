/**
 * Light, dark or the system's: the reader's own choice, made with
 * ThemeSwitch. It is kept in this browser's localStorage, never in a cookie
 * (a cookie would keep every page out of the page cache) and never sent
 * anywhere. Offered only when the brand leaves the scheme to the reader.
 *
 * `storedScheme` and `applyScheme` also run as they are, written into the
 * page's <head> (Document.astro), so the page is drawn in the chosen scheme
 * from its first paint: they use nothing from outside themselves.
 */
export type Scheme = "light" | "dark";
export type SchemeChoice = Scheme | "system";

/** The reader's choice, or null for the system's (nothing kept, or no storage at all). */
export function storedScheme(storage: () => Pick<Storage, "getItem">): Scheme | null {
	try {
		const value = storage().getItem("scheme");
		return value === "light" || value === "dark" ? value : null;
	} catch {
		return null;
	}
}

/** Keeps the reader's choice; System forgets it. Without storage it lasts for this page. */
export function saveScheme(
	storage: () => Pick<Storage, "setItem" | "removeItem">,
	choice: SchemeChoice,
): void {
	try {
		if (choice === "system") storage().removeItem("scheme");
		else storage().setItem("scheme", choice);
	} catch {}
}

/**
 * Draws the page in `scheme` (null: the reader's system setting), the
 * browser's bar included: each `theme-color` tag carries its own scheme's
 * colour, or the chosen one's.
 */
export function applyScheme(doc: Document, scheme: Scheme | null): void {
	if (scheme) doc.documentElement.setAttribute("data-scheme", scheme);
	else doc.documentElement.removeAttribute("data-scheme");
	for (const meta of doc.querySelectorAll<HTMLMetaElement>(
		'meta[name="theme-color"][data-light]',
	)) {
		const own = meta.media.includes("dark") ? "dark" : "light";
		meta.content = meta.getAttribute(`data-${scheme ?? own}`) ?? meta.content;
	}
}
