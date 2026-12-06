import { describe, expect, it } from "vitest";
import {
	directoryRefusal,
	domainsFrom,
	mappingsFrom,
	peopleTabs,
	providerChange,
} from "../../src/lib/admin/sso";

/** What the Single sign-on pages read from their forms, and say. */

const form = (values: [string, string][]) => {
	const data = new FormData();
	for (const [name, value] of values) data.append(name, value);
	return data;
};

const saml = {
	kind: "saml" as const,
	saml: {
		metadataUrl: "https://idp.acme.com/metadata",
		entityId: "https://idp.acme.com",
		certificates: 1,
		subjectAttribute: null,
	},
	oidc: null,
};
const oidc = {
	kind: "oidc" as const,
	saml: null,
	oidc: {
		issuer: "https://login.acme.com",
		clientId: "abc",
		clientSecretSet: true,
		subjectClaim: "sub",
	},
};

describe("domainsFrom", () => {
	it("takes commas, spaces and new lines, in lower case", () => {
		expect(domainsFrom(" Acme.com, acme.co.uk\nEU.acme.com  ")).toEqual([
			"acme.com",
			"acme.co.uk",
			"eu.acme.com",
		]);
		expect(domainsFrom("")).toEqual([]);
	});
});

describe("providerChange", () => {
	it("keeps a SAML provider's form as it was: nothing sent", () => {
		expect(providerChange(form([["metadataUrl", "https://idp.acme.com/metadata"]]), saml)).toEqual(
			{},
		);
	});

	it("sends pasted metadata before an address, and a changed attribute", () => {
		expect(
			providerChange(
				form([
					["metadataUrl", "https://idp.acme.com/metadata"],
					["metadataXml", "<md:EntityDescriptor/>"],
				]),
				saml,
			),
		).toEqual({ saml: { metadataXml: "<md:EntityDescriptor/>", subjectAttribute: null } });
		expect(
			providerChange(
				form([
					["metadataUrl", "https://idp.acme.com/metadata"],
					["subjectAttribute", "employeeId"],
				]),
				saml,
			),
		).toEqual({ saml: { subjectAttribute: "employeeId" } });
		expect(providerChange(form([["metadataUrl", "https://new.acme.com/md"]]), saml)).toEqual({
			saml: { metadataUrl: "https://new.acme.com/md", subjectAttribute: null },
		});
	});

	it("keeps an OpenID Connect client secret left empty, and sends the claim or the default", () => {
		expect(
			providerChange(
				form([
					["issuer", "https://login.acme.com"],
					["clientId", "abc"],
					["clientSecret", ""],
					["subjectClaim", ""],
				]),
				oidc,
			),
		).toEqual({ oidc: { issuer: "https://login.acme.com", clientId: "abc", subjectClaim: null } });
		expect(
			providerChange(
				form([
					["issuer", "https://login.acme.com"],
					["clientId", "abc"],
					["clientSecret", " s3cret "],
					["subjectClaim", "oid"],
				]),
				oidc,
			),
		).toEqual({
			oidc: {
				issuer: "https://login.acme.com",
				clientId: "abc",
				clientSecret: " s3cret ",
				subjectClaim: "oid",
			},
		});
		expect(providerChange(form([["issuer", "https://login.acme.com"]]), oidc)).toEqual({});
	});
});

describe("mappingsFrom", () => {
	it("gives each group what is ticked, and leaves out a group given nothing", () => {
		expect(
			mappingsFrom(
				form([
					["group", "scg_a"],
					["group", "scg_b"],
					["give:scg_a", "course:crs_1"],
					["give:scg_a", "path:pth_1"],
				]),
				["scg_a", "scg_b"],
			),
		).toEqual([{ groupId: "scg_a", courseIds: ["crs_1"], pathIds: ["pth_1"] }]);
	});
});

describe("directoryRefusal", () => {
	it("keeps a plain reason, and says where to look otherwise", () => {
		expect(directoryRefusal("That person is already in this directory")).toBe(
			"That person is already in this directory",
		);
		expect(directoryRefusal("POST /Users 409: userName taken")).toBe(
			"Their IT administrator can see why in their directory's log.",
		);
		expect(directoryRefusal(null)).toMatch(/directory's log/);
	});
});

describe("peopleTabs", () => {
	it("marks the tab of the page", () => {
		expect(peopleTabs("/admin/users").map((tab) => tab.current)).toEqual([true, false, false]);
		expect(peopleTabs("/admin/users/admins").map((tab) => tab.current)).toEqual([
			false,
			true,
			false,
		]);
		expect(peopleTabs("/admin/users/single-sign-on/ssc_1").map((tab) => tab.current)).toEqual([
			false,
			false,
			true,
		]);
	});
});
