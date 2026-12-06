import { describe, expect, it } from "vitest";
import { AdminRequestFailed } from "../../src/lib/admin/api";
import { fileRow } from "../../src/lib/admin/files";
import {
	chosenFile,
	declaredType,
	markdownFor,
	sizeOf,
	withFile,
} from "../../src/lib/admin/upload";

describe("a file from a form", () => {
	it("is the file chosen, or nothing when the field was left empty", () => {
		const form = new FormData();
		form.set("cover", new File([], ""));
		form.set("file", new File(["%PDF-1.4"], "w.pdf", { type: "application/pdf" }));
		form.set("title", "A title");
		expect(chosenFile(form, "cover")).toBeNull();
		expect(chosenFile(form, "title")).toBeNull();
		expect(chosenFile(form, "missing")).toBeNull();
		expect(chosenFile(form, "file")?.name).toBe("w.pdf");
	});

	it("tells Monopane its type, from the browser or its extension, and refuses an SVG at once", () => {
		expect(declaredType({ name: "a.png", type: "image/png" })).toBe("image/png");
		expect(declaredType({ name: "photo.JPG", type: "" })).toBe("image/jpeg");
		expect(declaredType({ name: "notes.pdf", type: "application/octet-stream" })).toBe(
			"application/pdf",
		);
		expect(() => declaredType({ name: "logo.svg", type: "image/svg+xml" })).toThrow(/SVG/);
		expect(() => declaredType({ name: "page.html", type: "text/html" })).toThrow(
			AdminRequestFailed,
		);
	});
});

describe("a file in a reading", () => {
	const picture = {
		name: "Team-photo.png",
		kind: "image" as const,
		url: "https://c.example/f/k/Team-photo.png",
	};
	const pdf = {
		name: "Week_1-worksheet.pdf",
		kind: "pdf" as const,
		url: "https://c.example/f/k/w.pdf",
	};

	it("is a picture where it stands, or a PDF as a link to download", () => {
		expect(markdownFor(picture)).toBe("![Team photo](https://c.example/f/k/Team-photo.png)");
		expect(markdownFor(pdf)).toBe("[Week 1 worksheet (PDF)](https://c.example/f/k/w.pdf)");
	});

	it("is added at the end of the text, after a blank line", () => {
		expect(withFile("", picture)).toBe(markdownFor(picture));
		expect(withFile("Some text.\n\n", pdf)).toBe(`Some text.\n\n${markdownFor(pdf)}`);
	});
});

describe("the Files page", () => {
	it("says sizes and what uses each file in words", () => {
		expect(sizeOf(500)).toBe("500 bytes");
		expect(sizeOf(340 * 1024)).toBe("340 KB");
		// Just under a megabyte rounds to one, not to "1024 KB".
		expect(sizeOf(1048500)).toBe("1.0 MB");
		expect(sizeOf(1.25 * 1024 * 1024)).toBe("1.3 MB");
		expect(sizeOf(42 * 1024 * 1024)).toBe("42 MB");
		const base = {
			id: "upl_1",
			courseId: "crs_1",
			courseTitle: "Photography",
			name: "cover.png",
			contentType: "image/png",
			kind: "image" as const,
			size: 2048,
			status: "ready" as const,
			url: "https://c.example/f/k/cover.png",
			createdAt: "2026-12-04T10:00:00.000Z",
		};
		expect(
			fileRow({ ...base, purpose: "course_cover", lessonId: null, lessonTitle: null }),
		).toMatchObject({
			usedFor: "Cover of Photography",
			usedHref: "/admin/courses/crs_1/details",
			isImage: true,
			size: "2 KB",
			uploadedOn: "4 Dec 2026",
		});
		expect(
			fileRow({ ...base, purpose: "lesson", lessonId: "lsn_1", lessonTitle: "Light" }),
		).toMatchObject({
			usedFor: "Light, in Photography",
			usedHref: "/admin/courses/crs_1/lessons/lsn_1",
		});
	});
});
