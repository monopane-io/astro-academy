/**
 * The agent in the admin area: a question about the academy and its answer,
 * and the changes the agent proposes, which run only once the person approves
 * them. It is the agent of Monopane's console, with the same conversations,
 * asked as the signed-in person; Monopane decides what it may read and do.
 * The page (/admin/agent) works by itself; AgentPanel shows the same beside
 * any other page.
 */
import type { PageContext, PageResult } from "../pages";
import { WHO_SETS_AI_BUDGET } from "./ai-budget";
import { AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	longDate,
	mayChange,
	minutesLeft,
	permissionsOf,
	signedIn,
	text,
} from "./pages";
import { unplainWords } from "./plain-words";

export const AGENT_PATH = "/admin/agent";
/** What Monopane lets someone do who may ask the agent: listed only where it is open to them. */
export const MAY_ASK = "project.assistant.ask";

interface ApiPlan {
	id: string;
	state: "proposed" | "running" | "done" | "failed" | "cancelled" | "expired";
	/** Each change made to it in the console is a new one: only the one shown here is approved. */
	version?: number;
	steps: {
		line: string;
		/** The line in pieces, `at` on a date with a time. */
		parts?: { text: string; at?: string }[];
		/** What it writes that the line does not say, to show as text. */
		content?: { label: string; text: string; at?: string }[];
		notes: string[];
		state: "pending" | "done" | "failed";
		error: string | null;
		leftOut?: boolean;
		/** How to take back what it did. */
		undo?: string | null;
		/** The file a course is drafted from, which only the console can send. */
		document?: string | null;
		/** The site itself is changed: its preview is looked at in the console. */
		change?: boolean;
		/** A course being drafted: the step is done once that has started. */
		jobId?: string | null;
	}[];
	expiresAt: string;
}
interface ApiChart {
	kind: "time" | "category";
	title: string;
	label: string;
	value: string;
	format: "number" | "percent" | "rating";
	rows: { label: string; value: number | null }[];
}
interface ApiMessage {
	id: string;
	text: string;
	answer: string;
	links: { label: string; href: string }[];
	progress: string[];
	charts: ApiChart[];
	plan: ApiPlan | null;
	limitReached: boolean;
}
interface ApiBudget {
	monthlyLimit: number;
	spent: number;
	included?: { amount: number; left: number };
}

export interface AgentData extends AdminPage {
	/** The conversation shown, which a question goes on with; null for a new one. */
	chat: string | null;
	/** The admin page a question is asked from. */
	page: string;
	exchanges: {
		id: string;
		asked: string;
		/** Safe to draw as it is (`answerHtml`). */
		answer: string;
		progress: string[];
		charts: (Pick<ApiChart, "kind" | "title" | "label" | "value"> & {
			rows: { label: string; value: number | null }[];
		})[];
		links: ApiMessage["links"];
		plan: AgentPlan | null;
	}[];
	/** The last answer ran out of look-ups: "Go on" asks for the rest. */
	goOn: boolean;
	chats: { href: string; title: string; on: string; current: boolean }[];
	mayDecide: boolean;
	/** What pays for the next answer, when that is worth saying. */
	allowance: string | null;
	/** Nothing pays for an answer: who can change that. */
	off: string | null;
	/** What was typed and not answered. */
	typed: string;
}

export interface AgentPlan {
	id: string;
	waits: boolean;
	state: string;
	badge: "neutral" | "success" | "destructive" | "primary";
	says: string;
	/** While it waits: when it stops waiting. */
	until?: string;
	version: number;
	/** It drafts a course from a file: approved in the console, where the file is. */
	inConsole: boolean;
	steps: {
		line: string;
		/** The line in pieces, `at` on a date with a time. */
		parts?: { text: string; at?: string }[];
		/** What it writes that the line does not say, to show as text. */
		content?: { label: string; text: string; at?: string }[];
		notes: string[];
		state: "pending" | "done" | "failed";
		error?: string;
		leftOut?: boolean;
		undo?: string | null;
		jobId?: string | null;
	}[];
}

/** Questions to begin with, each of which the agent can look up. */
export const FIRST_QUESTIONS = [
	"Who is overdue on required training?",
	"What changed in the last 30 days?",
	"Which courses do people finish least often?",
];
export const GO_ON = "Go on with what you did not get to.";

