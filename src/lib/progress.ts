import { type OutlineSection, type Progress, listCourseActivities } from "./monopane";

export interface LessonState {
	total: number;
	done: number;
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
		if (isDone(progress.get(activity.id))) state.done += 1;
	}
	return states;
}

export function totals(states: Map<string, LessonState>): LessonState {
	let total = 0;
	let done = 0;
	for (const state of states.values()) {
		total += state.total;
		done += state.done;
	}
	return { total, done };
}
