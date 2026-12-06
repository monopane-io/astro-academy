import { describe, expect, it } from "vitest";
import { MOST_PEOPLE_AT_ONCE, readPeopleFile } from "../../src/lib/admin/people-file";
import { referenceForEmail } from "../../src/lib/auth/types";

/** A list of people from a spreadsheet, as the admin area reads it before sending anything. */
describe("a file of people", () => {
	it("reads names and email addresses, in any column order, other columns left alone", () => {
		const { people, problems } = readPeopleFile(
			"\uFEFFTeam,Email,Name\r\nOps,Ada@Example.com,Ada Lovelace\r\nOps,grace@example.com,\r\n",
		);
		expect(problems).toEqual([]);
		expect(people).toEqual([
			{ line: 2, email: "ada@example.com", name: "Ada Lovelace" },
			{ line: 3, email: "grace@example.com", name: null },
		]);
	});

	it("takes first and last names, quoted cells, semicolons and blank lines", () => {
		const { people, problems } = readPeopleFile(
			'First name;Last name;E-mail\n"Lin";"Chen, Jr.";lin@example.com\n\n"Max ""M""";Ray;max@example.com',
		);
		expect(problems).toEqual([]);
		expect(people).toEqual([
			{ line: 2, email: "lin@example.com", name: "Lin Chen, Jr." },
			{ line: 4, email: "max@example.com", name: 'Max "M" Ray' },
		]);
	});

	it("names every problem by its line, and keeps nobody when there is one", () => {
		const { problems } = readPeopleFile(
			[
				"name,email",
				"Ada,ada@example.com",
				"Bob,",
				"Cy,not-an-address",
				'"Two\nlines",ada@example.com',
				"Dee,dee@example.com",
			].join("\n"),
		);
		expect(problems).toEqual([
			{ line: 3, text: "No email address." },
			{ line: 4, text: '"not-an-address" is not an email address.' },
			{ line: 5, text: "ada@example.com is on line 2 too." },
		]);
	});

	it("asks for a header that names the email column", () => {
		expect(readPeopleFile("ada@example.com\ngrace@example.com").problems).toEqual([
			{
				line: 1,
				text: "The first line must name the columns, one of them email (and name, if you have names).",
			},
		]);
		expect(readPeopleFile("").problems).toEqual([{ line: null, text: "The file is empty." }]);
		expect(readPeopleFile("email\n").problems).toEqual([
			{ line: null, text: "The file has a header but nobody under it." },
		]);
	});

	it("takes at most what Monopane adds in one go", () => {
		const lines = ["email"];
		for (let i = 0; i <= MOST_PEOPLE_AT_ONCE; i++) lines.push(`p${i}@example.com`);
		const { people, problems } = readPeopleFile(lines.join("\n"));
		expect(people).toEqual([]);
		expect(problems[0]?.text).toMatch(/^The file has 501 people\. Upload at most 500/);
	});
});

describe("the reference someone added ahead is given", () => {
	it("is the one this site's own sign-in gives their address", () => {
		expect(referenceForEmail("magic-link", "ada@example.com")).toBe("email:ada@example.com");
		expect(referenceForEmail("demo", "ada@example.com")).toBe("demo:ada@example.com");
		expect(referenceForEmail("jwt", "ada@example.com")).toBeNull();
		expect(referenceForEmail("oidc", "ada@example.com")).toBeNull();
	});
});

describe("a file of people, at its edges", () => {
	it("finds the separator on the first line that holds something", () => {
		const { people, problems } = readPeopleFile("\nemail;name\na@b.co;Ann");
		expect(problems).toEqual([]);
		expect(people).toMatchObject([{ email: "a@b.co", name: "Ann" }]);
	});

	it("writes a name on one line, as the form for one person does", () => {
		const { people } = readPeopleFile('name,email\n"Ann\n Lee",a@b.co');
		expect(people[0]?.name).toBe("Ann Lee");
	});
});
