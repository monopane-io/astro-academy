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
 */
import { httpsFrame } from "./embeds";
import type { MessageKey, Translate } from "./i18n";
import type { LabCheckRun, LabStepStanding } from "./monopane";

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
export function stepLabel(status: StepStatus, t: Translate): string {
	return t(STEP_LABELS[status]);
}

/** What to say under a step: the check's own message, or why there is none. */
export function stepMessage(standing: LabStepStanding | undefined, t: Translate): string | null {
	if (!standing) return null;
	if (standing.status === "error") return t("labs.checkFailed");
	return standing.message;
}

/** Why pressing "Check my work" did not check anything, in words for the user. */
export function checkProblemText(run: Exclude<LabCheckRun, { ran: true }>, t: Translate): string {
	if (run.problem === "wait") return t("labs.checkedALot", { count: run.retryAfter ?? 60 });
	if (run.problem === "locked") return t("labs.finishStepBefore");
	return t("labs.cannotCheck");
}
