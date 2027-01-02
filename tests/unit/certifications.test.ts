import { client } from "@monopane/sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { certificationsPage } from "../../src/lib/admin/certifications";
import { remindersPage } from "../../src/lib/admin/training";
import { awardBadgeFile, awardPage, certificationPage } from "../../src/lib/certifications";
import { configure, forgetContent } from "../../src/lib/monopane";
import { adminPage, json, list, location, monopane, refusal } from "./admin-harness";

/** A certification as a person and a reviewer see it, against a stand-in Monopane. */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => {
	vi.unstubAllGlobals();
	forgetContent();
});

const AT = "/certifications/crt_1";
const CODE = "ABCD-EFGH-JKLM-NPQR";
const PUBLISHED = {
	id: "crt_1",
	name: "Platform Administrator",
	description: null,
	version: 1,
	titles: { crs_1: "Security basics", act_1: "The exam" },
	activityCourses: { act_1: "crs_1" },
	rules: {
		earn: {
			type: "group",
			need: "all",
			of: [
				{ type: "activity", activityId: "act_1", minScore: 0.8 },
				{
					type: "group",
					need: 1,
					of: [
						{ type: "course", courseId: "crs_1", withinMonths: 12 },
						{ type: "proof", name: "Vendor exam" },
					],
				},
				{ type: "credits", total: 30, categories: [{ name: "Events", min: 5 }] },
			],
		},
		term: { type: "months", months: 12 },
		renewal: {
			opensMonthsBefore: 2,
			requirements: { type: "group", need: "all", of: [{ type: "activity", activityId: "act_1" }] },
		},
		graceDays: 10,
	},
};
const node = (path: string, type: string, subject: string | null, met: boolean, more = {}) => ({
	...{ path, type, subject, met, have: null, need: null },
	...more,
});
const STANDING = {
	status: "renewal_open",
	titles: PUBLISHED.titles,
	activityCourses: PUBLISHED.activityCourses,
	awards: [{ code: CODE }],
	why: ["Certified until 1 March 2027, under version 1. It can be renewed now."],
	next: {
		step: "renewal",
		opensAt: "2026-12-01T00:00:00.000Z",
		trace: [
			node("", "group", null, false, { have: 0, need: 3 }),
			node("of[0]", "activity", "act_1", false),
			node("of[1]", "group", null, true, { have: 1, need: 1 }),
			node("of[1].of[0]", "course", "crs_1", false),
			node("of[1].of[1]", "proof", "Vendor exam", true),
			node("of[2]", "credits", null, false, {
				have: 12,
				need: 30,
				categories: [{ name: "Events", have: 0, min: 5, max: null }],
			}),
		],
	},
};

function visit(answers: Record<string, unknown>, form?: Record<string, string>, signedIn = true) {
	const calls = monopane({
		[`GET ${AT}/published`]: PUBLISHED,
		[`GET ${AT}/holders/usr_ann`]: STANDING,
		"GET /courses": list([
			{ id: "crs_1", slug: "security-basics", title: "Security basics", status: "published" },
		]),
		"GET /paths": list([]),
		"GET /users/usr_ann/enrollments": list([
			{ id: "enr_1", courseId: "crs_1", status: "completed" },
		]),
		"GET /users/usr_ann/path-enrollments": list([]),
		"GET /users/usr_ann/evidence": list([]),
		...answers,
	});
	// The SDK hands fetch a Request; the stand-in reads an address and its options.
	const answer = globalThis.fetch;
	vi.stubGlobal("fetch", async (input: string | Request, init?: RequestInit) =>
		input instanceof Request
			? answer(input.url, { method: input.method, body: (await input.text()) || undefined })
			: answer(input, init),
	);
	const context = adminPage(AT, { form, params: { id: "crt_1", code: CODE.toLowerCase() } });
	configure(context.locals.config);
	client.setConfig({ fetch: globalThis.fetch });
	if (signedIn) context.locals.user = { userId: "usr_ann" } as typeof context.locals.user;
	return { context, calls, sent: () => calls.filter(({ method }) => method !== "GET") };
}

