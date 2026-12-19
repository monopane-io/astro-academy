/**
 * A live session activity on a lesson: the times it runs, in the academy's
 * own meeting tool, the person's place in one or on its waiting list, and
 * whether they came. Registering and cancelling are the person's; attendance
 * is marked by the academy, and completes the activity.
 *
 * Times are shown in each session's own time zone, named ("London time"): the
 * site does not know where each person is. The calendar file carries the
 * instant, so their own calendar shows it in their local time. Every word
 * and date is in the page's language (`words`).
 */
import { dateLocale } from "./format";
import { ENGLISH, type MessageKey, type Translate, type Words } from "./i18n";
import {
	type LiveSession,
	type LiveSessionRegistration,
	activitySessions,
	changeSessionPlace,
	enrollmentSessions,
} from "./monopane";
import { renderText } from "./text";

/** "Join" is the page's main button from this long before a session starts. */
const JOIN_EARLY_MS = 15 * 60_000;

/** How far back the lesson looks for sessions with a recording. */
const RECORDINGS_DAYS = 90;

/** "London time" for Europe/London; "UTC" for UTC. */
function zoneName(timeZone: string, t: Translate): string {
	if (timeZone === "UTC" || timeZone === "Etc/UTC") return "UTC";
	return t("liveSession.zone", {
		zone: (timeZone.split("/").pop() ?? timeZone).replaceAll("_", " "),
	});
}

function inZone(
	iso: string,
	timeZone: string,
	lang: string,
	options: Intl.DateTimeFormatOptions,
): string {
	return new Intl.DateTimeFormat(dateLocale(lang), { ...options, timeZone }).format(new Date(iso));
}

/**
 * "Tuesday 9 March, 15:00 to 16:30, London time", with the year when it is
 * not this one, in the page's language.
 */
