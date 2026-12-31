/**
 * A person's own learning plan: what they would like to learn, answered with
 * a few of the site's courses and lessons. Asked on the home page, answered by
 * Monopane, which chooses only from what this person may open. The steps are
 * links: enrolling and paying stay a press of their own, on the course's page.
 *
 * Every change is a form post with a `do` field, answered with a redirect, so
 * it works with no script. What they ask is posted, never put in an address.
 */

import { formatMinutes } from "./format";
import type { MessageKey, Translate } from "./i18n";
import { courseLang } from "./metadata";
import {
	type Course,
	FAMILIARITY,
	type LearningPlan,
	type PlanStep,
	askForPlan,
	changePlan,
	getPlan,
	learningSuggestions,
	listEnrollments,
	listPublishedCourses,
} from "./monopane";
import type { PageContext, PageResult } from "./pages";
import { signInUrl } from "./sign-in";

/** Where the question is asked. */
export const PLAN_BOX = "/#learn";
/** Where it is sent. */
export const NEW_PLAN = "/my-learning/plans/new";
export const planHref = (plan: Pick<LearningPlan, "id">) => `/my-learning/plans/${plan.id}`;

/** What "What would you like to learn?" offers to tap. */
export interface PlanBox {
	suggestions: { title: string; lang: string | null; label: string }[];
}

const REASONS = {
	due: "plan.due",
	started: "plan.started",
	popular: "plan.popular",
	new: "plan.new",
} as const satisfies Record<string, MessageKey>;

/** Null on a site with no course: there is nothing to plan with. */
export function planBox(
	suggestions: NonNullable<Awaited<ReturnType<typeof learningSuggestions>>>,
	courses: Course[],
	t: Translate,
): PlanBox | null {
	const offered = suggestions.flatMap(({ courseId, reason }) => {
		const course = courses.find((one) => one.id === courseId);
		return course
			? [{ title: course.title, lang: courseLang(course), label: t(REASONS[reason]) }]
			: [];
	});
	return courses.length > 0 ? { suggestions: offered } : null;
}

export interface PlanStepView {
	id: string;
	title: string;
	lang: string | null;
	href: string;
	/** "In Giving feedback. 20 min. Paid course". */
	meta: string;
	why: string;
	state: PlanStep["status"];
	stateLabel: string | null;
}

/** The steps as the page shows them, each a link to where this person goes on. */
async function stepViews(userId: string, steps: PlanStep[], t: Translate): Promise<PlanStepView[]> {
	const [courses, enrollments] = await Promise.all([
		listPublishedCourses(),
		listEnrollments(userId),
	]);
	return steps.map((step) => {
		const course = courses.find((one) => one.id === step.courseId);
		const title = course?.title ?? step.courseTitle;
		const lang = course ? courseLang(course) : step.language;
		const page = `/courses/${step.courseSlug}`;
		const enrolled = enrollments.some(
			(one) => one.courseId === step.courseId && one.status !== "dropped",
		);
		return {
			id: step.id,
			title: step.lessonTitle ?? title,
			lang: step.lessonId ? step.language : lang,
			// A lesson is for people enrolled; anyone else enrolls on the course's page first.
			href: !enrolled
				? page
				: step.lessonId
					? `${page}/${step.lessonId}`
					: step.status === "done"
						? page
						: `${page}/continue`,
			meta: [
				step.lessonId && t("plan.inCourse", { course: title }),
				step.estimatedMinutes && formatMinutes(step.estimatedMinutes, t),
				step.needsPurchase && t("plan.paid"),
			]
				.filter(Boolean)
				.join(" · "),
			why: step.why,
			state: step.status,
			stateLabel:
				step.status === "done"
					? t("outline.done")
					: step.status === "started"
						? t("outline.inProgress")
						: null,
		};
	});
}

export interface NewPlanPage {
	goal: string;
	/** How well they know it is still to be asked. */
	question: boolean;
	/** No course teaches it: the ones that come closest. */
	closest: PlanStepView[];
	/** Why no plan was made, in plain words. */
	error: string | null;
}

/** What they asked, sent on to Monopane: a plan (its own page), the question back, or why there is none. */
export async function newPlanPage(context: PageContext): Promise<PageResult<NewPlanPage>> {
	const { user, t } = context.locals;
	if (!user) return { response: context.redirect(signInUrl("/")) };
	// A plan is made from every published course, which a site with its catalogue off does not show.
	if (!context.locals.settings.features.catalog) return { response: context.redirect("/", 303) };
	const form = context.request.method === "POST" ? await context.request.formData() : null;
	const goal = String(form?.get("suggested") ?? form?.get("goal") ?? "").trim();
	if (!goal) return { response: context.redirect(PLAN_BOX, 303) };
	const familiarity = FAMILIARITY.find((one) => one === form?.get("familiarity"));
	const answer = await askForPlan(user.userId, { goal, familiarity }).catch(() => "");
	if (answer === "TUTOR_OFF") return { response: context.redirect("/", 303) };
	if (typeof answer === "string") {
		const error = t(answer === "AI_BUDGET_REACHED" ? "plan.budgetReached" : "plan.notNow");
		return { data: { goal, question: false, closest: [], error } };
	}
	if (answer.plan) return { response: context.redirect(planHref(answer.plan), 303) };
	return {
		data: {
			goal,
			question: answer.question !== null,
			closest: await stepViews(user.userId, answer.closest, t),
			error: null,
		},
	};
}

export interface PlanPage {
	goal: string;
	steps: PlanStepView[];
	/** "1 of 4 steps done". */
	progress: string;
	/** The first step not done yet. */
	next: { href: string; started: boolean } | null;
	saved: boolean;
	own: boolean;
	/** Someone else's, on a site where they may make one of their own. */
	mayMakeOwn: boolean;
	/** The address to send, while it is shared. */
	shareLink: string | null;
}

export async function planPage(context: PageContext): Promise<PageResult<PlanPage>> {
	const { user, t } = context.locals;
	const planId = context.params.id ?? "";
	const here = planHref({ id: planId });
	if (!user) return { response: context.redirect(signInUrl(here)) };
	if (context.request.method === "POST") {
		const form = await context.request.formData();
		const task = form.get("do");
		if (task === "delete") {
			await changePlan(user.userId, planId, null);
			return { response: context.redirect("/my-learning", 303) };
		}
		const change =
			task === "save"
				? { saved: true }
				: task === "share"
					? { shared: form.get("shared") === "yes" }
					: task === "remove"
						? { removeSteps: [String(form.get("step"))] }
						: null;
		if (change) await changePlan(user.userId, planId, change);
		return { response: context.redirect(here, 303) };
	}
	const plan = await getPlan(user.userId, planId);
	if (!plan) return { response: await context.rewrite("/404") };
	const [steps, offered] = await Promise.all([
		stepViews(user.userId, plan.steps, t),
		plan.own || !context.locals.settings.features.catalog ? null : learningSuggestions(user.userId),
	]);
	const next = steps.find((step) => step.state !== "done");
	return {
		data: {
			goal: plan.goal,
			steps,
			progress: t("plan.progress", {
				done: steps.filter((step) => step.state === "done").length,
				count: steps.length,
			}),
			next: next ? { href: next.href, started: next.state === "started" } : null,
			saved: plan.saved,
			own: plan.own,
			mayMakeOwn: offered !== null,
			shareLink: plan.own && plan.shared ? new URL(here, context.url).href : null,
		},
	};
}
