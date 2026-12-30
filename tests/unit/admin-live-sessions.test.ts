import { afterEach, describe, expect, it, vi } from "vitest";
import {
	attendanceTrouble,
	meetingTrouble,
	schedulePage,
	sessionPage,
} from "../../src/lib/admin/live-sessions";
import { unplainWords } from "../../src/lib/admin/plain-words";
import type { LiveSession } from "../../src/lib/monopane";
import { adminPage, list, location, monopane, refusal } from "./admin-harness";

vi.mock("cloudflare:workers", () => ({ env: {} }));
afterEach(() => vi.unstubAllGlobals());

type Meeting = NonNullable<LiveSession["meeting"]>;
const MEETING: Meeting = {
	state: "synced",
	reason: null,
	attendance: "read",
	attendanceReason: null,
	unmatched: [
		{ participantId: "2", name: "Ada L", email: "ada@home.example.com", minutes: 45 },
		{ participantId: "3", name: null, email: null, minutes: 1 },
	],
};
const SESSION = {
	id: "lvs_1",
	courseId: "crs_1",
	lessonId: "lsn_1",
	activityId: "act_1",
	title: "Workshop",
	startsAt: "2026-12-01T15:00:00.000Z",
	endsAt: "2026-12-01T16:00:00.000Z",
	timeZone: "UTC",
	durationMinutes: 60,
	capacity: null,
	registered: 1,
	waitlisted: 0,
	placesLeft: null,
	joinUrl: "https://us02web.zoom.us/meeting/register/8",
	location: null,
	host: null,
	attendancePercent: 60,
	meeting: MEETING,
	recordingUrl: null,
	status: "scheduled",
	cancelledAt: null,
	cancelMessage: null,
};
const answers = {
	"GET /courses": list([{ id: "crs_1", title: "Safety" }]),
	"GET /courses/crs_1": { title: "Safety" },
	"GET /activities": list([{ id: "act_1", lessonId: "lsn_1", title: "Workshop" }]),
	"GET /live-sessions": list([]),
	"GET /live-sessions/lvs_1": SESSION,
	"GET /live-sessions/lvs_1/registrations": list([
		{
			userId: "usr_1",
			enrollmentId: "enr_1",
			status: "registered",
			waitlistPosition: null,
			attendance: "absent",
			attendedMinutes: 0,
			registeredAt: "2026-11-20T00:00:00.000Z",
			user: { displayName: "Ada", email: "ada@acme.example.com" },
		},
	]),
	"POST /live-sessions/lvs_1/attendance": {
		plan: null,
		attended: [],
		absent: [],
		added: [],
		unmatched: [],
	},
	"PATCH /live-sessions/lvs_1": SESSION,
};
const POST = "/courses/crs_1/lessons/lsn_1/activities/act_1/live-sessions";
const form = {
	do: "schedule",
	course: "crs_1",
	activity: "lsn_1:act_1",
	date: "2027-03-09",
	time: "15:00",
	timeZone: "UTC",
	durationMinutes: "60",
	joinUrl: "https://meet.example.com/x",
	attendancePercent: "60",
};

