/**
 * A list of people from a spreadsheet, saved as CSV, for the admin area's
 * "Upload a list". The whole file is read and every line checked before
 * anything is sent to Monopane: a file with a problem adds nobody, and each
 * problem names its line, as a spreadsheet numbers it (the header is line 1).
 *
 * The first line names the columns. One must be the email address (`email`,
 * `email address`, `e-mail`); the name is `name` (or `full name`, `display
 * name`), or `first name` and `last name`. Other columns are left alone.
 * Commas or semicolons (as some spreadsheets save) separate the cells.
 */
import { normaliseEmail } from "../auth/types";

/** The most people one file may hold: what Monopane adds in one go. */
export const MOST_PEOPLE_AT_ONCE = 500;
/** The largest file read, in bytes: far more than 500 lines need. */
export const LARGEST_FILE = 1_000_000;

export interface PersonLine {
	/** The line of the file the person is on. */
	line: number;
	email: string;
	name: string | null;
}

export interface FileProblem {
	/** The line it is on; null for the file as a whole. */
	line: number | null;
	text: string;
}

const EMAIL_COLUMNS = ["email", "email address", "e-mail", "e-mail address", "mail"];
const NAME_COLUMNS = ["name", "full name", "display name"];

/** The file's records, each with the line it starts on. Quotes may hold commas and line breaks. */
function records(text: string, separator: string): { line: number; cells: string[] }[] {
	const out: { line: number; cells: string[] }[] = [];
	let cells: string[] = [];
	let cell = "";
	let quoted = false;
	let line = 1;
	let start = 1;
	for (let i = 0; i < text.length; i++) {
		const char = text[i];
		if (quoted) {
			if (char === '"' && text[i + 1] === '"') {
				cell += '"';
				i++;
			} else if (char === '"') {
				quoted = false;
			} else {
				if (char === "\n") line++;
				cell += char;
			}
			continue;
		}
		if (char === '"' && cell.trim() === "") {
			quoted = true;
			cell = "";
		} else if (char === separator) {
			cells.push(cell);
			cell = "";
		} else if (char === "\n" || char === "\r") {
			if (char === "\r" && text[i + 1] === "\n") i++;
			cells.push(cell);
			out.push({ line: start, cells });
			cells = [];
			cell = "";
			line++;
			start = line;
		} else {
			cell += char;
		}
	}
	if (cell !== "" || cells.length > 0) {
		cells.push(cell);
		out.push({ line: start, cells });
	}
	return out;
}

const heading = (cell: string) =>
	cell
		.trim()
		.toLowerCase()
		.replace(/[_\s]+/g, " ");

/** Read a file of people; `problems` is empty when every line is good. */
export function readPeopleFile(file: string): { people: PersonLine[]; problems: FileProblem[] } {
	const text = file.replace(/^﻿/, "");
	const firstLine = text.split(/\r?\n/).find((line) => line.trim() !== "") ?? "";
	const separator = !firstLine.includes(",") && firstLine.includes(";") ? ";" : ",";
	const all = records(text, separator).filter((record) =>
		record.cells.some((cell) => cell.trim() !== ""),
	);
	const [header, ...rows] = all;
	if (!header) {
		return { people: [], problems: [{ line: null, text: "The file is empty." }] };
	}
	const names = header.cells.map(heading);
	const emailAt = names.findIndex((name) => EMAIL_COLUMNS.includes(name));
	if (emailAt < 0) {
		return {
			people: [],
			problems: [
				{
					line: header.line,
					text: "The first line must name the columns, one of them email (and name, if you have names).",
				},
			],
		};
	}
	const nameAt = names.findIndex((name) => NAME_COLUMNS.includes(name));
	const firstAt = names.indexOf("first name");
	const lastAt = names.indexOf("last name");
	const problems: FileProblem[] = [];
	if (rows.length === 0) {
		problems.push({ line: null, text: "The file has a header but nobody under it." });
	}
	if (rows.length > MOST_PEOPLE_AT_ONCE) {
		problems.push({
			line: null,
			text: `The file has ${rows.length} people. Upload at most ${MOST_PEOPLE_AT_ONCE} at a time: split it into smaller files.`,
		});
		return { people: [], problems };
	}
	const people: PersonLine[] = [];
	const seen = new Map<string, number>();
	for (const row of rows) {
		const cell = (at: number) => (at >= 0 ? (row.cells[at] ?? "").trim() : "");
		const given = cell(emailAt);
		const email = normaliseEmail(given);
		const name =
			(cell(nameAt) || [cell(firstAt), cell(lastAt)].filter(Boolean).join(" "))
				.replace(/\s+/g, " ")
				.trim() || null;
		if (!given) {
			problems.push({ line: row.line, text: "No email address." });
			continue;
		}
		if (!email) {
			problems.push({ line: row.line, text: `"${given.slice(0, 80)}" is not an email address.` });
			continue;
		}
		const earlier = seen.get(email);
		if (earlier !== undefined) {
			problems.push({ line: row.line, text: `${email} is on line ${earlier} too.` });
			continue;
		}
		if (name && name.length > 500) {
			problems.push({ line: row.line, text: "The name is longer than 500 characters." });
			continue;
		}
		seen.set(email, row.line);
		people.push({ line: row.line, email, name });
	}
	return { people, problems };
}
