import { type OutlineSection, type Progress, listCourseActivities } from "./monopane";

export interface LessonState {
	total: number;
	done: number;
	/** An activity of it is done or under way: a package opened and left part-way. */
	started?: boolean;
}

export function isDone(record: Progress | undefined): boolean {
	return record?.status === "completed";
}

/**
 * How far the user is through each lesson of a course: activities done out
 * of activities published. The course's activities are read together, and
 * cached for a while after that (see monopane.ts).
 */
export async function lessonStates(
	courseId: string,
	sections: OutlineSection[],
	progress: Map<string, Progress>,
): Promise<Map<string, LessonState>> {
	const states = new Map<string, LessonState>(
		sections.flatMap((section) => section.lessons).map(({ id }) => [id, { total: 0, done: 0 }]),
	);
	for (const activity of await listCourseActivities(courseId)) {
		const state = states.get(activity.lessonId);
		// A lesson not in the outline is not published.
		if (!state) continue;
		state.total += 1;
		const record = progress.get(activity.id);
		if (isDone(record)) state.done += 1;
		if (record && record.status !== "not_started") state.started = true;
	}
	return states;
}

/**
 * The lessons that are one SCORM package: their only published activity is
 * `scorm`. A course or a module whose one lesson is such a lesson is shown
 * and played as that package; the lesson stays in the data. By lesson, the
 * package's activity.
 */
export function packageLessons(
	activities: { lessonId: string; type: string; id: string }[],
): Map<string, string> {
	const count = new Map<string, number>();
	for (const { lessonId } of activities) count.set(lessonId, (count.get(lessonId) ?? 0) + 1);
	return new Map(
		activities
			.filter((activity) => activity.type === "scorm" && count.get(activity.lessonId) === 1)
			.map((activity) => [activity.lessonId, activity.id]),
	);
}

export function totals(states: Map<string, LessonState>): LessonState {
	let total = 0;
	let done = 0;
	let started = false;
	for (const state of states.values()) {
		total += state.total;
		done += state.done;
		started ||= state.started === true;
	}
	return { total, done, started };
}