describe("scheduling a session with a Zoom meeting (#1267)", () => {
	const page = "/admin/live-sessions/new?course=crs_1";

	it("offers it only while a Zoom account is connected and works", async () => {
		for (const [state, offered] of [
			["active", true],
			["needs_reconnect", false],
			[null, false],
		] as const) {
			monopane({ ...answers, "GET /meeting-connections": { data: state ? [{ state }] : [] } });
			const { data } = await schedulePage(adminPage(page));
			expect([data?.zoom, data?.values.meeting]).toEqual([offered, offered ? "zoom" : "own"]);
		}
		// It cannot be read: the form is the one without it.
		monopane(answers);
		expect((await schedulePage(adminPage(page))).data?.zoom).toBe(false);
	});

	it("asks for the meeting and sends no link of its own, or the link and no meeting", async () => {
		const calls = monopane({ ...answers, [`POST ${POST}`]: SESSION });
		const made = await schedulePage(adminPage(page, { form: { ...form, meeting: "zoom" } }));
		expect(location(made)).toContain("/admin/live-sessions/lvs_1");
		await schedulePage(adminPage(page, { form: { ...form, meeting: "own" } }));
		const [zoom, own] = calls.filter((call) => call.path === POST).map((call) => call.body);
		expect(zoom).toMatchObject({ meetingProvider: "zoom", attendancePercent: 60 });
		expect(zoom).not.toHaveProperty("joinUrl");
		expect(own).toMatchObject({ joinUrl: form.joinUrl });
		expect(own).not.toHaveProperty("meetingProvider");
		expect(own).not.toHaveProperty("attendancePercent");
	});

	it("keeps what was typed and says why when Zoom refuses", async () => {
		const message =
			"The session was not scheduled. Zoom did not answer. Try again in a few minutes";
		monopane({ ...answers, [`POST ${POST}`]: refusal(502, message, "MEETING_REFUSED") });
		const { data } = await schedulePage(adminPage(page, { form: { ...form, meeting: "zoom" } }));
		expect(data?.error).toBe(message);
		expect(data?.values).toMatchObject({ meeting: "zoom", date: "2027-03-09" });
	});
});

describe("a session whose meeting is at Zoom (#1267)", () => {
	const at = (form?: Record<string, string>) =>
		adminPage("/admin/live-sessions/lvs_1", { params: { sessionId: "lvs_1" }, form });

	it("lists who came and matches nobody, and marks the person chosen", async () => {
		const calls = monopane(answers);
		const { data } = await sessionPage(at());
		expect(data?.strangers).toEqual([
			{ id: "2", name: "Ada L", email: "ada@home.example.com", minutes: "45 minutes" },
			{ id: "3", name: "Someone", email: "", minutes: "1 minute" },
		]);
		expect(data?.people[0]?.stayed).toBe("0 minutes in the meeting");
		expect(data?.values.attendancePercent).toBe("60");
		expect(
			location(await sessionPage(at({ do: "match", participant: "2", user: "usr_1" }))),
		).toContain("#people");
		expect(calls.find((call) => call.method === "POST")?.body).toEqual({
			marks: [{ userId: "usr_1", attended: true, participantId: "2" }],
		});
	});

	it("changes its time without sending a link", async () => {
		const calls = monopane(answers);
		await sessionPage(at({ ...form, do: "change", meeting: "zoom" }));
		const sent = calls.find((call) => call.method === "PATCH")?.body;
		expect(sent).toMatchObject({ startsAt: "2027-03-09T15:00:00.000Z", attendancePercent: 60 });
		expect(sent).not.toHaveProperty("joinUrl");
	});

	it("says what is wrong at Zoom, each in plain words", () => {
		expect(meetingTrouble(MEETING)).toBeNull();
		expect(meetingTrouble(null)).toBeNull();
		expect(attendanceTrouble(MEETING, true)).toBeNull();
		expect(attendanceTrouble({ ...MEETING, attendance: "waiting" }, false)).toBeNull();
		const reasons = [
			null,
			"unreachable",
			"rate_limited",
			"reconnect",
			"other_account",
			"meeting_deleted",
			"plan",
			"refused",
			"not_held",
		];
		for (const reason of reasons) {
			const words = [
				meetingTrouble({ ...MEETING, state: "failed", reason }),
				attendanceTrouble({ ...MEETING, attendance: "waiting", attendanceReason: reason }, true),
				attendanceTrouble(
					{ ...MEETING, attendance: "unavailable", attendanceReason: reason },
					true,
				),
			];
			for (const text of words) {
				expect(text).toMatch(/Zoom/);
				expect(unplainWords(text ?? "")).toEqual([]);
			}
		}
	});
});