export function whenText(session: LiveSession, now: Date, { t, lang }: Words): string {
	const { startsAt, endsAt, timeZone } = session;
	const year =
		inZone(startsAt, timeZone, lang, { year: "numeric" }) !==
		inZone(now.toISOString(), timeZone, lang, { year: "numeric" });
	const dayOf = (iso: string) => {
		const day = inZone(iso, timeZone, lang, {
			weekday: "long",
			day: "numeric",
			month: "long",
			...(year ? { year: "numeric" } : {}),
		});
		// English's commas are the sentence's own.
		return lang === ENGLISH ? day.replace(",", "") : day;
	};
	const time = (iso: string) =>
		inZone(iso, timeZone, lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
	const day = dayOf(startsAt);
	const end =
		dayOf(endsAt) === day
			? time(endsAt)
			: t("liveSession.dayAndTime", { day: dayOf(endsAt), time: time(endsAt) });
	return t("liveSession.when", { day, start: time(startsAt), end, zone: zoneName(timeZone, t) });
}

/** Whether "Join" is the main button: from 15 minutes before the start until the end. */
export function joinNow(session: LiveSession, now = new Date()): boolean {
	const time = now.getTime();
	return (
		session.status === "scheduled" &&
		time >= Date.parse(session.startsAt) - JOIN_EARLY_MS &&
		time < Date.parse(session.endsAt)
	);
}

/** One session, as the lesson lists it. */
export interface SessionLine {
	id: string;
	when: string;
	host: string | null;
	place: string;
	/** "3 places left", "Full"; null with no limit. */
	places: string | null;
	full: boolean;
	started: boolean;
	/** "This session is cancelled.", with the academy's message. */
	cancelled: string | null;
	recordingUrl: string | null;
}

function lineOf(session: LiveSession, now: Date, words: Words): SessionLine {
	const { t } = words;
	const full = session.placesLeft === 0;
	return {
		id: session.id,
		when: whenText(session, now, words),
		host: session.host,
		// A session read without its join link cannot say it is online too.
		place: session.location ?? t("liveSession.online"),
		places:
			session.placesLeft === null
				? null
				: full
					? t("liveSession.full")
					: t("liveSession.placesLeft", { count: session.placesLeft }),
		full,
		started: Date.parse(session.startsAt) <= now.getTime(),
		cancelled:
			session.status === "cancelled"
				? [t("liveSession.sessionCancelled"), session.cancelMessage ?? ""].join(" ").trim()
				: null,
		recordingUrl: session.recordingUrl,
	};
}

export interface LiveSessionView {
	id: string;
	title: string;
	done: boolean;
	/** The language of its words, null when Monopane does not say (then the course's). */
	lang: string | null;
	type: "live_session";
	/** What the session covers and how to prepare, as safe HTML. */
	html: string | null;
	/** The person's own session, first; null when they hold none. */
	mine: {
		session: SessionLine;
		state: "registered" | "waitlisted" | "attended" | "absent" | "cancelled";
		label: string;
		/** The meeting link, while they hold a place and it has not ended. */
		joinUrl: string | null;
		/** "Join" is the main button now. */
		joinNow: boolean;
		/** Before the room opens: the line saying when Join appears. */
		joinOpens: string | null;
		calendarHref: string | null;
		/** Before the start: the place can still be cancelled or changed. */
		open: boolean;
	} | null;
	/** The coming sessions besides theirs, each with what they can do in it. */
	times: (SessionLine & { action: "register" | "waitlist" | "change" | null })[];
	/** Sessions that ended with a recording, for everyone enrolled. */
	recordings: SessionLine[];
	/** Why the sessions cannot be shown, or a refusal, in words. */
	problem: string | null;
}

/** What the lesson needs for one live session activity. */
export interface LiveSessionState {
	sessions: LiveSession[];
	registrations: LiveSessionRegistration[];
}

/** An enrollment's sessions and registrations for each live session activity of a lesson. */
export async function liveSessionStates(
	courseId: string,
	lessonId: string,
	activityIds: string[],
	enrollmentId: string,
	now = new Date(),
): Promise<Map<string, LiveSessionState | null>> {
	if (activityIds.length === 0) return new Map();
	const from = new Date(now.getTime() - RECORDINGS_DAYS * 86_400_000).toISOString();
	const [registrations, lists] = await Promise.all([
		enrollmentSessions(enrollmentId).catch(() => null),
		Promise.all(
			activityIds.map((activityId) =>
				activitySessions({ courseId, lessonId, activityId }, from).catch(() => null),
			),
		),
	]);
	return new Map(
		activityIds.map((activityId, index) => {
			const sessions = lists[index];
			return [
				activityId,
				sessions && registrations
					? {
							sessions,
							registrations: registrations.filter((item) => item.activityId === activityId),
						}
					: null,
			];
		}),
	);
}

/** The person's registration the lesson shows: a place held, else what came of the last one. */
function ownOf(registrations: LiveSessionRegistration[], now: Date) {
	const ahead = (item: LiveSessionRegistration) =>
		Boolean(item.session && Date.parse(item.session.endsAt) > now.getTime());
	// A place or a spot in line, until the session ends: one never marked is then let go.
	const open = registrations.find(
		(item) => item.status !== "cancelled" && item.attendance === null && ahead(item),
	);
	if (open) return open;
	const marked = registrations.find((item) => item.attendance !== null && item.session);
	if (marked) return marked;
	// A session the academy cancelled with the person in it, until it would have ended.
	return registrations.find((item) => cancelledWithSession(item) && ahead(item));
}

/** The registration was ended by its session's cancellation. */
export const cancelledWithSession = (item: LiveSessionRegistration) =>
	item.status === "cancelled" && item.cancelledBy === "session";

const LABELS = {
	registered: "liveSession.haveAPlace",
	attended: "liveSession.attended",
	absent: "liveSession.markedAbsent",
	cancelled: "liveSession.cancelled",
} as const;

export function liveSessionView(
	base: { id: string; title: string; done: boolean; lang: string | null },
	config: Record<string, unknown>,
	state: LiveSessionState | null | undefined,
	here: string,
	refusal: string | null,
	now: Date,
	words: Words,
): LiveSessionView {
	const { t } = words;
	const description = typeof config.description === "string" ? config.description : "";
	const view: LiveSessionView = {
		...base,
		type: "live_session",
		html: description ? renderText(description, t) : null,
		mine: null,
		times: [],
		recordings: [],
		problem: refusal ?? (state ? null : t("liveSession.cannotShow")),
	};
	if (!state) return view;

	const own = ownOf(state.registrations, now);
	if (own?.session) {
		const session = own.session;
		const line = lineOf(session, now, words);
		const holds = own.status === "registered" && own.attendance === null;
		const ended = Date.parse(session.endsAt) <= now.getTime();
		const status =
			own.attendance ??
			(session.status === "cancelled"
				? "cancelled"
				: own.status === "waitlisted"
					? "waitlisted"
					: "registered");
		view.mine = {
			session: {
				...line,
				place:
					session.location && session.joinUrl
						? t("liveSession.andOnline", { place: session.location })
						: line.place,
			},
			state: status,
			label:
				status === "waitlisted"
					? t("liveSession.waitlisted", { position: own.waitlistPosition ?? 1 })
					: t(LABELS[status]),
			joinUrl: holds && joinNow(session, now) ? (session.joinUrl ?? null) : null,
			joinNow: holds && joinNow(session, now),
			joinOpens:
				holds &&
				!ended &&
				!joinNow(session, now) &&
				session.status === "scheduled" &&
				session.joinUrl
					? t("liveSession.joinOpens", { minutes: JOIN_EARLY_MS / 60_000 })
					: null,
			calendarHref:
				holds && !line.started && session.status === "scheduled"
					? `${here}/sessions/${session.id}.ics`
					: null,
			open: (status === "registered" || status === "waitlisted") && !line.started,
		};
	}

	const holdsPlace = view.mine?.state === "registered";
	// Once their own session has started, it offers nothing but "Join".
	const settled = holdsPlace && !view.mine?.open;
	for (const session of state.sessions) {
		if (session.id === own?.sessionId) continue;
		const line = lineOf(session, now, words);
		const ended = Date.parse(session.endsAt) <= now.getTime();
		if (ended) {
			if (session.recordingUrl && session.status === "scheduled") view.recordings.push(line);
			continue;
		}
		if (session.status === "cancelled") continue;
		view.times.push({
			...line,
			// A place is moved only to a session with room: never from a place to a waiting list.
			action:
				line.started || settled
					? null
					: holdsPlace
						? line.full
							? null
							: "change"
						: line.full
							? "waitlist"
							: "register",
		});
	}
	// The person's own session's recording, once there is one.
	if (view.mine?.session.recordingUrl && Date.parse(own?.session?.endsAt ?? "") <= now.getTime()) {
		view.recordings.unshift(view.mine.session);
	}
	return view;
}

/** Whether a form sent to the lesson is about a live session. */
export const isLiveSessionForm = (form: FormData) =>
	String(form.get("do") ?? "").startsWith("live-");

const REFUSALS: Record<string, MessageKey> = {
	SESSION_STARTED: "liveSession.refusedStarted",
	SESSION_CANCELLED: "liveSession.refusedCancelled",
	ENROLLMENT_DROPPED: "liveSession.refusedDropped",
	USER_DEACTIVATED: "liveSession.refusedDeactivated",
	LESSON_NOT_OPEN: "liveSession.refusedNotOpen",
};

/**
 * Registers the person for a session (or for its waiting list, or moves their
 * place there), or cancels their place: null once done, else why not in words.
 */
export async function liveSessionAction(
	enrollmentId: string,
	form: FormData,
	t: Translate,
): Promise<string | null> {
	const sessionId = String(form.get("session") ?? "");
	const task = String(form.get("do"));
	if (!sessionId || (task === "live-cancel" && form.get("confirm") !== "yes")) return null;
	const refused = await changeSessionPlace(
		task === "live-cancel" ? "delete" : "put",
		enrollmentId,
		sessionId,
	);
	if (refused === null) return null;
	return t(
		Object.hasOwn(REFUSALS, refused)
			? (REFUSALS[refused] as MessageKey)
			: "liveSession.refusedOther",
	);
}