describe("a certification's page", () => {
	it("says what it takes to someone signed out, and asks nothing about a person", async () => {
		const { context, calls } = visit({}, undefined, false);
		const { data } = await certificationPage(context);
		expect(data?.mine).toBeNull();
		expect(data?.signInHref).toContain("certifications");
		const [exam, either, credits] = data?.takes.earn.of ?? [];
		expect(exam).toMatchObject({
			text: "Complete The exam",
			hint: "A score of 80% or more.",
			done: null,
			href: "/courses/security-basics",
			again: null,
		});
		expect(either?.text).toBe("At least 1 of these:");
		expect(either?.of.map(({ text }) => text)).toEqual([
			"Complete Security basics",
			"Proof: Vendor exam",
		]);
		expect(credits).toMatchObject({ text: "30 credits", hint: "At least 5 in Events." });
		expect(data?.takes.facts).toEqual([
			"It is valid for 12 months.",
			"It can be renewed from 2 months before it ends.",
			"It can still be renewed for 10 days after it ends.",
		]);
		expect(calls.some(({ path }) => path.includes("usr_"))).toBe(false);
	});

	it("says what is left, and offers a course they completed again", async () => {
		const { data } = await certificationPage(visit({}).context);
		const { next, credits, proofs, why, awardHref } = data?.mine ?? {};
		expect(why).toEqual(STANDING.why);
		expect(awardHref).toBe(`/certifications/awards/${CODE}`);
		expect(next?.of.map(({ done }) => done)).toEqual([false, true, false]);
		// The course was completed before, but its group is met by the proof.
		expect(next?.of[1]?.of[0]).toMatchObject({ done: null, again: null });
		expect(next?.of[0]?.again).toMatchObject({ name: "courseId", value: "crs_1" });
		expect(next?.of[2]?.hint).toBe("12 of 30 so far. Events: 0 of 5.");
		expect(credits).toEqual({ categories: ["Events"] });
		// The vendor's exam is there already.
		expect(proofs).toEqual([]);
	});

	it("asks for nothing before the renewal opens", async () => {
		const next = { ...STANDING.next, opensAt: "2999-01-01T00:00:00.000Z" };
		const { data } = await certificationPage(
			visit({ [`GET ${AT}/holders/usr_ann`]: { ...STANDING, next } }).context,
		);
		expect(data?.mine).toMatchObject({ next: null, credits: null });
	});

	it("opens a course again only when asked, and goes there", async () => {
		const path = `${AT}/holders/usr_ann/renewal`;
		const { context, sent } = visit({ [`POST ${path}`]: {} }, { do: "again", courseId: "crs_1" });
		expect(location(await certificationPage(context))).toBe("/courses/security-basics");
		expect(sent()).toMatchObject([{ path, body: { courseId: "crs_1" } }]);
	});

	it("sends credits, and keeps what was typed when something is missing", async () => {
		const form = { do: "credits", amount: "2,5", category: "Events", date: "2026-12-01", url: "" };
		const path = "/users/usr_ann/evidence";
		const good = visit({ [`POST ${path}`]: json({}, 201) }, { ...form, note: "A meetup" });
		expect(location(await certificationPage(good.context))).toBe(`${AT}#sent`);
		expect(good.sent()[0]?.body).toEqual({
			kind: "credits",
			amount: 2.5,
			category: "Events",
			note: "A meetup",
			happenedAt: "2026-12-01T23:59:59.000Z",
		});
		const bad = visit({}, { ...form, url: "http://example.test" });
		const { data } = await certificationPage(bad.context);
		expect(data?.error).toBe("The link has to start with https://.");
		expect(data?.typed.amount).toBe("2,5");
		expect(bad.sent()).toEqual([]);
		const other = visit({}, { ...form, category: "-" });
		await certificationPage(other.context);
		expect(other.sent()).toHaveLength(1);
		expect(other.sent()[0]?.body).not.toHaveProperty("category");
		for (const wrong of [{ amount: "1,255" }, { amount: "0" }, { date: "2999-01-01" }]) {
			const { context, sent } = visit({}, { ...form, ...wrong });
			expect((await certificationPage(context)).data?.error).toBeTruthy();
			expect(sent()).toEqual([]);
		}
		const full = visit({ [`POST ${path}`]: refusal(409, "Too many", "TOO_MANY_WAITING") }, form);
		expect((await certificationPage(full.context)).data?.error).toContain("still waits");
	});

	it("is not found when there is none, and sends a signed-out form to sign in", async () => {
		const none = visit({ [`GET ${AT}/published`]: refusal(404, "Not found") });
		expect((await certificationPage(none.context)).response?.status).toBe(404);
		const out = visit({}, { do: "again", courseId: "crs_1" }, false);
		expect(location(await certificationPage(out.context))).toContain("sign-in");
		expect(out.sent()).toEqual([]);
	});
});

