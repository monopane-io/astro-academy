/**
 * Hands-on labs: what a lesson shows of a `lab` activity, with no markup.
 *
 * A lab in `check` mode is a list of steps done in the real product. Each has
 * a "Check my work" button; Monopane asks the project's own backend whether
 * this user has done the step and keeps the answer (seed/lab-check-endpoint.mjs
 * is such a backend). A lab in `embed` mode runs at a lab provider and is
 * shown here in a frame; the project's backend reports it done to Monopane
 * when the provider says so. A lab in `lti` mode opens at a lab provider in a
 * new window, signed in, and the provider sends its score to Monopane. Any other
 * mode is said not to be done here.
 *
 * A lab in `check` mode that makes each person a place to work, has hints or is
 * an exam is done in runs: started, worked in and ended. An exam tells nothing
 * about its steps until it is over, and then only whether the person passed and
 * the areas to work on. Every limit is Monopane's: this page only shows it.
 */
import { httpsFrame } from "./embeds";
import type { MessageKey, Translate } from "./i18n";
import type { LabCheckRun, LabPlace, LabRun, LabStepStanding } from "./monopane";
import { timeText } from "./time-left";

/**
 * The `sandbox` of an embedded lab's frame: what lab providers' own embed
 * codes ask for. Scripts, its own storage and cookies (allow-same-origin: the
 * lab is on the provider's address, never this site's), forms, dialogs,
 * downloads, and new windows (a provider opens its terminal or docs in one).
 * It may not move this page elsewhere (no allow-top-navigation). A provider
 * that needs more says so in its embed code; add it here.
 */
export const LAB_FRAME_SANDBOX = [
	"allow-scripts",
	"allow-same-origin",
	"allow-forms",
	"allow-modals",
	"allow-popups",
	"allow-popups-to-escape-sandbox",
	"allow-downloads",
].join(" ");

/**
 * The `allow` of an embedded lab's frame: copying from and pasting into the
 * lab's terminal, and full screen. Nothing else (no camera, microphone or
 * location).
 */
export const LAB_FRAME_ALLOW = "clipboard-read; clipboard-write; fullscreen";

/** The frame's height when the lab does not give one, in pixels. */
export const LAB_FRAME_HEIGHT = 720;

export interface LabEmbed {
	url: string;
	/** What the page's Content-Security-Policy lets it frame: this origin, no more. */
	origin: string;
	height: number;
}

type Config = Record<string, unknown>;

/** Whether a lab is shown from a lab provider rather than checked step by step. */
export function isEmbeddedLab(config: Config | undefined): boolean {
	return config?.mode === "embed";
}

/** Whether a lab opens at a lab provider in a new window, signed in there. */
export function opensAtProvider(config: Config | undefined): boolean {
	return config?.mode === "lti";
}

/** Whether a lab is of a kind this copy of the site cannot show: an `ai` lab, or one added to Monopane since. */
export function isUnknownLab(config: Config | undefined): boolean {
	return !isEmbeddedLab(config) && !opensAtProvider(config) && config?.mode !== "check";
}

/** An embedded lab's frame, or null unless its address is an https one. */
export function labEmbed(config: Config | undefined): LabEmbed | null {
	if (!isEmbeddedLab(config)) return null;
	return httpsFrame(config?.embedUrl, config?.height, LAB_FRAME_HEIGHT);
}

export interface LabStepSource {
	id: string;
	title: string;
	/** What to do, as Markdown. */
	instructions: string;
	hintCount: number;
}

/** A lab's steps as its config lists them, in order. */
export function labSteps(config: Config | undefined): LabStepSource[] {
	const steps = Array.isArray(config?.steps) ? config.steps : [];
	return steps.flatMap((step: unknown) => {
		const item = (step ?? {}) as Record<string, unknown>;
		if (typeof item.id !== "string" || typeof item.title !== "string") return [];
		return [
			{
				id: item.id,
				title: item.title,
				instructions: typeof item.instructions === "string" ? item.instructions : "",
				// The admin area's preview reads the hints themselves.
				hintCount: Array.isArray(item.hints) ? item.hints.length : Number(item.hintCount ?? 0),
			},
		];
	});
}

export type StepStatus = LabStepStanding["status"];

const STEP_LABELS: Record<StepStatus, MessageKey> = {
	not_checked: "labs.notChecked",
	passed: "labs.passed",
	failed: "labs.notPassedYet",
	error: "labs.couldNotCheck",
};

/** A step's state in words, as its badge shows it. */
export function stepLabel(standing: LabStepStanding | undefined, t: Translate): string {
	if (standing?.error === "broken") return t("labRun.brokenLabel");
	return t(STEP_LABELS[standing?.status ?? "not_checked"]);
}

/** What to say under a step: the check's own message, or why there is none. */
export function stepMessage(
	standing: LabStepStanding | undefined,
	t: Translate,
	canReset = false,
): string | null {
	if (!standing) return null;
	if (standing.error === "broken") {
		const back = canReset ? t("labRun.brokenStartOver") : null;
		return [standing.message ?? t("labRun.broken"), back].filter(Boolean).join(" ");
	}
	if (standing.status === "error") return t("labs.checkFailed");
	return standing.message;
}

/** Why pressing "Check my work" did not check anything, in words for the user. */
export function checkProblemText(run: Exclude<LabCheckRun, { ran: true }>, t: Translate): string {
	if (run.problem === "wait") return t("labs.checkedALot", { count: run.retryAfter ?? 60 });
	if (run.problem === "locked") return t("labs.finishStepBefore");
	return t("labs.cannotCheck");
}