const chatHref = (chat: string, page = "") =>
	`${AGENT_PATH}?chat=${encodeURIComponent(chat)}${page && `&page=${encodeURIComponent(page)}`}`;

/** The admin page they came to the agent from; the agent's own is none. */
function askedFrom(context: PageContext): string {
	const given = context.url.searchParams.get("page");
	let path = given ?? "";
	try {
		const from = new URL(context.request.headers.get("referer") ?? "");
		if (!given && from.origin === context.url.origin) path = from.pathname;
	} catch {}
	return /^\/admin(\/|$)/.test(path) && path !== AGENT_PATH ? path.slice(0, 300) : "";
}

/** UTC, which `<local-time>` turns into the reader's own time. */
export const at = (iso: string) =>
	`${new Date(iso).toLocaleString("en-GB", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" })} UTC`;

export function agentPage(context: PageContext): Promise<PageResult<AgentData>> {
	return signedIn(context, async (api, session) => {
		if (!(await permissionsOf(api)).has(MAY_ASK)) return context.rewrite("/404");
		const mayDecide = await mayChange(context, "project.assistant_plans.decide");
		let sent: { chat: string; page: string } | null = null;
		const result = await handle(context, async (form) => {
			const chat = text(form, "chat");
			const page = text(form, "page");
			sent = { chat, page };
			const plan = `/assistant/plans/${encodeURIComponent(text(form, "plan"))}`;
			switch (text(form, "do")) {
				case "ask": {
					const question = {
						text: text(form, "question"),
						...(chat ? { conversationId: chat } : {}),
						...(page ? { page } : {}),
					};
					if (!question.text) throw new AdminRequestFailed(400, "Write a question first.");
					if (context.request.headers.get("Accept") === "text/event-stream") {
						const events = await api.stream("/assistant/messages", question);
						return new Response(events.body, {
							headers: { "Content-Type": "text/event-stream; charset=utf-8" },
						});
					}
					const { conversationId } = await api.send<{ conversationId: string }>(
						"POST",
						"/assistant/messages",
						question,
					);
					return context.redirect(`${chatHref(conversationId, page)}#agent-latest`, 303);
				}
				case "approve-plan": {
					const { state } = await api.send<ApiPlan>("POST", `${plan}/approve`, {
						version: Number(text(form, "version")),
					});
					// One that stopped says so itself, at the step that failed.
					return state === "done"
						? go(context, chatHref(chat), "Plan approved")
						: context.redirect(chatHref(chat), 303);
				}
				case "cancel-plan":
					await api.send("DELETE", plan);
					return go(context, chatHref(chat), "Plan cancelled: nothing was changed");
				case "delete-chat":
					await api.send("DELETE", `/assistant/conversations/${encodeURIComponent(chat)}`);
					return go(context, chatHref("new"), "Chat deleted");
				default:
					return {};
			}
		});
		if (result instanceof Response) return result;

		const from = sent as { chat: string; page: string } | null;
		const wanted = from ? from.chat || "new" : context.url.searchParams.get("chat");
		let missing: string | undefined;
		const [conversation, chats, budget] = await Promise.all([
			wanted === "new"
				? { conversationId: null, messages: [] }
				: api
						.get<{ conversationId: string | null; messages: ApiMessage[] }>("/assistant/messages", {
							conversationId: wanted ?? undefined,
						})
						.catch((failure) => {
							if (!(failure instanceof AdminRequestFailed) || failure.status !== 404) throw failure;
							missing = "That chat is not one of yours, or it was deleted.";
							return { conversationId: null, messages: [] };
						}),
			api.get<{ data: { id: string; title: string; updatedAt: string }[] }>(
				"/assistant/conversations",
			),
			api.get<ApiBudget>("/ai/budget"),
		]);
		const { conversationId, messages } = conversation;
		return {
			chat: conversationId,
			page: from?.page ?? askedFrom(context),
			exchanges: messages.map((message) => ({
				id: message.id,
				asked: message.text,
				answer: answerHtml(message.answer),
				progress: message.progress,
				charts: message.charts.map(chartHere),
				links: linksHere(message.links),
				plan: message.plan && planHere(message.plan),
			})),
			goOn: messages.at(-1)?.limitReached ?? false,
			chats: chats.data.map((one) => ({
				href: chatHref(one.id),
				title: one.title,
				on: longDate(one.updatedAt),
				current: one.id === conversationId,
			})),
			mayDecide,
			...allowanceOf(budget),
			typed: result.typed?.question ?? "",
			error: result.error ?? missing,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}

/** What pays for the next answer: AI included for the organization first, then the academy's budget. */
function allowanceOf({ monthlyLimit, spent, included }: ApiBudget) {
	const budget = spent < monthlyLimit;
	if (included && included.left > 0) {
		const percent = Math.max(1, Math.floor((included.left / included.amount) * 100));
		const then = budget
			? "After it, the AI budget pays."
			: "After it, the agent waits for next month or an AI budget.";
		return {
			allowance: `${percent}% of this month's included AI is left. ${then}`,
			off: null,
		};
	}
	// Never on: no budget was set and none is included, so no month brings any back.
	const why =
		monthlyLimit === 0 && !included?.amount
			? "AI is off for this academy."
			: "There is no AI left to answer this month.";
	return { allowance: null, off: budget ? null : `${why} ${WHO_SETS_AI_BUDGET}` };
}

const PLAN_STATES: Record<ApiPlan["state"], Pick<AgentPlan, "state" | "badge" | "says">> = {
	proposed: { state: "Waits for you", badge: "primary", says: "" },
	running: {
		state: "Not finished",
		badge: "neutral",
		says: "This plan was started and has not finished. If it is still running, open the chat again in a minute. If it was cut off, the steps marked Done or Started ran, and it cannot be run again.",
	},
	done: { state: "Done", badge: "success", says: "" },
	failed: {
		state: "Stopped",
		badge: "destructive",
		says: "It stopped at the step that failed. Any steps before it were done; those after it did not run.",
	},
	cancelled: { state: "Cancelled", badge: "neutral", says: "Nothing was changed." },
	expired: {
		state: "Expired",
		badge: "neutral",
		says: "It waited too long. Nothing was changed: ask again for a new one.",
	},
};

function planHere(plan: ApiPlan): AgentPlan {
	const waits = plan.state === "proposed";
	const kept = plan.steps.some((step) => step.leftOut) ? "The steps that were kept" : "Every step";
	const drafts = plan.steps.some((step) => step.jobId && !step.change);
	return {
		id: plan.id,
		waits,
		version: plan.version ?? 0,
		inConsole: waits && plan.steps.some((step) => (step.document || step.change) && !step.leftOut),
		...PLAN_STATES[plan.state],
		...(plan.state === "done" &&
			(drafts
				? {
						state: "Approved",
						says: `${kept} started. The draft is under Courses once it is written.`,
					}
				: { says: `${kept} ran.` })),
		...(waits && {
			says: "Nothing changes until you approve it.",
			until: plan.expiresAt,
		}),
		steps: plan.steps.map(({ error, ...step }) => ({
			...step,
			// Never "try again": the steps before it would run a second time.
			...(error && {
				error: unplainWords(error).length
					? "Monopane could not do this step. Ask the agent for what is left."
					: error,
			}),
		})),
	};
}

/** A chart's numbers as the page writes them: a share out of 100, a day or month by its name. */
function chartHere({ kind, title, label, value, format, rows }: ApiChart) {
	const month = (iso: string) =>
		new Date(iso).toLocaleDateString("en-GB", { month: "short", year: "numeric", timeZone: "UTC" });
	const named = (row: string) =>
		kind === "category" ? row : row.length === 7 ? month(row) : longDate(row);
	const times = format === "percent" ? 100 : 1;
	return {
		kind,
		title: format === "percent" ? `${title} (%)` : title,
		label,
		value: format === "percent" ? `${value} (%)` : value,
		rows: rows.map((row) => ({
			label: named(row.label),
			value: row.value === null ? null : Math.round(row.value * times * 10) / 10,
		})),
	};
}

/** The admin area's page for each of the console's an answer is linked to. */
const PAGES: Record<string, { label: string; href: string }> = {
	"/app/insights": { label: "Reports", href: "/admin/reports" },
	"/app/users": { label: "People", href: "/admin/users" },
	"/app/orders": { label: "Orders", href: "/admin/orders" },
	"/app/courses": { label: "Courses", href: "/admin/courses" },
	"/app/paths": { label: "Learning paths", href: "/admin/paths" },
};

/**
 * An answer's links in the academy. Monopane keeps them as the console's
 * pages, as a conversation is the same one in both places: each becomes the
 * page here that shows the same, and one with none here is left out.
 */
export function linksHere(links: ApiMessage["links"]): ApiMessage["links"] {
	const here = links.flatMap(({ label, href }) => {
		if (label === "Insights: required training") {
			return [{ label: "Required training", href: "/admin/training" }];
		}
		if (Object.hasOwn(PAGES, href)) return [PAGES[href] as (typeof PAGES)[string]];
		return /^\/app\/(?:(?:courses|paths)\/[a-z0-9_]+$|users\?q=)/.test(href)
			? [{ label, href: href.replace("/app/", "/admin/") }]
			: [];
	});
	return here.filter((link, i) => here.findIndex((one) => one.href === link.href) === i);
}

const escaped = (words: string) =>
	words
		.replaceAll("&", "&amp;")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll('"', "&quot;");
const withBold = (words: string) =>
	escaped(words).replace(/\*\*(\S(?:.*?\S)?)\*\*/gs, "<strong>$1</strong>");
/** A table row's cells: `| a | b |`, where `\|` is a bar in a cell. */
const cellsOf = (line: string) =>
	line
		.trim()
		.replace(/^\||(?<!\\)\|$/g, "")
		.split(/(?<!\\)\|/)
		.map((cell) => withBold(cell.trim().replaceAll("\\|", "|")));

/**
 * An answer's paragraphs, `**bold**`, lists and tables as HTML, and nothing
 * else of it: a link, a picture or HTML the model wrote stays the text it is.
 */
export function answerHtml(answer: string): string {
	type Block = { tag: "p" | "ul" | "ol" | "table"; start: number; lines: string[] };
	const blocks: Block[] = [];
	let gap = false;
	for (const line of answer.split("\n")) {
		if (!line.trim()) {
			gap = true;
			continue;
		}
		const last = blocks.at(-1);
		const item = /^\s*(?:[-*•]|(\d{1,9})[.)])\s+(.*)$/.exec(line);
		const tag = line.trimStart().startsWith("|") ? "table" : item ? (item[1] ? "ol" : "ul") : "p";
		const words = item && tag !== "table" ? (item[2] as string) : line;
		const inList = last?.tag === "ul" || last?.tag === "ol";
		// A list goes on over an empty line; a paragraph and a table end at one.
		if (last?.tag === tag && (inList || !gap)) last.lines.push(words);
		// Indented under an item, it goes on with it.
		else if (last && inList && tag === "p" && /^\s/.test(line)) {
			last.lines.push(`${last.lines.pop()}\n${line.trim()}`);
		} else blocks.push({ tag, start: Number(item?.[1] ?? 1), lines: [words] });
		gap = false;
	}
	return blocks
		.map(({ tag, start, lines }) => {
			if (tag === "p") return `<p>${withBold(lines.join("\n"))}</p>`;
			if (tag !== "table") {
				const items = lines.map((line) => `<li>${withBold(line)}</li>`).join("");
				return `<${tag}${start > 1 ? ` start="${start}"` : ""}>${items}</${tag}>`;
			}
			const [head = [], ...rows] = lines
				.map(cellsOf)
				// Not the line of dashes under the headings.
				.filter((cells) => !cells.every((cell) => /^(:?-{2,}:?)?$/.test(cell)));
			const across = Math.max(...[head, ...rows].map((cells) => cells.length));
			const row = (cells: string[], open: string, close: string) =>
				`<tr>${Array.from({ length: across }, (_, i) => `<${open}>${cells[i] ?? ""}</${close}>`).join("")}</tr>`;
			// It scrolls inside itself, so the keyboard has to reach it.
			return `<div role="region" aria-label="Table" tabindex="0"><table><thead>${row(head, 'th scope="col"', "th")}</thead><tbody>${rows.map((cells) => row(cells, "td", "td")).join("")}</tbody></table></div>`;
		})
		.join("");
}
