/**
 * Learners, Discussions: the academy's team keeps its courses' discussions
 * in order. Reported posts come first (a post three people report is hidden
 * until someone here decides), then the newest posts, the hidden ones and
 * the people blocked from posting. Each post can be hidden or shown again,
 * its reports dismissed, deleted, answered as the team, and its author
 * blocked; a blocked person still reads. Monopane decides who may: an
 * owner, admin or member (`project.discussions.moderate`); a viewer reads.
 * Whether a course has a discussion is set on its Details page.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed, type Page } from "./api";
import { doneMessage, longDate, minutesLeft, signedIn, text } from "./pages";

interface ApiPost {
	id: string;
	courseId: string;
	threadId: string | null;
	author: { type: "user" | "team"; userId: string | null; name: string } | null;
	body: string | null;
	status: "visible" | "hidden" | "deleted";
	hiddenBy: "team" | "reports" | null;
	reports?: { reason: string; dismissedAt: string | null }[];
	createdAt: string;
}
interface ApiBlock {
	userId: string;
	name: string;
	note: string | null;
	createdAt: string;
}

export const TABS = [
	{ value: "reported", label: "Reported" },
	{ value: "recent", label: "Recent posts" },
	{ value: "hidden", label: "Hidden" },
	{ value: "blocked", label: "Blocked people" },
] as const;
type Tab = (typeof TABS)[number]["value"];

const REASONS: Record<string, string> = {
	spam: "spam",
	abusive: "abusive",
	off_topic: "not about the course",
	other: "something else",
};

const PAGE_SIZE = 30;

export interface AdminPostRow {
	id: string;
	/** Its thread: the post itself when it starts one. */
	threadId: string;
	courseId: string;
	course: string;
	author: string;
	/** The author's page, for a learner who is still one. */
	authorHref: string | null;
	/** The author, when it is a learner who can be blocked. */
	userId: string | null;
	team: boolean;
	reply: boolean;
	text: string;
	when: string;
	state: ApiPost["status"];
	stateLabel: string;
	/** "3 reports: spam, abusive", of the reports still standing; empty when none. */
	reports: string;
	blocked: boolean;
	/** Where "Reply as the team" opens its form. */
	replyHref: string;
}

export interface AdminDiscussionsData {
	tab: Tab;
	tabs: { href: string; label: string; current: boolean }[];
	posts: AdminPostRow[];
	blocks: { userId: string; name: string; note: string | null; when: string }[];
	/** The post "Reply as the team" was asked for. */
	replying: AdminPostRow | null;
	/** The name a reply as the team shows. */
	teamName: string;
	moreHref: string | null;
	/** Back to the first page, from a later one. */
	firstHref: string | null;
	done?: string;
	error?: string;
	minutesLeft: number;
}

const href = (tab: Tab, extra: Record<string, string> = {}) => {
	const query = new URLSearchParams({ ...(tab === "reported" ? {} : { show: tab }), ...extra });
	return `/admin/discussions${query.size > 0 ? `?${query}` : ""}`;
};

