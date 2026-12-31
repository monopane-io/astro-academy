import { AGENT_PAGE } from "./agent";
import { type Playbook, approvePlaybook, playbookOf, savePlaybook } from "./monopane";

/**
 * The playbook a person takes from a course (#1400): how they will do the
 * work, in their own words, for their AI agent. They write it, see what does
 * not match the course, approve it and download it here; their agent never
 * writes or approves it.
 */
export interface PlaybookView {
	/** Whether there is a box: not once the course gives none, though an approved one stays. */
	writes: boolean;
	/** What is in the box: what they typed, saved, or said in the exercises. */
	text: string;
	limits: string | null;
	findings: { kind: string; must: boolean; quote: string; course: string | null; why: string }[];
	/** Checked as it is, with nothing left that must change: the `updatedAt` to approve. */
	ready: string | null;
	/** Written after it was approved, so what is approved is not what is in the box. */
	pending: boolean;
	approvedAt: string | null;
	courseChanged: boolean;
	agentHref: string;
	error: string | null;
	done: string | null;
}

const KINDS = {
	disagrees: "playbook.disagrees",
	planted_mistake: "playbook.plantedMistake",
	not_allowed: "playbook.notAllowed",
} as const;

/** Refusals after the words were kept; any other kept nothing. */
const PROBLEMS = {
	TOO_MANY_CHECKS: "playbook.tooMany",
	PLAYBOOK_NOT_READY: "playbook.stillToChange",
	MODEL_UNAVAILABLE: "playbook.notChecked",
	AI_NOT_CONFIGURED: "playbook.notChecked",
	AI_BUDGET_REACHED: "playbook.notChecked",
	PLAYBOOK_NOT_CHECKED: "playbook.checkAgain",
	EMPTY: "playbook.empty",
} as const;

/** The page's data; null when the course gives none, or not yet. A form's answer is `redirect`. */
export async function playbookView(
	locals: App.Locals,
	enrollmentId: string,
	form: FormData | null,
	doneParam: string | null,
): Promise<PlaybookView | "saved" | "approved" | null> {
	const { t } = locals;
	let error: string | null = null;
	let typed: string | null = null;
	if (form) {
		// A browser sends a textarea's lines with \r\n; the API keeps what it is sent.
		typed = String(form.get("body") ?? "")
			.replace(/\r\n/g, "\n")
			.trim();
		const now = await playbookOf(enrollmentId);
		// Only what was checked can be approved: words changed since are checked first.
		const approving = form.get("do") === "approve" && now.body === typed && now.updatedAt;
		const problem = !typed
			? "EMPTY"
			: approving
				? await approvePlaybook(enrollmentId, approving)
				: await savePlaybook(enrollmentId, typed);
		if (!problem) return approving ? "approved" : "saved";
		error = t(PROBLEMS[problem as keyof typeof PROBLEMS] ?? "playbook.notSaved");
	}
	const playbook: Playbook = await playbookOf(enrollmentId);
	const open = playbook.state === "open";
	if (!open && !playbook.approvedAt && typed === null) return null;
	const findings = (playbook.findings ?? []).map((finding) => ({
		...finding,
		must: finding.kind !== "disagrees",
		kind: t(KINDS[finding.kind]),
	}));
	const same = typed === null || typed === playbook.body;
	return {
		// What was typed stays in the page, also when it is refused for good.
		writes: open || typed !== null,
		text: typed ?? playbook.body ?? playbook.starter ?? "",
		limits: playbook.limits,
		findings: same ? findings : [],
		ready:
			open &&
			same &&
			playbook.findings &&
			// Also the same words again, once the course has changed under them.
			(playbook.body !== playbook.approvedBody || playbook.courseChanged) &&
			!findings.some((finding) => finding.must)
				? playbook.updatedAt
				: null,
		pending: open && playbook.approvedAt !== null && playbook.body !== playbook.approvedBody,
		approvedAt: playbook.approvedAt,
		courseChanged: playbook.courseChanged,
		agentHref: AGENT_PAGE,
		error,
		done:
			doneParam === "approved"
				? t("playbook.approvedDone")
				: doneParam === "saved" && playbook.findings?.length === 0
					? t("playbook.nothingFound")
					: null,
	};
}
