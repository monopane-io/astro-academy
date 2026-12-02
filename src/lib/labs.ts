/**
 * Hands-on labs: what a lesson shows of a `lab` activity, with no markup.
 *
 * A lab in `check` mode is a list of steps done in the real product. Each has
 * a "Check my work" button; Monopane asks the project's own backend whether
 * this user has done the step and keeps the answer (seed/lab-check-endpoint.mjs
 * is such a backend). A lab in `embed` mode runs at a lab provider and is
 * shown here in a frame; the project's backend reports it done to Monopane
 * when the provider says so.
 */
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

/** An embedded lab's frame, or null unless its address is an https one. */
export function labEmbed(config: Config | undefined): LabEmbed | null {
	if (!isEmbeddedLab(config) || typeof config?.embedUrl !== "string") return null;
	let url: URL;
	try {
		url = new URL(config.embedUrl);
	} catch {
		return null;
	}
	if (url.protocol !== "https:") return null;
	const height =
		typeof config.height === "number" && Number.isFinite(config.height)
			? Math.round(Math.min(2000, Math.max(200, config.height)))
			: LAB_FRAME_HEIGHT;
	return { url: url.toString(), origin: url.origin, height };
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

/** A step's state in words, as its badge shows it. */
export const STEP_LABELS: Record<StepStatus, string> = {
	not_checked: "Not checked",
	passed: "Passed",
	failed: "Not passed yet",
	error: "Could not check",
};

/** What to say under a step: the check's own message, or why there is none. */
export function stepMessage(standing: LabStepStanding | undefined): string | null {
	if (!standing) return null;
	if (standing.status === "error") {
		return "Your work could not be checked just now. Try again in a moment.";
	}
	return standing.message;
}

/** Why pressing "Check my work" did not check anything, in words for the user. */
export function checkProblemText(run: Exclude<LabCheckRun, { ran: true }>): string {
	if (run.problem === "wait") {
		const seconds = run.retryAfter ?? 60;
		return `That step was checked a lot just now. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
	}
	if (run.problem === "locked") return "Finish the step before this one first.";
	return "This lab cannot be checked right now. Try again later.";
}