describe("an award's public page", () => {
	const award = {
		...{ status: "expired", code: CODE, certificationId: "crt_1", name: "Platform Administrator" },
		...{ userName: null, projectName: "Acme", awardedAt: "2026-01-01T00:00:00.000Z" },
		...{ validUntil: "2027-01-01T00:00:00.000Z", newerCode: null, openBadgeUrl: null },
	};
	// Public addresses are not under the project.
	const asked = (answer: unknown) => {
		const { context } = visit({}, undefined, false);
		const fetched = vi.fn(async (input: Request) =>
			input.url.endsWith("/verify") ? json(answer) : new Response("a.b.c"),
		);
		client.setConfig({ fetch: fetched as unknown as typeof fetch });
		return context;
	};

	it("says what it says now, and offers the badge only while there is one", async () => {
		const { data } = await awardPage(asked(award));
		expect(data).toMatchObject({
			status: "expired",
			userName: "Someone (no name on record)",
			share: null,
		});
		const valid = { ...award, status: "valid", openBadgeUrl: "https://api.example.test/badge" };
		const shared = await awardPage(asked(valid));
		expect(shared.data?.share?.downloadHref).toBe(`/certifications/awards/${CODE}/open-badge.jwt`);
		expect((await awardBadgeFile(asked(valid))).status).toBe(200);
		expect((await awardBadgeFile(asked(award))).status).toBe(404);
	});
});

describe("the admin area's Certifications", () => {
	const answers = {
		"GET /certifications": list([
			{ id: "crt_1", name: "Platform Administrator", version: 1 },
			{ id: "crt_2", name: "Next one", version: null },
		]),
		"GET /evidence/waiting": list([
			{
				...{ id: "cev_1", userId: "usr_ann", kind: "credits", subject: null, amount: 2 },
				...{ category: "Events", happenedAt: "2026-12-01T00:00:00.000Z", note: null, url: null },
			},
		]),
		[`GET ${AT}/holders`]: list([{ userId: "usr_ann" }]),
		[`GET ${AT}/holders/usr_ann`]: {
			awards: [],
			next: { awaitingReviewers: ["Lead"] },
			why: ["Needs: approval by Lead."],
		},
		"GET /users": list([{ id: "usr_ann", displayName: "Ann", email: null, externalId: "ann" }]),
	};
	const open = async (more: Record<string, unknown> = {}, form?: Record<string, string>) => {
		const calls = monopane({ ...answers, ...more }, ["project.certifications.decide"]);
		const result = await certificationsPage(adminPage("/admin/certifications", { form }));
		return { result, sent: calls.filter(({ method }) => method !== "GET") };
	};

	it("lists what was sent, who waits for an approval, and each certification", async () => {
		const { data } = (await open()).result;
		expect(data?.waiting).toMatchObject([{ what: "2 credits in Events", person: { name: "Ann" } }]);
		expect(data?.approvals).toMatchObject([{ reviewer: "Lead", person: { name: "Ann" } }]);
		expect(data?.certifications.map(({ state }) => state)).toEqual(["Version 1", "Draft"]);
	});

	it("accepts, refuses and approves, never without a reason where the person is owed one", async () => {
		const about = { do: "evidence", evidenceId: "cev_1" };
		const at = "/evidence/cev_1/decision";
		for (const decision of ["accept", "refuse"]) {
			const form = { ...about, decision, reason: "Checked" };
			const { result, sent } = await open({ [`POST ${at}`]: {} }, form);
			expect(location(result)).toContain("done=");
			expect(sent).toMatchObject([{ path: at, body: { action: decision, reason: "Checked" } }]);
		}
		const silent = await open({}, { ...about, decision: "refuse", reason: "" });
		expect(silent.result.data?.error).toContain("Write why");
		expect(silent.sent).toEqual([]);

		const decisions = `${AT}/holders/usr_ann/decisions`;
		const approve = {
			do: "approve",
			certificationId: "crt_1",
			userId: "usr_ann",
			reviewer: "Lead",
		};
		const { sent } = await open({ [`POST ${decisions}`]: {} }, { ...approve, reason: "" });
		expect(sent).toMatchObject([
			{ path: decisions, body: { action: "approve", reviewer: "Lead" } },
		]);
	});

	it("turns off the emails whose switch is off", async () => {
		const email = { perDay: 1000, sentToday: 0, heldBackToday: 0 };
		const settings = { remindersEnabled: true, daysBefore: 7, overdueEveryDays: 7, email };
		const at = "/assignment-settings";
		const stored = { [`GET ${at}`]: { ...settings, certificationEmailsOff: ["ended"] } };
		monopane(stored);
		const shown = await remindersPage(adminPage("/admin/training/reminders"));
		expect(shown.data?.values.certificationEmails).not.toContain("ended");
		const calls = monopane({ ...stored, [`PUT ${at}`]: {} });
		const form = { do: "save-reminders", daysBefore: "7", overdueEveryDays: "7", earned: "on" };
		await remindersPage(adminPage("/admin/training/reminders", { form }));
		expect(calls.find(({ method }) => method === "PUT")?.body).toMatchObject({
			certificationEmailsOff: ["renewal_open", "ending_soon", "ended"],
		});
	});
});
