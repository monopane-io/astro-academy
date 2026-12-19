import { describe, expect, it } from "vitest";
import { instantIn } from "../../src/lib/admin/live-sessions";
import { pageLanguage } from "../../src/lib/i18n";
import { liveSessionView, whenText } from "../../src/lib/live-session";
import type { LiveSession, LiveSessionRegistration } from "../../src/lib/monopane";

/**
 * A live session's times in its own time zone (src/lib/live-session.ts), the
 * admin form's date and time as an instant, and what the lesson offers the
 * person in each state.
 */
const NOW = new Date("2027-03-01T12:00:00Z");
const ENGLISH = pageLanguage("en");

function session(fields: Partial<LiveSession> = {}): LiveSession {
	return {
		id: "lvs_1",
		courseId: "crs_1",
		lessonId: "lsn_1",
		activityId: "act_1",
		title: "Onboarding workshop",
		startsAt: "2027-03-09T15:00:00Z",
		endsAt: "2027-03-09T16:30:00Z",
		timeZone: "Europe/London",
		durationMinutes: 90,
		capacity: 2,
		registered: 0,
		waitlisted: 0,
		placesLeft: 2,
		location: null,
		host: "Ada",
		recordingUrl: null,
		status: "scheduled",
		cancelledAt: null,
		cancelMessage: null,
		...fields,
	};
}

const registration = (fields: Partial<LiveSessionRegistration>): LiveSessionRegistration => ({
	id: "lvr_1",
	sessionId: "lvs_1",
	activityId: "act_1",
	enrollmentId: "enr_1",
	userId: "usr_1",
	status: "registered",
	waitlistPosition: null,
	cancelledBy: null,
	attendance: null,
	registeredAt: "2027-03-01T10:00:00Z",
	updatedAt: "2027-03-01T10:00:00Z",
	...fields,
});

const view = (sessions: LiveSession[], registrations: LiveSessionRegistration[], now = NOW) =>
	liveSessionView(
		{ id: "act_1", title: "Onboarding workshop", done: false, lang: null },
		{ description: "Bring a question." },
		{ sessions, registrations },
		"/courses/live/lsn_1",
		null,
		now,
		ENGLISH,
	);

describe("whenText", () => {
	it("names the day, the times and the zone", () => {
		expect(whenText(session(), NOW, ENGLISH)).toBe("Tuesday 9 March, 15:00 to 16:30, London time");
		expect(
			whenText(
				session({
					timeZone: "America/New_York",
					startsAt: "2028-01-04T15:00:00Z",
					endsAt: "2028-01-04T16:00:00Z",
				}),
				NOW,
				ENGLISH,
			),
		).toBe("Tuesday 4 January 2028, 10:00 to 11:00, New York time");
	});

	it("says it in the page's language", () => {
		expect(whenText(session(), NOW, pageLanguage("fr"))).toBe(
			"mardi 9 mars, de 15:00 à 16:30, heure de London",
		);
	});
});

describe("instantIn", () => {
	it("reads a date and time in the zone, summer time included", () => {
		expect(instantIn("2027-03-09", "15:00", "Europe/London")).toBe("2027-03-09T15:00:00.000Z");
		expect(instantIn("2027-07-09", "15:00", "Europe/London")).toBe("2027-07-09T14:00:00.000Z");
		expect(instantIn("2027-07-09", "09:30", "America/New_York")).toBe("2027-07-09T13:30:00.000Z");
	});
});

describe("liveSessionView", () => {
	it("offers each time with places, and the waiting list for a full one", () => {
		const shown = view([session(), session({ id: "lvs_2", placesLeft: 0, registered: 2 })], []);
		expect(shown.mine).toBeNull();
		expect(shown.times.map((time) => [time.places, time.action])).toEqual([
			["2 places left", "register"],
			["Full", "waitlist"],
		]);
	});

	it("puts the person's own session first, with the join link and calendar", () => {
		const own = registration({ session: session({ joinUrl: "https://meet.example.com/1" }) });
		const shown = view([session(), session({ id: "lvs_2" })], [own]);
		expect(shown.mine?.state).toBe("registered");
		expect(shown.mine?.joinUrl).toBeNull();
		expect(shown.mine?.joinOpens).toBe("Join appears 15 minutes before the start.");
		expect(shown.mine?.joinNow).toBe(false);
		expect(shown.mine?.calendarHref).toBe("/courses/live/lsn_1/sessions/lvs_1.ics");
		expect(shown.times.map((time) => [time.id, time.action])).toEqual([["lvs_2", "change"]]);
	});

	it("once their session has started, offers nothing but Join", () => {
		const during = new Date("2027-03-09T15:10:00Z");
		const own = registration({ session: session({ joinUrl: "https://meet.example.com/1" }) });
		const shown = view(
			[
				session(),
				session({ id: "lvs_2", startsAt: "2027-03-10T15:00:00Z", endsAt: "2027-03-10T16:00:00Z" }),
			],
			[own],
			during,
		);
		expect(shown.mine?.joinNow).toBe(true);
		expect(shown.mine?.open).toBe(false);
		expect(shown.mine?.calendarHref).toBeNull();
		expect(shown.times.every((time) => time.action === null)).toBe(true);
	});

	it("lets go of a place in a session that ended unmarked", () => {
		const after = new Date("2027-03-10T12:00:00Z");
		const later = session({
			id: "lvs_2",
			startsAt: "2027-03-16T15:00:00Z",
			endsAt: "2027-03-16T16:00:00Z",
		});
		const shown = view([later], [registration({ session: session() })], after);
		expect(shown.mine).toBeNull();
		expect(shown.times.map((time) => time.action)).toEqual(["register"]);
	});

	it("shows a cancelled session only to those it was cancelled with", () => {
		const cancelled = session({
			status: "cancelled",
			cancelledAt: "2027-03-02T09:00:00Z",
			cancelMessage: "The host is ill.",
		});
		const withIt = registration({
			status: "cancelled",
			cancelledBy: "session",
			updatedAt: "2027-03-02T09:00:00Z",
			session: cancelled,
		});
		expect(view([cancelled], [withIt]).mine?.session.cancelled).toBe(
			"This session is cancelled. The host is ill.",
		);
		const gaveUp = { ...withIt, cancelledBy: "user" as const };
		expect(view([cancelled], [gaveUp]).mine).toBeNull();
	});

	it("says attended, and shows the recording", () => {
		const after = new Date("2027-03-10T12:00:00Z");
		const ended = session({ recordingUrl: "https://video.example.com/1" });
		const shown = view([ended], [registration({ attendance: "attended", session: ended })], after);
		expect(shown.mine?.label).toBe("You attended");
		expect(shown.recordings.map((item) => item.recordingUrl)).toEqual([
			"https://video.example.com/1",
		]);
	});
});
