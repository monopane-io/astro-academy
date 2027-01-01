/**
 * Work someone watches and signs: what a lesson shows of an `observation`
 * activity and what its form does, and the assessor's page, which the link in
 * their email opens (`/sign-off/<token>`). The link is in that email and
 * nowhere on this site. Everything an assessor or the person wrote is plain
 * text, and nothing here says that anyone checked who the assessor is.
 */
import type { APIContext } from "astro";
import { longDate } from "./format";
import type { MessageKey, Words } from "./i18n";
import {
	type Observation,
	type Observations,
	type SignOffBody,
	type SignOffRequest,
	askAssessor,
	readSignOff,
	sendSignOff,
	withdrawObservation,
} from "./monopane";
import { renderText } from "./text";

const text = (value: FormDataEntryValue | null) => (typeof value === "string" ? value.trim() : "");

// --- On the lesson ------------------------------------------------------------

export interface ObservationEntry {
	id: string;
	status: Observation["status"];
	/** Its state in words: "Asked", "Passed", "Ended without an answer" ... */
	state: string;
	/** "You asked Sam on 6 December 2026. The link works until 20 December 2026." */
	line: string;
	/** Once signed: passed or not, each criterion's level and reason, the note, who signed and where. */
	result: {
		passed: boolean;
		criteria: { label: string; level: string; reason: string | null }[];
		note: string;
		signed: string;
	} | null;
}

const STATES: Record<Observation["status"], MessageKey> = {
	asked: "watched.asked",
	signed: "watched.passed",
	ended: "watched.ended",
	withdrawn: "watched.withdrawn",
};

/** A level in words: its own name, or met or not met. */
function levelName(levels: { label: string }[] | undefined, level: number, t: Words["t"]) {
	return levels?.[level]?.label ?? t(level > 0 ? "watched.met" : "watched.notMet");
}

export function observationEntry(item: Observation, { t, lang }: Words): ObservationEntry {
	const { result, signOff } = item;
	const name = item.assessor.name ?? t("watched.someone");
	const date = longDate(item.createdAt, lang);
	return {
		id: item.id,
		status: item.status,
		state: t(result && !result.passed ? "watched.notPassed" : STATES[item.status]),
		line:
			item.status === "asked"
				? t("watched.askedLine", { name, date, until: longDate(item.expiresAt, lang) })
				: t("watched.askedOn", { name, date }),
		result:
			result && signOff
				? {
						passed: result.passed,
						criteria: item.scoringGuide.criteria.flatMap((criterion) => {
							const given = result.dimensions.find(({ id }) => id === criterion.id);
							if (!given) return [];
							return {
								label: criterion.label,
								level: levelName(criterion.levels, given.level, t),
								reason: given.rationale ?? null,
							};
						}),
						note: result.note ?? "",
						signed: t("watched.signedLine", {
							name: signOff.signedName ?? name,
							date: longDate(signOff.observedOn, lang),
							place: signOff.place,
						}),
					}
				: null,
	};
}

export interface ObservationProblem {
	activityId: string;
	text: string;
}

const REFUSALS: Record<string, MessageKey> = {
	ALREADY_ASKED: "watched.alreadyAsked",
	ASKED_TOO_OFTEN: "watched.tooOften",
	ALREADY_PASSED: "watched.alreadyPassed",
	NOT_OPEN: "watched.notOpen",
	VALIDATION_ERROR: "watched.choose",
};

/** Asks an assessor, or takes a request back: null once done, or why not. */
export async function observationFromForm(
	enrollmentId: string,
	activityId: string,
	form: FormData,
	{ t }: Words,
): Promise<ObservationProblem | null> {
	const withdraw = text(form.get("withdraw"));
	const assessor = text(form.get("assessor"));
	const refusal = withdraw
		? await withdrawObservation(enrollmentId, withdraw)
		: assessor
			? await askAssessor(enrollmentId, activityId, assessor)
			: "VALIDATION_ERROR";
	if (refusal === null) return null;
	return { activityId, text: t(REFUSALS[refusal] ?? "watched.unavailable") };
}

/**
 * What the lesson shows of the requests: the latest, the ones before it, and
 * whom to ask next. `done` is the progress's word: a pass from before the
 * training was due again is an earlier one, and the work is asked for anew.
 */
export function observationStanding(
	read: Observations | undefined,
	words: Words,
	done: boolean | undefined,
) {
	const entries = (read?.data ?? []).map((item) => observationEntry(item, words));
	const latest = !done && entries[0]?.result?.passed ? null : (entries[0] ?? null);
	const closed = done || latest?.status === "asked";
	return {
		latest,
		earlier: latest ? entries.slice(1) : entries,
		assessors: closed ? [] : (read?.assessors ?? []),
		/** There is someone to ask, or a form to ask with. */
		open: read !== undefined && !closed,
	};
}

// --- The assessor's page --------------------------------------------------------

export interface SignOffCriterion {
	label: string;
	/** What it means, and the note for whoever scores. */
	hint: string | null;
	/** The field's name: `level-0`. */
	name: string;
	reasonName: string;
	options: { value: string; label: string; hint?: string; lang?: string }[];
	level: string;
	reason: string;
}

export interface SignOffForm {
	state: "open";
	title: string;
	work: string;
	/** The course's language when it is not the page's. */
	lang: string | null;
	html: string;
	criteria: SignOffCriterion[];
	/** What is kept once it is signed, and how they are known. */
	record: string;
	typed: { note: string; observedOn: string; place: string; signedName: string };
	/** Why it was not signed just now. */
	problem: string | null;
}

