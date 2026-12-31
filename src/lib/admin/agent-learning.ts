/**
 * A course's "Learn with your agent" tab: the exercises a person does with
 * the agent they already use. Monopane's AI drafts them or the author writes
 * them; the author changes, tries and approves them, and only then do
 * people get them.
 */
import type { PageContext, PageResult } from "../pages";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { type AdminApi, AdminRequestFailed, FieldRefused, usersById } from "./api";
import { type ApiCourse, type CourseHead, courseHead } from "./content";
import {
	type AdminPage,
	doneMessage,
	found,
	go,
	handle,
	longDate,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { findPerson } from "./training";

type Kind = "explain" | "catch_mistake" | "playbook";

interface ApiExercise {
	id?: string;
	objective: string;
	lessonId: string | null;
	fits: boolean;
	why: string;
	kind: Kind | null;
	task: string;
	workedCase: string | null;
	goodAnswer: string[];
	mistake: string | null;
	correction: string | null;
	lessonVersion?: string | null;
	lessonChanged?: boolean;
}

interface ApiAgentLearning {
	enabled: boolean;
	stoppedBy: "required_training" | "acknowledgement" | null;
	live: boolean;
	draft: {
		advice: { recommended: boolean; why: string } | null;
		exercises: ApiExercise[];
	} | null;
	approvedAt: string | null;
	changed: boolean;
	playbook: boolean;
	playbookLimits: string | null;
	trialUserId: string | null;
	use: { connected: number; exercisesDone: number; playbooks: number };
	updatedAt: string | null;
}

export const EXERCISE_KINDS: { value: Kind; label: string; hint: string }[] = [
	{
		value: "explain",
		label: "Explain it",
		hint: "The person explains the idea, and their agent asks and challenges, one question at a time.",
	},
	{
		value: "catch_mistake",
		label: "Catch the mistake",
		hint: "The agent shows a worked case with a mistake in it. The person finds it, says why and corrects it.",
	},
	{
		value: "playbook",
		label: "Write the playbook",
		hint: "The person writes how the work is done, and their agent tries a new case by following it.",
	},
];

/** One exercise as its form has it. */
export interface ExerciseForm {
	/** "new" for the empty one. */
	id: string;
	title: string;
	/** "Explain it", or that it does not fit. */
	about: string;
	lessonChanged: boolean;
	/** The form was refused: it is drawn open. */
	open: boolean;
	values: Record<
		| "objective"
		| "lessonId"
		| "why"
		| "kind"
		| "task"
		| "workedCase"
		| "goodAnswer"
		| "mistake"
		| "correction",
		string
	> & { fits: boolean };
}

export interface AgentLearningData extends AdminPage {
	course: CourseHead;
	enabled: boolean;
	/** The site lets nobody connect an agent, so nobody could do an exercise. */
	connectorOff: boolean;
	/** Why nobody can learn it with an agent, and what suits it instead. */
	stopped: string | null;
	/** What people have now, in a sentence. */
	state: string;
	/** The course as a whole, as our AI sees it; null for a plan written by hand. */
	advice: { recommended: boolean; why: string } | null;
	hasObjectives: boolean;
	/** One objective a line: what was suggested just now, to change and save. */
	suggested: string | null;
	exercises: ExerciseForm[];
	/** The empty form, to add one. */
	fresh: ExerciseForm;
	lessons: { value: string; label: string }[];
	/** Whether the draft says something people do not have yet. */
	toApprove: boolean;
	/** Said while there is nothing to approve. */
	approval: string;
	/** The draft these forms were filled from: sent back, so nobody's change is lost. */
	updatedAt: string;
	playbook: boolean;
	playbookLimits: string;
	/** Who tries the draft: their name. */
	trial: string | null;
	approvedOnce: boolean;
	use: { name: string; value: string }[];
}

const STOPPED = {
	required_training: "This course is required training, which people do themselves",
	acknowledgement: "This course has an acknowledgement, which people make themselves",
};

const lines = (value: string) =>
	value
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter(Boolean);

function exerciseForm(exercise: ApiExercise, typed?: Record<string, string>): ExerciseForm {
	const kind = EXERCISE_KINDS.find(({ value }) => value === exercise.kind);
	return {
		id: exercise.id ?? "new",
		title: exercise.objective,
		about: exercise.fits ? (kind?.label ?? "") : "Does not fit",
		lessonChanged: exercise.lessonChanged ?? false,
		open: typed !== undefined,
		values: {
			objective: exercise.objective,
			lessonId: exercise.lessonId ?? "",
			why: exercise.why,
			kind: exercise.kind ?? "explain",
			task: exercise.task,
			workedCase: exercise.workedCase ?? "",
			goodAnswer: exercise.goodAnswer.join("\n"),
			mistake: exercise.mistake ?? "",
			correction: exercise.correction ?? "",
			...typed,
			fits: typed ? typed.fits === "yes" : exercise.fits,
		},
	};
}

const EMPTY: ApiExercise = {
	objective: "",
	lessonId: null,
	fits: true,
	why: "",
	kind: "explain",
	task: "",
	workedCase: null,
	goodAnswer: [],
	mistake: null,
	correction: null,
};

function exerciseFrom(form: FormData): ApiExercise {
	const kind = text(form, "kind") as Kind;
	const catches = kind === "catch_mistake";
	const objective = text(form, "objective");
	if (!objective) throw new FieldRefused("objective", "Say what the person can do after it.");
	return {
		objective,
		lessonId: text(form, "lessonId") || null,
		fits: form.get("fits") === "yes",
		why: text(form, "why"),
		kind,
		task: text(form, "task"),
		workedCase: kind === "explain" ? null : text(form, "workedCase") || null,
		goodAnswer: lines(text(form, "goodAnswer")),
		mistake: catches ? text(form, "mistake") || null : null,
		correction: catches ? text(form, "correction") || null : null,
	};
}

/** What a form asks for: the redirect, or the objectives it had suggested. */
async function act(
	context: PageContext,
	api: AdminApi,
	courseId: string,
	form: FormData,
): Promise<Response | { suggested: string }> {
	const course = `/courses/${encodeURIComponent(courseId)}`;
	const path = `${course}/agent-learning`;
	const here = `/admin/courses/${courseId}/agent`;
	const read = text(form, "updatedAt") || undefined;
	const change = (body: Record<string, unknown>) =>
		api.send("PATCH", path, { ...body, expectedUpdatedAt: read });
	switch (text(form, "do")) {
		case "switch": {
			const enabled = form.get("enabled") === "yes";
			await api.send("PATCH", path, { enabled });
			return go(context, here, enabled ? "Switched on" : "Switched off");
		}
		case "suggest-objectives": {
			const { objectives } = await api.send<{ objectives: string[] }>(
				"POST",
				`${course}/suggested-objectives`,
			);
			return { suggested: objectives.join("\n") };
		}
		case "save-objectives":
			await api.send("PATCH", course, { objectives: lines(text(form, "objectives")) });
			return go(context, here, "Objectives saved", "exercises");
		case "draft":
			await api.send("POST", `${path}/draft`);
			return go(
				context,
				here,
				"Exercises drafted. Nobody has them until you approve them",
				"exercises",
			);
		case "playbook":
			await change({
				playbook: form.get("playbook") === "yes",
				playbookLimits: text(form, "playbookLimits") || null,
			});
			return go(context, here, "Playbook saved", "playbook");
		case "try": {
			const name = text(form, "person");
			const person = name ? await findPerson(api, name) : null;
			if (name && !person)
				throw new FieldRefused("person", `No user has the address or reference ${name}.`);
			await change({ trialUserId: person?.id ?? null });
			return go(
				context,
				here,
				person ? "They have the draft now" : "Nobody tries the draft now",
				"try",
			);
		}
		case "approve":
			await api.send("POST", `${path}/approve`, { updatedAt: read });
			return go(context, here, "Approved: these are the exercises people have", "exercises");
		default: {
			const id = text(form, "id");
			const removing = text(form, "do") === "remove-exercise";
			const exercise = removing ? null : exerciseFrom(form);
			const { draft } = await api.get<ApiAgentLearning>(path);
			const exercises = (draft?.exercises ?? []).flatMap(({ lessonChanged: _, ...one }) =>
				one.id !== id ? [one] : exercise ? [{ ...exercise, id }] : [],
			);
			if (exercise && id === "new") exercises.push(exercise);
			await change({ exercises });
			return go(context, here, removing ? "Exercise removed" : "Exercise saved", "exercises");
		}
	}
}

export function agentLearningPage(context: PageContext): Promise<PageResult<AgentLearningData>> {
	return signedIn(context, async (api, session) => {
		const courseId = context.params.courseId ?? "";
		const path = `/courses/${encodeURIComponent(courseId)}`;
		let suggested: string | null = null;
		const result = await handle(context, async (form) => {
			try {
				const done = await act(context, api, courseId, form);
				if (done instanceof Response) return done;
				suggested = done.suggested;
				return {};
			} catch (failure) {
				if (failure instanceof AdminRequestFailed && failure.code === "AI_BUDGET_REACHED") {
					throw new AdminRequestFailed(
						409,
						`This uses AI, which is off for this site or has used this month's budget. ${WHO_SETS_AI_BUDGET}`,
					);
				}
				throw failure;
			}
		});
		if (result instanceof Response) return result;
		const [course, learning, lessons] = await Promise.all([
			found(context, api.get<ApiCourse>(path)),
			found(context, api.get<ApiAgentLearning>(`${path}/agent-learning`)),
			api.all<{ id: string; title: string; position: number; status: string }>(`${path}/lessons`),
		]);
		if (course instanceof Response) return course;
		if (learning instanceof Response) return learning;
		const trial = learning.trialUserId
			? (
					await usersById<{ id: string; displayName: string | null; email: string | null }>(api, [
						learning.trialUserId,
					])
				).get(learning.trialUserId)
			: undefined;
		const typed = result.typed?.do === "save-exercise" ? result.typed : undefined;
		const typedFor = (id: string) => (typed?.id === id ? typed : undefined);
		const drafted = learning.draft?.exercises ?? [];
		const looks = drafted.filter((exercise) => exercise.fits && exercise.lessonChanged).length;
		return {
			course: courseHead(course),
			enabled: learning.enabled,
			connectorOff: !context.locals.settings.features.userConnector,
			stopped: learning.stoppedBy
				? `${STOPPED[learning.stoppedBy]}: it cannot be learned with their agent. The tutor beside its lessons suits it, in Settings, Tutor. What people have done is kept.`
				: null,
			state: learning.live
				? `People have the exercises approved on ${longDate(learning.approvedAt ?? "")}.${looks > 0 ? " A lesson changed since: look at the exercises marked below." : ""}`
				: learning.approvedAt
					? `Exercises are approved, but nobody has them while this is ${learning.enabled ? "stopped" : "off"}.`
					: "Nobody has any exercises yet.",
			advice: learning.draft?.advice ?? null,
			hasObjectives: (course.objectives ?? []).length > 0,
			suggested:
				suggested ??
				(result.typed?.do === "save-objectives" ? (result.typed.objectives ?? "") : null),
			exercises: drafted.map((exercise) => exerciseForm(exercise, typedFor(exercise.id ?? ""))),
			fresh: exerciseForm(EMPTY, typedFor("new")),
			lessons: lessons
				.filter(({ status }) => status !== "archived")
				.sort((a, b) => a.position - b.position)
				.map(({ id, title }) => ({ value: id, label: title })),
			toApprove: learning.changed && drafted.some((exercise) => exercise.fits),
			approval:
				!learning.changed && learning.approvedAt
					? "These are the exercises you approved."
					: `There is nothing to approve: none of these exercises fits.${learning.approvedAt ? " People keep the ones approved before." : ""}`,
			updatedAt: learning.updatedAt ?? "",
			playbook: learning.playbook,
			playbookLimits: learning.playbookLimits ?? "",
			trial: learning.trialUserId ? (trial?.displayName ?? trial?.email ?? "Someone") : null,
			approvedOnce: learning.approvedAt !== null,
			use: [
				{ name: "People with an agent connected", value: String(learning.use.connected) },
				{ name: "Exercises done", value: String(learning.use.exercisesDone) },
				{ name: "Playbooks kept", value: String(learning.use.playbooks) },
			],
			done: doneMessage(context),
			error: result.error,
			errors: result.errors,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
