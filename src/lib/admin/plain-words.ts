/**
 * The admin area is for people who run an academy and do not write code: no
 * page shows them an ID or a word of the API or of code. Two places hold it
 * to that. When Monopane refuses something, `plainRefusal` says why in plain
 * words if Monopane's own message would not (api.ts); and the browser test
 * (tests/e2e/wcag.spec.ts) reads every admin page's visible text through
 * `unplainWords`. tests/unit/plain-words.test.ts holds what they catch and
 * what they let through.
 */

/** An ID: a short lowercase prefix and a long run of letters and digits (`crs_k3x...`, `usr_...`). */
export const ID_LIKE = /\b[a-z]{2,5}_[a-z0-9]{8,}\b/;

/** Words of the API and of code that a person running an academy should not have to read, in any case. */
export const API_WORDS =
	/\b(?:APIs?|endpoints?|scopes?|tokens?|JSON|payloads?|webhooks?|HTTP|null|undefined|slug|configs?|UUID|IDs?|enum|boolean|Markdown|stack trace|validation)\b|\[object Object\]/i;

/**
 * Names as code writes them: a field (`expiresAt`) or a permission
 * (`users:write`). A person's sign-in reference (`sso:acme:4521`) is not
 * one: it is their ID in the customer's own systems, shown to match them up.
 */
export const CODE_NAMES = /\b[a-z]{2,}[A-Z][A-Za-z]*\b|\b[a-z]+[:.](?:read|write|manage|admin)\b/;

/** A number that is not one: a value shown before it was worked out. */
export const NOT_A_NUMBER = /\bNaN\b/;

/**
 * What may show all the same: an address (a value to copy, which may hold
 * an ID), the file a starter's own code keeps its settings in (said only
 * where the academy runs as its own code, to the people who keep it), and
 * the names LTI 1.3 gives the values another LMS asks for, which the person
 * copying them reads in that LMS under the same name, and the names SAML,
 * OpenID Connect and SCIM give the values a company's identity provider and
 * directory ask for (single sign-on), read there the same way, and the names
 * Sanity gives the values its header links are read with (Settings, Sanity).
 */
export const ALLOWED = [
	/\b(?:https?|mailto):\S+/g,
	/\bacademy\.json\b/g,
	/\b(?:Access token URL|Client ID|Deployment IDs?|Platform ID|Issuer|Public keyset URL)\b/g,
	/\b(?:Entity ID|ACS URL|Metadata URL|Redirect URI|SCIM base URL|Secret Token)\b/g,
	/\b(?:Project ID|API version|[Rr]ead token)\b/g,
];

/** Each line of a page's text that shows an ID or a word of the API, and which. */
export function unplainWords(text: string): { kind: string; line: string }[] {
	let rest = text;
	for (const allowed of ALLOWED) rest = rest.replace(allowed, " ");
	const found: { kind: string; line: string }[] = [];
	for (const [kind, pattern] of [
		["an ID", ID_LIKE],
		["a word of the API or of code", API_WORDS],
		["a word of the API or of code", CODE_NAMES],
		["a word of the API or of code", NOT_A_NUMBER],
	] as const) {
		for (const line of rest.split("\n")) {
			if (pattern.test(line)) found.push({ kind, line: line.trim() });
		}
	}
	return found;
}

/**
 * Why Monopane refused, to show an admin: its own message when that is in
 * plain words ("An SVG cannot be uploaded"), otherwise what the refusal
 * means for them, by its status.
 */
export function plainRefusal(status: number, message: string | null | undefined): string {
	if (message && unplainWords(message).length === 0) return message;
	if (status === 403) return "Your role in this project does not let you do that.";
	if (status === 404) return "That is not there any more. Someone may have deleted it.";
	if (status === 409) return "That clashes with something already there. Change it and try again.";
	if (status === 413) return "That is too large.";
	if (status === 429) return "Too many changes at once. Wait a minute and try again.";
	if (status === 400 || status === 422) {
		return "That was not saved: something in it is not accepted. Check what you typed and try again.";
	}
	return "Monopane could not do that just now. Try again.";
}

/**
 * A person's sign-in reference as an admin reads it. Someone who came in
 * from a course sent to another LMS has one Monopane made
 * (`dispatch:<the dispatch>:<their ID in that LMS>`): it is shown as their
 * ID in that LMS, without Monopane's. Someone a client company's sign-in
 * made (`sso:<the connection>:<their ID there>`) is shown by their ID at
 * their company.
 */
export function plainReference(reference: string): string {
	const fromLms = /^dispatch:[^:]+:(.+)$/.exec(reference);
	if (fromLms) return `${fromLms[1]} in another LMS`;
	// Someone a client company's sign-in made (`sso:<the connection>:<their ID there>`).
	const fromCompany = /^sso:(?:ssc|osc)_[a-z0-9]+:(.+)$/.exec(reference);
	if (fromCompany) {
		const theirs = fromCompany[1] as string;
		return theirs.startsWith("#")
			? "Their company's sign-in"
			: `${theirs} at their company's sign-in`;
	}
	return reference;
}
