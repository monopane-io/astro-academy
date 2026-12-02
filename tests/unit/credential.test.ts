import { describe, expect, it } from "vitest";
import { badgeFileName, badgeSummary, linkedInUrl } from "../../src/lib/credential";

const jws = (payload: unknown) =>
	`eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.c2ln`;

describe("the Add to LinkedIn link", () => {
	it("names the certification, who issued it, when, its page and its code", () => {
		const url = new URL(
			linkedInUrl({
				name: "Fire Safety & First Aid",
				organization: "Acme Academy",
				issuedAt: "2026-12-01T10:00:00.000Z",
				url: "https://learn.example.com/credentials/ABCD-EFGH-JKLM-NPQR",
				code: "ABCD-EFGH-JKLM-NPQR",
			}),
		);
		expect(url.origin + url.pathname).toBe("https://www.linkedin.com/profile/add");
		expect(Object.fromEntries(url.searchParams)).toEqual({
			startTask: "CERTIFICATION_NAME",
			name: "Fire Safety & First Aid",
			organizationName: "Acme Academy",
			issueYear: "2026",
			issueMonth: "12",
			certUrl: "https://learn.example.com/credentials/ABCD-EFGH-JKLM-NPQR",
			certId: "ABCD-EFGH-JKLM-NPQR",
		});
	});

	it("counts months from 1, in UTC, and gives the expiry when there is one", () => {
		const url = new URL(
			linkedInUrl({
				name: "A",
				organization: "B",
				// Still January in UTC, whatever the clock of the machine says.
				issuedAt: "2027-01-31T23:59:59.000Z",
				expiresAt: "2029-02-01T00:00:00.000Z",
				url: "https://learn.example.com/credentials/X",
				code: "X",
			}),
		);
		expect(url.searchParams.get("issueYear")).toBe("2027");
		expect(url.searchParams.get("issueMonth")).toBe("1");
		expect(url.searchParams.get("expirationYear")).toBe("2029");
		expect(url.searchParams.get("expirationMonth")).toBe("2");
	});
});

describe("what a signed badge says", () => {
	it("is read from the middle part of the file", () => {
		const badge = jws({
			credentialSubject: {
				achievement: {
					description: "Can keep a workplace safe from fire. Naïve? No.",
					image: { id: "https://images.example.com/badge.png", type: "Image" },
				},
			},
		});
		expect(badgeSummary(badge)).toEqual({
			description: "Can keep a workplace safe from fire. Naïve? No.",
			image: "https://images.example.com/badge.png",
		});
	});

	it("is nothing when the file says nothing, or is not a badge", () => {
		const empty = { description: null, image: null };
		expect(badgeSummary(jws({ credentialSubject: { achievement: {} } }))).toEqual(empty);
		expect(badgeSummary(jws({}))).toEqual(empty);
		expect(badgeSummary("not a badge")).toEqual(empty);
		expect(badgeSummary("a.%%%.c")).toEqual(empty);
		// A picture that is not https is not put on a page.
		const badge = jws({
			credentialSubject: { achievement: { image: { id: "http://images.example.com/a.png" } } },
		});
		expect(badgeSummary(badge).image).toBeNull();
	});
});

describe("the downloaded file's name", () => {
	it("is the title in plain letters, then the code", () => {
		expect(badgeFileName("Fire Safety & First Aid!", "ABCD-EFGH-JKLM-NPQR")).toBe(
			"fire-safety-first-aid-ABCD-EFGH-JKLM-NPQR.jwt",
		);
		expect(badgeFileName("", "ABCD-EFGH-JKLM-NPQR")).toBe("credential-ABCD-EFGH-JKLM-NPQR.jwt");
		expect(badgeFileName('"; rm', "X")).toBe("rm-X.jwt");
	});
});
