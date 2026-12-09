import { afterEach, describe, expect, it, vi } from "vitest";
import { reportsPage, trendsPage } from "../../src/lib/admin/reports";
import { adminPage, list, monopane, refusal } from "./admin-harness";

/**
 * Reports narrowed to who the people are, and the trends (#602), against a
 * stand-in Monopane: what each page asks for, and what it shows.
 */

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

const counts = {
	status: "published",
	totalEnrollments: 4,
	activeEnrollments: 1,
	completedEnrollments: 3,
	droppedEnrollments: 0,
	completionRate: 0.75,
};
const REPORT = {
	courses: [{ courseId: "crs_1", title: "Safety", ...counts }],
	paths: [{ pathId: "pth_1", title: "Starters", ...counts }],
};
const COMPANIES = list([{ id: "ssc_acme", name: "Acme" }]);

describe("the Completions tab", () => {
	it("asks for the counts alone, narrowed, and keeps the narrowing in its links", async () => {
		const calls = monopane(
			{
				"GET /completions": REPORT,
				"GET /sso/connections": COMPANIES,
				"GET /users/usr_lee": { id: "usr_lee", displayName: "Lee", email: null, externalId: "x" },
			},
			["project.sso.read"],
		);
		const result = await reportsPage(
			adminPage("/admin/reports?company=ssc_acme&department=Sales&manager=usr_lee"),
		);
		const asked = calls.find((call) => call.path === "/completions")?.query;
		expect(Object.fromEntries(asked ?? [])).toEqual({
			limit: "0",
			connectionId: "ssc_acme",
			department: "Sales",
			managerId: "usr_lee",
		});
		expect(result.data?.filters).toMatchObject({
			companies: [{ value: "ssc_acme", label: "Acme" }],
			company: "ssc_acme",
			team: { name: "Lee" },
			keep: { manager: "usr_lee" },
			clearHref: "/admin/reports",
		});
		expect(result.data?.csvHref).toBe(
			"/admin/reports/completions.csv?company=ssc_acme&department=Sales&manager=usr_lee",
		);
		expect(result.data?.courses[0]?.peopleHref).toBe(
			"/admin/users?course=crs_1&company=ssc_acme&department=Sales&manager=usr_lee",
		);
	});

	it("drops a company it cannot see and a manager who is gone, rather than refuse the page", async () => {
		const calls = monopane({
			"GET /completions": REPORT,
			"GET /users/usr_gone": refusal(404, "User not found"),
		});
		const result = await reportsPage(adminPage("/admin/reports?company=ssc_acme&manager=usr_gone"));
		const asked = calls.find((call) => call.path === "/completions")?.query;
		expect(Object.fromEntries(asked ?? [])).toEqual({ limit: "0" });
		expect(calls.some((call) => call.path === "/sso/connections")).toBe(false);
		expect(result.data?.filters).toMatchObject({ companies: [], team: null, clearHref: null });
	});
});

describe("the Trends tab", () => {
	const TRENDS = {
		period: "week",
		activeUsersSince: "2026-11-30",
		points: [
			{ start: "2026-11-23", enrollments: 2, completions: 1, credentials: 0, activeUsers: null },
			{ start: "2026-11-30", enrollments: 3, completions: 2, credentials: 1, activeUsers: 4 },
		],
	};

	it("asks for the range, course and narrowing, and draws four charts", async () => {
		const calls = monopane({ "GET /completions": REPORT, "GET /trends": TRENDS });
		const result = await trendsPage(
			adminPage("/admin/reports/trends?range=26w&of=course:crs_1&department=Sales"),
		);
		const asked = Object.fromEntries(calls.find((call) => call.path === "/trends")?.query ?? []);
		expect(asked).toMatchObject({ period: "week", courseId: "crs_1", department: "Sales" });
		expect(asked.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
		expect(result.data?.charts.map((chart) => chart.title)).toEqual([
			"Enrolled",
			"Completed",
			"Active learners",
			"Certificates",
		]);
		const active = result.data?.charts[2];
		expect(active?.points).toEqual([
			{ label: "23 Nov 2026", value: null },
			{ label: "30 Nov 2026", value: 4 },
		]);
		expect(active?.latest).toBe("the week of 30 Nov 2026");
		expect(result.data?.recordedSince).toBe("30 November 2026");
		expect(result.data?.targets.map((target) => target.label)).toEqual([
			"Safety",
			"Starters (path)",
		]);
		expect(result.data?.csvHref).toBe(
			"/admin/reports/trends.csv?range=26w&of=course%3Acrs_1&department=Sales",
		);
		// The filters' form keeps nothing it shows: the range and the course are its own fields.
		expect(result.data?.filters.keep).toEqual({});
	});

	it("leaves out a course or path it does not know", async () => {
		const calls = monopane({ "GET /completions": REPORT, "GET /trends": TRENDS });
		const result = await trendsPage(adminPage("/admin/reports/trends?of=course:crs_other"));
		const asked = calls.find((call) => call.path === "/trends")?.query;
		expect(asked?.has("courseId")).toBe(false);
		expect(result.data?.target).toBe("");
	});
});
