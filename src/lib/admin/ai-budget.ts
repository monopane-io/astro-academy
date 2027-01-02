/**
 * Settings, AI budget: what the AI features the team uses (drafting,
 * rebuilding, translating, rehearsing) may spend in a month, what the tutor may
 * (its own budget), and what each has spent in this one. Monopane keeps it, and stops them once it is spent. Whoever holds
 * `project.ai.manage` changes it; anyone else signed in sees it as text.
 */
import { formatPrice } from "../format";
import type { PageContext, PageResult } from "../pages";
import { FieldRefused } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	mayChange,
	minutesLeft,
	signedIn,
	text,
} from "./pages";
import { AI_BUDGET_PATH } from "./settings";

/** Ends each sentence that says AI is off or its budget spent; the page links it to the budget. */
export const WHO_SETS_AI_BUDGET = "An owner or admin sets the monthly AI budget in Settings.";

/** The link that goes with such a sentence. */
export const aiBudgetLink = (message: string | undefined) =>
	message?.endsWith(WHO_SETS_AI_BUDGET)
		? { href: AI_BUDGET_PATH, label: "Open AI budget" }
		: undefined;

/** Monopane's names for its AI features, as this page says them. */
const FEATURES: Record<string, string> = {
	branding: "Import brand",
	tutor: "Tutor",
	role_play: "Role-plays",
	practice_feedback: "Feedback on practice",
	lab: "AI labs",
	drafting: "Drafting courses",
	translation: "Translating courses",
	rehearsal: "Rehearsing courses",
	agent_learning: "Exercises to do with an agent",
	refresher: "Drafting refreshers",
	score_suggestion: "Suggesting scores to graders",
	rebuild: "Rebuilding old courses",
	upkeep: "Keeping lessons up to date",
	assistant: "The agent",
};

const dollars = (amount: number) =>
	amount > 0 && amount < 0.01
		? "Less than $0.01"
		: formatPrice(Math.round(amount * 100), "usd", "en");

interface ApiBudget {
	monthlyLimit: number;
	month: string;
	spent: number;
	tutor?: { monthlyLimit: number; spent: number } | null;
	included?: { amount: number; left: number };
}

export interface AiBudgetData extends AdminPage {
	canChange: boolean;
	/** The amounts in the form; the tutor's is empty while it uses the team's budget. */
	value: string;
	tutorValue: string;
	budget: string;
	tutorBudget: string;
	/** Whether the tutor still uses the team's budget, from before it could have its own. */
	shared: boolean;
	/** What was spent in which month, in a sentence. */
	spent: string;
	/** The AI included for the organization that is left, in a sentence; null when none is included. */
	included: string | null;
	/** Whether the list has a column for what included AI paid for. */
	includedColumn: boolean;
	/** This month by feature; an amount is empty where that one paid nothing. */
	features: { name: string; included: string; cost: string }[];
	errors: Record<string, string>;
}

export function aiBudgetPage(context: PageContext): Promise<PageResult<AiBudgetData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.ai.manage");
		const result = canChange
			? await handle(context, async (form) => {
					const typed = text(form, "monthlyLimit");
					const tutor = text(form, "tutorMonthlyLimit");
					// An empty box is not $0, which would turn AI features off. The tutor's may be
					// empty while it uses the team's budget, and then stays so.
					const refuse = (field: string) =>
						new FieldRefused(field, "Type an amount in US dollars, or 0 for none.");
					if (typed === "" || Number.isNaN(Number(typed))) throw refuse("monthlyLimit");
					if (Number.isNaN(Number(tutor))) throw refuse("tutorMonthlyLimit");
					if (tutor === "" && (await api.get<ApiBudget>("/ai/budget")).tutor) {
						throw refuse("tutorMonthlyLimit");
					}
					await api.send("PUT", "/ai/budget", {
						monthlyLimit: Number(typed),
						...(tutor !== "" && { tutorMonthlyLimit: Number(tutor) }),
					});
					return go(
						context,
						AI_BUDGET_PATH,
						Number(typed) > 0 || Number(tutor) > 0
							? "AI budget saved"
							: "Saved: there is no AI budget",
					);
				})
			: {};
		if (result instanceof Response) return result;
		const [budget, usage] = await Promise.all([
			api.get<ApiBudget>("/ai/budget"),
			api.get<{ lines: { feature: string; cost: number; included?: boolean }[] }>("/ai/usage"),
		]);
		// Monopane answers a line for each feature, model and who paid: add them up by the first
		// and the last.
		const costs = new Map<string, { included?: number; budget?: number }>();
		for (const { feature, cost, included } of usage.lines) {
			const sum = costs.get(feature) ?? {};
			const by = included ? "included" : "budget";
			sum[by] = (sum[by] ?? 0) + cost;
			costs.set(feature, sum);
		}
		const month = new Date(`${budget.month}-01`).toLocaleDateString("en", {
			month: "long",
			year: "numeric",
			timeZone: "UTC",
		});
		const included = budget.included && budget.included.amount > 0 ? budget.included : null;
		return {
			canChange,
			value: result.typed?.monthlyLimit ?? budget.monthlyLimit.toFixed(2),
			tutorValue: result.typed?.tutorMonthlyLimit ?? budget.tutor?.monthlyLimit.toFixed(2) ?? "",
			tutorBudget: !budget.tutor
				? "Uses the team's"
				: budget.tutor.monthlyLimit > 0
					? `${dollars(budget.tutor.monthlyLimit)} a month`
					: "None: the tutor and role-plays are off",
			shared: !budget.tutor,
			budget:
				budget.monthlyLimit > 0
					? `${dollars(budget.monthlyLimit)} a month`
					: included
						? "None"
						: "None: these features are off",
			spent: budget.tutor
				? `Spent in ${month}: ${dollars(budget.spent).toLowerCase()} by your team's features, ${dollars(budget.tutor.spent).toLowerCase()} by the tutor and role-plays`
				: `${dollars(budget.spent)} spent in ${month}`,
			included: included
				? `${dollars(included.left)} of the ${dollars(included.amount)} of AI included for your organization is left this month. The features your team uses take from it first, then from their budget; the tutor and role-plays never do.`
				: null,
			includedColumn: included !== null || usage.lines.some((line) => line.included),
			features: [...costs].map(([feature, sum]) => ({
				name: FEATURES[feature] ?? "Other",
				included: sum.included === undefined ? "" : dollars(sum.included),
				cost: sum.budget === undefined ? "" : dollars(sum.budget),
			})),
			errors: result.errors ?? {},
			error: result.error,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
