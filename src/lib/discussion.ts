/**
 * A course's discussion, as the lesson page and the course's Discussion page
 * show it: threads, each started on a lesson or on the course as a whole,
 * and their replies, one level deep. People enrolled post, reply, edit and
 * delete their own posts and report others'; Monopane decides who may, and
 * keeps the academy's team in charge (the admin area's Discussions page).
 *
 * A post is plain text: it is shown as text, its line breaks kept, and a web
 * address in it becomes a link that search engines do not follow. Every
 * change is a form post with a `do` field, answered with a redirect back to
 * the post, so it works with no script at all; Edit, Reply and Report open
 * their form in place through the address (`?edit=`, `?reply=`, `?report=`).
 * Its words and dates are in the page's language (`t`, `words`).
 */
import { dateLocale } from "./format";
import type { MessageKey, Translate, Words } from "./i18n";
import {
	type Course,
	type CreateDiscussionReport,
	type DiscussionPost,
	type DiscussionRead,
	type DiscussionThread,
	deletePost,
	editPost,
	postInDiscussion,
	reportPost,
} from "./monopane";

/** A piece of a post's text: words, or a web address shown as a link. */
export type Piece = { text: string; href?: string };

export interface PostView {
	id: string;
	/** Who wrote it; null on a post the academy hid or someone deleted. */
	author: string | null;
	/** Written by the academy's team. */
	team: boolean;
	/** "8 December 2026". */
	when: string;
	edited: boolean;
	state: DiscussionPost["status"];
	/** What stands in for a post that is not shown, or says it is hidden from others. */
	note: string | null;
	pieces: Piece[];
	/** The text as written, for its edit form. */
	body: string;
	mine: boolean;
	canEdit: boolean;
	canReport: boolean;
	reported: boolean;
	/** Its form is open: the address asks for it. */
	editing: boolean;
	reporting: boolean;
	/** Where its Edit and Report lines go. */
	editHref: string;
	reportHref: string;
}

export interface ThreadView extends PostView {
	replies: PostView[];
	/** The lesson it was started on, on the course's page; null on a lesson's own page or for the course as a whole. */
	lesson: { title: string; href: string } | null;
	replying: boolean;
	replyHref: string;
}

export interface DiscussionView {
	threads: ThreadView[];
	/** The person may post now. */
	canPost: boolean;
	/** Why they cannot, when they cannot. */
	closed: string | null;
	/** Where a form's Cancel goes: the page without an open form. */
	here: string;
	moreHref: string | null;
	done: string | null;
	error: string | null;
	/** What the person typed, kept when it could not be posted, and which form it was. */
	typed: { replyTo: string | null; body: string } | null;
}

/** Why a post is reported: the choices of the report form. */
export const reportReasons = (t: Translate) => [
	{ value: "spam", label: t("discussion.reasonSpam") },
	{ value: "abusive", label: t("discussion.reasonAbusive") },
	{ value: "off_topic", label: t("discussion.reasonOffTopic") },
	{ value: "other", label: t("discussion.reasonOther") },
];

/** Monopane's refusals, as the person reads them. */
const REFUSALS: Record<string, MessageKey> = {
	DISCUSSION_CLOSED: "discussion.refusedClosed",
	DISCUSSION_BLOCKED: "discussion.refusedBlocked",
	ENROLLMENT_DROPPED: "discussion.refusedDropped",
	USER_DEACTIVATED: "discussion.refusedDeactivated",
	POSTING_TOO_FAST: "discussion.refusedTooFast",
	ALREADY_REPORTED: "discussion.refusedAlreadyReported",
	OWN_POST: "discussion.refusedOwnPost",
	NOT_FOUND: "discussion.refusedNotFound",
};

const refusal = (code: string, t: Translate) =>
	t(Object.hasOwn(REFUSALS, code) ? (REFUSALS[code] as MessageKey) : "discussion.refusedOther");

const DONE: Record<string, MessageKey> = {
	posted: "discussion.donePosted",
	edited: "discussion.doneEdited",
	deleted: "discussion.doneDeleted",
	reported: "discussion.doneReported",
};

