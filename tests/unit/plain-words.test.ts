import { describe, expect, it } from "vitest";
import { plainReference, plainRefusal, unplainWords } from "../../src/lib/admin/plain-words";

describe("unplainWords (the admin area's plain words, #467)", () => {
	it("finds an ID in a page's text", () => {
		for (const id of [
			"crs_k3xq9v2m8p1z",
			"usr_a1b2c3d4e5f6g7h8",
			"lsn_le1rcn2ou1rrckm8nbuk9jcu",
			"acc_x9y8z7w6v5",
		]) {
			expect(unplainWords(`Course\nOpened by ${id} yesterday`)).toEqual([
				{ kind: "an ID", line: `Opened by ${id} yesterday` },
			]);
		}
	});

	it("finds a word of the API or of code", () => {
		for (const text of [
			"Give the API key",
			"This needs the users:write scope",
			"Your token has run out",
			"Send it to this endpoint",
			"The answer was not JSON",
			"Written in Markdown",
			'Change the activity "A": config',
			"Last seen: null",
			"[object Object]",
			"Course ID",
			"Scope: everyone",
			"Completion rate: NaN%",
			"Request validation failed",
			"expiresAt must be a date",
			"Needs project.domains.manage",
		]) {
			expect(unplainWords(text).length, text).toBeGreaterThan(0);
		}
	});

	it("lets plain words, names and addresses through", () => {
		expect(
			unplainWords(
				[
					"People",
					"Add a person, or upload a list of them.",
					"Fire safety 2026",
					"Ada Lovelace (ada@company.example)",
					"Give their LMS this address: https://academy.example.com/lti/platforms/ltp_t0msukokegqm8bkgaq0vucru/login",
					"Client ID",
					"Deployment IDs",
					"Access token URL",
					// What a company's identity provider and directory ask for (single sign-on).
					"Entity ID",
					"ACS URL",
					"Redirect URI",
					"SCIM base URL",
					"Secret Token",
					// What Sanity calls the values its header links are read with.
					"Project ID",
					"API version",
					"Sanity refused the read token: it must be able to read the dataset.",
					"Tokyo office, Scoped training, Identify the risks, Nancy's team",
					"Due 12 March at 10:30",
					"Reference: demo:ada-1796484085541@example.com",
					"Note: bring a laptop",
				].join("\n"),
			),
		).toEqual([]);
	});
});

describe("plainRefusal", () => {
	it("keeps Monopane's message when it is in plain words", () => {
		expect(plainRefusal(400, "An SVG cannot be uploaded: save it as a PNG.")).toBe(
			"An SVG cannot be uploaded: save it as a PNG.",
		);
	});

	it("says what a refusal means when Monopane's message is for code", () => {
		expect(plainRefusal(422, "Request validation failed")).toBe(
			"That was not saved: something in it is not accepted. Check what you typed and try again.",
		);
		expect(plainRefusal(403, "Missing permission courses:write for this API key")).toBe(
			"Your role in this project does not let you do that.",
		);
		expect(plainRefusal(404, "Course crs_k3xq9v2m8p1z not found")).toBe(
			"That is not there any more. Someone may have deleted it.",
		);
		expect(plainRefusal(500, null)).toBe("Monopane could not do that just now. Try again.");
		for (const status of [400, 403, 404, 409, 413, 422, 429, 500, 503]) {
			expect(unplainWords(plainRefusal(status, "token"))).toEqual([]);
		}
	});
});

describe("plainReference", () => {
	it("shows someone from another LMS by their ID there, without Monopane's", () => {
		const shown = plainReference("dispatch:dsp_vidc9b4mfwa8kvvnwd1mucsm:lti:4521");
		expect(shown).toBe("lti:4521 in another LMS");
		expect(unplainWords(shown)).toEqual([]);
	});

	it("shows someone a client company's sign-in made by their ID at their company", () => {
		const shown = plainReference("sso:ssc_htwur1ww8rxmx9mn56sdrjga:local-viewer-mxc7i0xn");
		expect(shown).toBe("local-viewer-mxc7i0xn at their company's sign-in");
		expect(unplainWords(shown)).toEqual([]);
		expect(plainReference("sso:ssc_htwur1ww8rxmx9mn56sdrjga:#0a1b2c")).toBe(
			"Their company's sign-in",
		);
		// The organization's own company sign-in, the same way.
		expect(plainReference("sso:osc_htwur1ww8rxmx9mn56sdrjga:00u-ada")).toBe(
			"00u-ada at their company's sign-in",
		);
	});

	it("leaves the reference this site's sign-in gives as it is", () => {
		expect(plainReference("email:ada@company.example")).toBe("email:ada@company.example");
		expect(plainReference("sso:acme:4521")).toBe("sso:acme:4521");
	});
});
