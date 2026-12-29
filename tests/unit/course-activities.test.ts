import { client } from "@monopane/sdk";
import { describe, expect, it } from "vitest";
import type { Config } from "../../src/lib/config";
import { type OutlineSection, type Progress, configure } from "../../src/lib/monopane";
import { lessonStates } from "../../src/lib/progress";

/**
 * The course and lesson pages count progress from one read of the course's
 * activities, not one per lesson: a Worker may make only so many requests.
 */

const config = {
	apiKey: "mpk_live_activities",
	projectId: "prj_1",
	environment: "production",
	apiUrl: "https://api.example.test",
} as Config;

const ids = Array.from({ length: 60 }, (_, i) => `lsn_${i}`);
const sections = [{ module: null, lessons: ids.map((id) => ({ id })) }] as OutlineSection[];
// Two activities in each lesson, and one in a lesson that is not published.
const activities = [...ids, ...ids, "lsn_draft"].map((lessonId, i) => ({
	id: `act_${i}`,
	lessonId,
}));

describe("how far a user is through a course of 60 lessons", () => {
	it("takes one request per hundred activities", async () => {
		const asked: URL[] = [];
		configure(config);
		client.setConfig({
			fetch: async (input: RequestInfo | URL) => {
				const url = new URL((input as Request).url);
				asked.push(url);
				const from = Number(url.searchParams.get("cursor") ?? 0);
				const hasMore = from + 100 < activities.length;
				return Response.json({
					data: activities.slice(from, from + 100),
					hasMore,
					nextCursor: hasMore ? String(from + 100) : null,
				});
			},
		});
		const done = new Map([["act_0", { status: "completed" } as Progress]]);

		const states = await lessonStates("crs_1", sections, done);

		expect(asked.map((url) => url.pathname)).toEqual(Array(2).fill("/projects/prj_1/activities"));
		expect(Object.fromEntries(asked[0].searchParams)).toEqual({
			courseId: "crs_1",
			status: "published",
			answers: "omit",
			limit: "100",
		});
		expect(states.size).toBe(60);
		expect(states.get("lsn_0")).toEqual({ total: 2, done: 1, started: true });
		expect(states.get("lsn_59")).toEqual({ total: 2, done: 0 });
	});
});