/** The link cannot be signed with: used, ended, or opened by the person whose work it is. */
export interface SignOffOver {
	state: "signed" | "ended" | "own" | "unavailable";
	title: string;
	text: string;
}

const OVER = {
	signed: { title: "signOff.signed", text: "signOff.signedText", status: 200 },
	ended: { title: "signOff.ended", text: "signOff.endedText", status: 410 },
	own: { title: "signOff.own", text: "signOff.ownText", status: 403 },
	unavailable: { title: "signOff.unavailable", text: "signOff.unavailableText", status: 503 },
} as const satisfies Record<string, { title: MessageKey; text: MessageKey; status: number }>;

const OVER_OF: Record<string, keyof typeof OVER> = {
	ALREADY_SIGNED: "signed",
	SIGN_OFF_ENDED: "ended",
	OWN_WORK: "own",
};

/** In place of a level: the work did not show it. */
export const CANNOT_JUDGE = "cannot";

export function signOffForm(
	asked: SignOffRequest,
	form: FormData | null,
	problem: string | null,
	{ t, lang }: Words,
	siteName: string,
	now = new Date(),
): SignOffForm {
	const typed = (name: string) => text(form?.get(name) ?? null);
	return {
		state: "open",
		title: t("signOff.title", { person: asked.person }),
		work: t("signOff.work", { activity: asked.activity, course: asked.course }),
		lang: asked.language && asked.language !== lang ? asked.language : null,
		html: renderText(asked.instructions, t),
		criteria: asked.scoringGuide.criteria.map((criterion, index) => ({
			label: criterion.label,
			hint: [criterion.description, criterion.graderNote].filter(Boolean).join("\n") || null,
			name: `level-${index}`,
			reasonName: `reason-${index}`,
			options: [
				...(
					criterion.levels ?? [
						{ label: t("watched.notMet"), lang },
						{ label: t("watched.met"), lang },
					]
				).map((level, place) => ({
					value: String(place),
					label: level.label,
					hint: "description" in level ? level.description : undefined,
					lang: "lang" in level ? level.lang : undefined,
				})),
				{ value: CANNOT_JUDGE, label: t("signOff.cannotJudge"), lang },
			],
			level: typed(`level-${index}`),
			reason: typed(`reason-${index}`),
		})),
		record: t(asked.knownBy === "signed_in" ? "signOff.recordSignedIn" : "signOff.recordLink", {
			site: siteName,
		}),
		typed: {
			note: typed("note"),
			observedOn: typed("observedOn") || now.toISOString().slice(0, 10),
			place: typed("place"),
			signedName: typed("signedName"),
		},
		problem,
	};
}

/** What the form holds, as Monopane takes it; null when a criterion has no answer. */
export function signOffBody(asked: SignOffRequest, form: FormData): SignOffBody | null {
	const criteria: SignOffBody["criteria"] = [];
	for (const [index, { id }] of asked.scoringGuide.criteria.entries()) {
		const level = text(form.get(`level-${index}`));
		const reason = text(form.get(`reason-${index}`));
		if (!/^(\d|cannot)$/.test(level)) return null;
		criteria.push({
			id,
			...(level === CANNOT_JUDGE ? { cannotJudge: true as const } : { level: Number(level) }),
			...(reason ? { reason } : {}),
		});
	}
	const [note, observedOn, place, signedName] = ["note", "observedOn", "place", "signedName"].map(
		(name) => text(form.get(name)),
	) as [string, string, string, string];
	if (!note || !observedOn || !place || !signedName) return null;
	return { criteria, note, observedOn, place, signedName };
}

/**
 * `/sign-off/<token>`. A GET records nothing: a mail scanner opens links. A
 * POST signs; sent by the page's script (`Accept: application/json`) it is
 * answered with what became of it, so that what was entered can stay on the
 * phone until it has arrived.
 */
export async function signOffPage(
	context: Pick<APIContext, "request" | "params" | "locals">,
): Promise<
	{ response: Response } | { response?: undefined; status: number; data: SignOffForm | SignOffOver }
> {
	const { request, locals } = context;
	const token = context.params.token ?? "";
	const scripted = request.headers.get("Accept") === "application/json";
	const over = (state: keyof typeof OVER) => {
		const { title, text, status } = OVER[state];
		if (scripted) return { response: Response.json({ state }, { status }) };
		return { status, data: { state, title: locals.t(title), text: locals.t(text) } };
	};
	const form = request.method === "POST" ? await request.formData() : null;
	const asked = await readSignOff(token);
	// A sign-off that arrived, its answer lost on the way, is sent again: it is signed already.
	if (typeof asked === "string") return over(OVER_OF[asked] ?? "unavailable");
	let problem: string | null = null;
	if (form) {
		const body = signOffBody(asked, form);
		const refusal = body ? await sendSignOff(token, body) : "INCOMPLETE";
		if (refusal === null) return over("signed");
		const ended = OVER_OF[refusal];
		if (ended) return over(ended);
		if (refusal === "CANNOT_JUDGE") problem = locals.t("signOff.notJudged");
		else if (refusal === "INCOMPLETE" || refusal === "VALIDATION_ERROR") {
			problem = locals.t("signOff.incomplete");
		} else if (scripted) return over("unavailable");
		else problem = locals.t("signOff.notSent");
		if (scripted) {
			return { response: Response.json({ state: "refused", text: problem }, { status: 422 }) };
		}
	}
	return {
		status: problem ? 422 : 200,
		data: signOffForm(asked, form, problem, locals, locals.config.siteName),
	};
}
