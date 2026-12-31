import type { PageContext, PageResult } from "../pages";
/**
 * Settings, Tutor: whether signed-in people may ask the tutor beside each
 * lesson, and for a learning plan on the home page. Monopane keeps the
 * setting per environment and answers only while the tutor also has a
 * monthly AI budget of its own, which an owner or admin sets beside it (Settings, AI budget).
 * Owners and admins change it; anyone else signed in sees it as text.
 */
import { type AdminApi, AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, mayChange, minutesLeft, signedIn } from "./pages";
import { TUTOR_PATH } from "./settings";

export interface TutorData extends AdminPage {
	canChange: boolean;
	enabled: boolean;
	/** While it is on, whether it answers and from which budget; null when off or unread. */
	budget: { text: string; needed: boolean } | null;
	/** How much it is used beside lessons, never by whom. */
	use: { opened: number; asked: number; finished: number } | undefined;
	/** How many learning plans were asked for and what became of them, and the topics most were made with. */
	plans:
		| {
				asked: number;
				made: number;
				saved: number;
				finished: number;
				topics: { topic: string; made: number }[];
		  }
		| undefined;
}

/** Which budget lets the tutor answer. Included AI never pays for it. */
async function tutorBudget(
	api: AdminApi,
): Promise<(TutorData["budget"] & { none?: boolean }) | null> {
	const budget = await api
		.get<{
			monthlyLimit: number;
			spent: number;
			tutor?: { monthlyLimit: number; spent: number } | null;
		}>("/ai/budget")
		.catch((failure) => {
			if (failure instanceof AdminRequestFailed) return null;
			throw failure;
		});
	if (!budget) return null;
	// No budget of its own: a tutor from before it could have one uses the team's.
	const { monthlyLimit, spent } = budget.tutor ?? budget;
	if (monthlyLimit === 0) {
		return {
			text: "The tutor answers nobody, because it has no budget.",
			needed: true,
			none: true,
		};
	}
	if (spent >= monthlyLimit) {
		return {
			text: `The tutor answers nobody until next month or a higher budget, because ${budget.tutor ? "its" : "the team's"} budget is spent.`,
			needed: true,
		};
	}
	return {
		text: budget.tutor
			? "The tutor is answering, from its own budget."
			: "The tutor is answering, from the team's budget. Turning it off ends that, and it then needs a budget of its own.",
		needed: false,
	};
}

export function tutorPage(context: PageContext): Promise<PageResult<TutorData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.tutor_settings.manage");
		let error: string | undefined;
		if (context.request.method === "POST" && canChange) {
			const form = await context.request.formData();
			const on = form.get("enabled") === "on";
			try {
				await api.send("PUT", "/tutor-settings", { enabled: on });
				// Read after the change: turning it off and on moves it to a budget of its own.
				const none = on && (await tutorBudget(api))?.none;
				return go(
					context,
					TUTOR_PATH,
					!on
						? "Saved: the tutor is off"
						: none
							? "Saved: the tutor is on, but it still needs an AI budget"
							: "Saved: the tutor is on while it has an AI budget",
				);
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
			}
		}
		const { enabled, use, plans } =
			await api.get<Pick<TutorData, "enabled" | "use" | "plans">>("/tutor-settings");
		return {
			canChange,
			enabled,
			use,
			plans,
			budget: enabled ? await tutorBudget(api) : null,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