/** Web addresses in plain text: up to a space, without the punctuation that ends a sentence. */
const ADDRESS = /https?:\/\/[^\s<>"]+/g;

export function piecesOf(text: string): Piece[] {
	const pieces: Piece[] = [];
	let at = 0;
	for (const match of text.matchAll(ADDRESS)) {
		const href = match[0].replace(/[.,;:!?)\]'"]+$/, "");
		const start = match.index ?? 0;
		if (start > at) pieces.push({ text: text.slice(at, start) });
		pieces.push({ text: href, href });
		at = start + href.length;
	}
	if (at < text.length) pieces.push({ text: text.slice(at) });
	return pieces;
}

/** The page's address with no form open and no message. */
function bare(here: string): string {
	const url = new URL(here, "http://site");
	for (const name of ["edit", "reply", "report", "done"]) url.searchParams.delete(name);
	return `${url.pathname}${url.search}`;
}

/** The page's address with one post's form open, at that post. */
function opening(here: string, key: string, postId: string): string {
	const url = new URL(bare(here), "http://site");
	url.searchParams.set(key, postId);
	return `${url.pathname}${url.search}#post-${postId}`;
}

function postView(
	post: DiscussionPost,
	open: URLSearchParams,
	here: string,
	canPost: boolean,
	{ t, lang }: Words,
): PostView {
	const mine = post.mine === true;
	const shown = post.status !== "deleted" && post.body !== null;
	return {
		id: post.id,
		author: post.author?.name ?? null,
		team: post.author?.type === "team",
		when: new Intl.DateTimeFormat(dateLocale(lang), {
			day: "numeric",
			month: "long",
			year: "numeric",
		}).format(new Date(post.createdAt)),
		edited: post.editedAt !== null,
		state: post.status,
		note:
			post.status === "deleted"
				? t("discussion.postDeleted")
				: post.status === "hidden"
					? mine
						? t("discussion.hiddenMine")
						: t("discussion.hidden")
					: null,
		pieces: shown ? piecesOf(post.body ?? "") : [],
		body: post.body ?? "",
		mine,
		canEdit: mine && shown && canPost,
		canReport: !mine && post.status === "visible",
		reported: post.reportedByMe === true,
		editing: mine && open.get("edit") === post.id,
		reporting: !mine && open.get("report") === post.id,
		editHref: opening(here, "edit", post.id),
		reportHref: opening(here, "report", post.id),
	};
}

/**
 * The view of what Monopane answered, for the page at `here`, in its
 * language (`words`). `lessons` names each thread's lesson, on a page that
 * shows several lessons' threads.
 */
export function discussionView(
	read: DiscussionRead,
	url: URL,
	opts: {
		lessons?: Map<string, { title: string; href: string }>;
		moreHref?: string | null;
		error?: string | null;
		typed?: DiscussionView["typed"];
	},
	words: Words,
): DiscussionView {
	const { t } = words;
	const here = `${url.pathname}${url.search}`;
	const open = url.searchParams;
	const done = open.get("done");
	return {
		threads: read.data.map((thread: DiscussionThread) => ({
			...postView(thread, open, here, read.canPost, words),
			replies: thread.replies.map((reply) => postView(reply, open, here, read.canPost, words)),
			lesson: thread.lessonId ? (opts.lessons?.get(thread.lessonId) ?? null) : null,
			replying: read.canPost && open.get("reply") === thread.id,
			replyHref: opening(here, "reply", thread.id),
		})),
		canPost: read.canPost,
		closed: read.canPost
			? null
			: read.discussion === "read_only"
				? t("discussion.readOnly")
				: t("discussion.cannotPost"),
		here: `${bare(here)}#discussion`,
		moreHref: opts.moreHref ?? null,
		done: done && Object.hasOwn(DONE, done) ? t(DONE[done] as MessageKey) : null,
		error: opts.error ?? null,
		typed: opts.typed ?? null,
	};
}

/** A course whose discussion is on: open, or read only. */
export const discussionOn = ({ discussion }: { discussion?: Course["discussion"] }) =>
	discussion === "open" || discussion === "read_only";

/** Whether a form sent to the page is about its discussion. */
export const isDiscussionForm = (form: FormData) =>
	String(form.get("do") ?? "").startsWith("discussion-");

/**
 * Carries out a discussion form as the enrollment's user. Returns where to go
 * once it is done, or why it was not (in the page's words, `t`), with what
 * they typed.
 */
export async function discussionAction(
	enrollmentId: string,
	form: FormData,
	here: URL,
	lessonId: string | null,
	t: Translate,
): Promise<{ redirect: string } | { error: string; typed: DiscussionView["typed"] }> {
	const task = String(form.get("do"));
	const postId = String(form.get("postId") ?? "");
	const body = String(form.get("body") ?? "");
	const replyTo = String(form.get("replyTo") ?? "") || null;
	let refused: string | null;
	let done: string;
	let anchor = postId;
	if (task === "discussion-post") {
		refused = await postInDiscussion(enrollmentId, {
			body,
			...(replyTo ? { replyTo } : lessonId ? { lessonId } : {}),
		});
		done = "posted";
		anchor = replyTo ?? "";
	} else if (task === "discussion-edit") {
		refused = await editPost(enrollmentId, postId, body);
		done = "edited";
	} else if (task === "discussion-delete" && form.get("confirm") === "yes") {
		refused = await deletePost(enrollmentId, postId);
		done = "deleted";
		anchor = "";
	} else if (task === "discussion-report") {
		const note = String(form.get("note") ?? "").trim();
		refused = await reportPost(enrollmentId, postId, {
			// Monopane refuses a reason it does not know.
			reason: String(form.get("reason") ?? "other") as CreateDiscussionReport["reason"],
			...(note ? { note } : {}),
		});
		done = "reported";
	} else {
		return { error: refusal("", t), typed: null };
	}
	if (refused) {
		return {
			error: refusal(refused, t),
			typed: task === "discussion-post" ? { replyTo, body } : null,
		};
	}
	const back = new URL(bare(`${here.pathname}${here.search}`), here);
	back.searchParams.set("done", done);
	return { redirect: `${back.pathname}${back.search}#${anchor ? `post-${anchor}` : "discussion"}` };
}
