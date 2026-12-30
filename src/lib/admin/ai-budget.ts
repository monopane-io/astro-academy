/**
 * Settings, AI budget: what the academy's AI features (the tutor, drafting,
 * rebuilding, translating, rehearsing) may spend in a month, and what each has spent in
 * this one. Monopane keeps it, and stops them once it is spent. Whoever holds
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
	tutor: "AI tutor",
	drafting: "Drafting courses",
	translation: "Translating courses",
	rehearsal: "Rehearsing courses",
	rebuild: "Rebuilding old courses",
	upkeep: "Keeping lessons up to date",
	assistant: "The agent in Monopane's console",
};

const dollars = (amount: number) =>
	amount > 0 && amount < 0.01
		? "Less than $0.01"
		: formatPrice(Math.round(amount * 100), "usd", "en");

export interface AiBudgetData extends AdminPage {
	canChange: boolean;
	/** The amount in the form. */
	value: string;
	budget: string;
	/** What was spent in which month, in a sentence. */
	spent: string;
	/** The AI included for the organization that is left, in a sentence; null when none is included. */
	included: string | null;
	features: { name: string; cost: string }[];
	errors: Record<string, string>;
}

export function aiBudgetPage(context: PageContext): Promise<PageResult<AiBudgetData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.ai.manage");
		const result = canChange
			? await handle(context, async (form) => {
					const typed = text(form, "monthlyLimit");
					// An empty box is not $0, which would turn every AI feature off.
					if (typed === "" || Number.isNaN(Number(typed))) {
						throw new FieldRefused("monthlyLimit", "Type an amount in US dollars, or 0 for none.");
					}
					await api.send("PUT", "/ai/budget", { monthlyLimit: Number(typed) });
					return go(
						context,
						AI_BUDGET_PATH,
						Number(typed) > 0 ? "AI budget saved" : "Saved: there is no AI budget",
					);
				})
			: {};
		if (result instanceof Response) return result;
		const [budget, usage] = await Promise.all([
			api.get<{
				monthlyLimit: number;
				month: string;
				spent: number;
				included?: { amount: number; left: number };
			}>("/ai/budget"),
			api.get<{ lines: { feature: string; cost: number; included?: boolean }[] }>("/ai/usage"),
		]);
		// Monopane answers a line for each feature and model: one for each feature here,
		// of what the budget paid.
		const costs = new Map<string, number>();
		for (const { feature, cost, included } of usage.lines) {
			if (!included) costs.set(feature, (costs.get(feature) ?? 0) + cost);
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
			budget:
				budget.monthlyLimit > 0
					? `${dollars(budget.monthlyLimit)} a month`
					: included
						? "None"
						: "None: AI is off",
			spent: `${dollars(budget.spent)} spent in ${month}`,
			included: included
				? `${dollars(included.left)} of the ${dollars(included.amount)} of AI included for your organization is left this month. These features use it first, then this budget; the tutor uses this budget only.`
				: null,
			features: [...costs].map(([feature, cost]) => ({
				name: FEATURES[feature] ?? "Other",
				cost: dollars(cost),
			})),
			errors: result.errors ?? {},
			error: result.error,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