/** GET lists one tab. POST carries out one action on a post or a person, and lists the tab again. */
export function discussionsPage(context: PageContext): Promise<PageResult<AdminDiscussionsData>> {
	return signedIn(context, async (api, session) => {
		const asked = context.url.searchParams;
		const tab = TABS.find((known) => known.value === asked.get("show"))?.value ?? "reported";
		const teamName = session.name?.trim() || "The team";
		let error: string | undefined;

		if (context.request.method === "POST") {
			const form = await context.request.formData();
			const post = `/discussion-posts/${encodeURIComponent(text(form, "post"))}`;
			const user = `/users/${encodeURIComponent(text(form, "user"))}/discussion-block`;
			const done: Record<string, [string, () => Promise<unknown>]> = {
				hide: ["Post hidden", () => api.send("PATCH", post, { hidden: true })],
				show: ["Post shown again", () => api.send("PATCH", post, { hidden: false })],
				dismiss: ["Reports dismissed", () => api.send("PATCH", post, { dismissReports: true })],
				delete: ["Post deleted", () => api.send("DELETE", post)],
				block: ["Blocked from posting", () => api.send("PUT", user, {})],
				unblock: ["Unblocked", () => api.send("DELETE", user)],
				reply: [
					"Reply posted",
					() =>
						api.send("POST", "/discussion-posts", {
							courseId: text(form, "course"),
							replyTo: text(form, "thread"),
							body: text(form, "body"),
							authorName: teamName,
						}),
				],
			};
			const task = done[text(form, "do")];
			if (task && (text(form, "do") !== "delete" || text(form, "confirm") === "yes")) {
				try {
					await task[1]();
					return context.redirect(href(tab, { done: task[0] }), 303);
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					error = failure.message;
				}
			}
		}

		const cursor = asked.get("after") ?? undefined;
		if (tab === "blocked") {
			const page = await api.get<Page<ApiBlock>>("/discussion-blocks", {
				limit: PAGE_SIZE,
				cursor,
			});
			return {
				tab,
				tabs: TABS.map((item) => ({
					href: href(item.value),
					label: item.label,
					current: item.value === tab,
				})),
				posts: [],
				blocks: page.data.map((block) => ({
					userId: block.userId,
					name: block.name,
					note: block.note,
					when: longDate(block.createdAt),
				})),
				replying: null,
				teamName,
				moreHref: page.hasMore && page.nextCursor ? href(tab, { after: page.nextCursor }) : null,
				firstHref: cursor ? href(tab) : null,
				done: error ? undefined : doneMessage(context),
				error,
				minutesLeft: minutesLeft(session.expires),
			};
		}

		const [page, courses, blocked] = await Promise.all([
			api.get<Page<ApiPost>>("/discussion-posts", {
				limit: PAGE_SIZE,
				cursor,
				status: tab === "recent" ? undefined : tab,
			}),
			api.all<{ id: string; title: string }>("/courses"),
			api.all<ApiBlock>("/discussion-blocks"),
		]);
		const titles = new Map(courses.map((course) => [course.id, course.title]));
		const isBlocked = new Set(blocked.map((block) => block.userId));
		const rows = page.data.map((post): AdminPostRow => {
			const standing = (post.reports ?? []).filter((report) => report.dismissedAt === null);
			const userId = post.author?.type === "user" ? post.author.userId : null;
			return {
				id: post.id,
				threadId: post.threadId ?? post.id,
				courseId: post.courseId,
				course: titles.get(post.courseId) ?? "A course",
				author: post.author?.name ?? "Deleted",
				authorHref: userId ? `/admin/users/${userId}` : null,
				userId,
				team: post.author?.type === "team",
				reply: post.threadId !== null,
				text: post.status === "deleted" ? "This post was deleted." : (post.body ?? ""),
				when: longDate(post.createdAt),
				state: post.status,
				stateLabel:
					post.status === "deleted"
						? "Deleted"
						: post.status === "visible"
							? "Shown"
							: post.hiddenBy === "reports"
								? "Hidden by reports"
								: "Hidden by the team",
				reports:
					standing.length > 0
						? `${standing.length} ${standing.length === 1 ? "report" : "reports"}: ${[
								...new Set(standing.map((report) => REASONS[report.reason] ?? report.reason)),
							].join(", ")}`
						: "",
				blocked: userId !== null && isBlocked.has(userId),
				replyHref: href(tab, { reply: post.id }),
			};
		});
		return {
			tab,
			tabs: TABS.map((item) => ({
				href: href(item.value),
				label: item.label,
				current: item.value === tab,
			})),
			posts: rows,
			blocks: [],
			replying:
				rows.find((row) => row.id === asked.get("reply") && row.state !== "deleted") ?? null,
			teamName,
			moreHref: page.hasMore && page.nextCursor ? href(tab, { after: page.nextCursor }) : null,
			firstHref: cursor ? href(tab) : null,
			done: error ? undefined : doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
