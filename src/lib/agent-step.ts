import { AGENT_PAGE } from "./agent";
import {
	type AgentExercise,
	type EnrollmentWithProgress,
	agentExercises,
	playbookOf,
} from "./monopane";

/**
 * "Learn with your agent" (#1400) as a person sees it: a course's exercises,
 * which they do with the AI agent they already use, over the connector. On the
 * course's page how far they are; beside a lesson, that lesson's exercises.
 * Nothing here is needed to finish the course.
 */
export interface AgentStep {
	/** Of the whole course. */
	done: number;
	total: number;
	/** They can write a playbook, or have one: also once the course has no exercises any more. */
	playbook: boolean;
	/** Where to connect an agent, until the first exercise is done with one. */
	connectHref: string | null;
	exercises: AgentStepExercise[];
}

export interface AgentStepExercise {
	id: string;
	kind: string;
	state: AgentExercise["state"];
	task: string | null;
	/** What to say to the agent to begin. */
	say: string;
	/** What the person wrote, a paragraph for each part. */
	wrote: string[];
	goodAnswer: string[];
}

const KINDS = {
	explain: "agentStep.explain",
	catch_mistake: "agentStep.catchMistake",
	playbook: "agentStep.playbook",
} as const;

/** Whether the person can write a playbook now, or has one they approved. */
export async function givesPlaybook(
	locals: App.Locals,
	enrollment: EnrollmentWithProgress,
): Promise<boolean> {
	if (!enrollment.agentExercises || !locals.settings.features.userConnector) return false;
	return playbookOf(enrollment.id).then(
		({ state, approvedAt }) => state === "open" || approvedAt !== null,
		() => false,
	);
}

/** Null while the course has no exercises for the person, or the site lets nobody connect an agent. */
export async function agentStep(
	locals: App.Locals,
	enrollment: EnrollmentWithProgress,
	course: { title: string },
	lessonId?: string,
): Promise<AgentStep | null> {
	if (!enrollment.agentExercises || !locals.settings.features.userConnector) return null;
	const [all, playbook] = await Promise.all([
		agentExercises(enrollment.id).catch(() => []),
		lessonId ? false : givesPlaybook(locals, enrollment),
	]);
	const here = all.filter((exercise) => !lessonId || exercise.lessonId === lessonId);
	if (here.length === 0 && !playbook) return null;
	const done = all.filter((exercise) => exercise.state === "done").length;
	return {
		done,
		total: all.length,
		playbook,
		connectHref: done === 0 && all.length > 0 ? AGENT_PAGE : null,
		exercises: here.map((exercise) => ({
			id: exercise.id,
			kind: locals.t(KINDS[exercise.kind]),
			state: exercise.state,
			task: exercise.task,
			say: locals.t("agentStep.say", { objective: exercise.objective, course: course.title }),
			wrote: exercise.answer
				? [exercise.answer.answer, exercise.answer.why, exercise.answer.correction].filter(
						(words) => words !== null,
					)
				: [],
			goodAnswer: [...(exercise.goodAnswer ?? []), exercise.correction].filter(
				(words) => words !== null,
			),
		})),
	};
}