/** Whether a lab is done in runs, rather than by checking its steps alone. */
export function doneInRuns(config: Config | undefined, place: LabPlace | null): boolean {
	return Boolean(
		config?.exam ||
			config?.environmentUrl ||
			place?.hasEnvironment ||
			labSteps(config).some((step) => step.hintCount > 0),
	);
}

/** A run as the page shows it. */
export interface LabRunView {
	exam: boolean;
	/** `start`: none is open. `preparing` and `checking`: the page looks again by itself. */
	phase: "start" | "preparing" | "ready" | "checking";
	runId: string | null;
	/** What became of the last run, when there is something to say. */
	outcome: { tone: "success" | "error" | "info"; text: string; areas: string[] } | null;
	/** What to know before starting, a sentence each. */
	facts: string[];
	/** The words of the button that starts one; null when none can be started. */
	start: string | null;
	url: string | null;
	values: { name: string; value: string }[];
	/** When the run ends by itself, and how long until then. */
	endsAt: string | null;
	secondsLeft: number | null;
	canReset: boolean;
	/** What was just asked for and did not happen. */
	problem: string | null;
}

function outcomeOf(run: LabRun | null, isExam: boolean, t: Translate): LabRunView["outcome"] {
	const say = (tone: "success" | "error" | "info", key: MessageKey, areas: string[] = []) => ({
		tone,
		text: t(key),
		areas,
	});
	// Practice from before the lab became an exam says nothing about the exam.
	if (!run || isExam !== (run.mode === "exam")) return null;
	if (run.state === "could_not_start") {
		return say("error", isExam ? "labRun.examCouldNotStart" : "labRun.couldNotStart");
	}
	if (run.state !== "ended") return null;
	if (run.attemptBack === "could_not_check") return say("info", "labRun.notChecked");
	if (run.attemptBack === "given_back") return say("info", "labRun.givenBack");
	if (run.attemptBack) return null;
	if (run.result) {
		return run.result.passed
			? say("success", "labRun.examPassed")
			: say("info", "labRun.examFailed", run.result.areas);
	}
	if (run.endReason === "time_up") return say("info", "labRun.timeUp");
	return run.endReason === "abandoned" ? say("info", "labRun.abandoned") : null;
}

/**
 * A lab's run for its page. `place` is null in a preview, where nobody has
 * started; `closed`: the course is over, and no run is started in it.
 */
export function labRunView(
	config: Config | undefined,
	place: LabPlace | null,
	words: { t: Translate; lang: string },
	{ problem = null, closed = false }: { problem?: string | null; closed?: boolean } = {},
	now = Date.now(),
): LabRunView {
	const { t, lang } = words;
	const run = place?.run ?? null;
	const own = (config?.exam ?? null) as { timeLimitMinutes?: number; maxAttempts?: number } | null;
	const standing = place
		? place.exam
		: own && {
				minutes: own.timeLimitMinutes ?? 0,
				maxAttempts: own.maxAttempts ?? null,
				attemptsUsed: 0,
				retryAt: null,
				passed: false,
			};
	const hasPlace = place?.hasEnvironment ?? Boolean(config?.environmentUrl);
	const open = run && run.state !== "ended" && run.state !== "could_not_start" ? run : null;
	// An attempt under way goes on as the exam it was started as.
	const exam = open ? open.mode === "exam" : standing !== null;
	const until = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - now) / 1000));
	const view = {
		exam,
		phase: "start",
		runId: null,
		outcome: null,
		facts: [],
		start: null,
		url: null,
		values: [],
		endsAt: null,
		secondsLeft: null,
		canReset: false,
		problem,
	} satisfies LabRunView as LabRunView;
	if (open) {
		return {
			...view,
			phase: open.state as "preparing" | "ready" | "checking",
			runId: open.id,
			url: open.url,
			values: open.values,
			endsAt: open.endsAt,
			secondsLeft: open.state === "ready" && open.endsAt ? until(open.endsAt) : null,
			canReset: !exam && open.state === "ready" && open.hasEnvironment,
			problem: problem ?? (open.state === "ready" && open.error ? t("labRun.resetFailed") : null),
		};
	}
	view.outcome = outcomeOf(run, exam, t);
	if (closed) return view;
	if (!standing) {
		if (hasPlace) view.facts.push(t("labRun.place"));
		view.start = t(run ? "labRun.startAgain" : "labRun.start");
		return view;
	}
	const { minutes, maxAttempts, attemptsUsed, retryAt, passed } = standing;
	if (passed) return view;
	if (maxAttempts !== null && attemptsUsed >= maxAttempts) {
		view.facts.push(t("labRun.noAttempts", { count: maxAttempts }));
		return view;
	}
	if (retryAt && until(retryAt) > 0) {
		view.facts.push(t("labRun.wait", { time: timeText(until(retryAt), lang) }));
		return view;
	}
	view.facts.push(
		t(hasPlace ? "labRun.examTimeInPlace" : "labRun.examTime", {
			time: timeText(minutes * 60, lang),
		}),
		t("labRun.examRules"),
	);
	if (maxAttempts !== null) {
		view.facts.push(t("labRun.examAttempt", { attempt: attemptsUsed + 1, max: maxAttempts }));
	}
	view.start = t(attemptsUsed > 0 ? "labRun.startExamAgain" : "labRun.startExam");
	return view;
}
