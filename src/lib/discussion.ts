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
 */
import {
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

export const REPORT_REASONS = [
	{ value: "spam", label: "Spam or advertising" },
	{ value: "abusive", label: "Abusive or unkind" },
	{ value: "off_topic", label: "Not about this course" },
	{ value: "other", label: "Something else" },
];

/** Monopane's refusals, as the person reads them. */
const REFUSALS: Record<string, string> = {
	DISCUSSION_CLOSED: "This discussion is closed to new posts.",
	DISCUSSION_BLOCKED:
		"The academy has stopped you from posting in its discussions. You can still read them.",
	ENROLLMENT_DROPPED: "You are no longer enrolled in this course.",
	USER_DEACTIVATED: "Your access to the academy has ended.",
	POSTING_TOO_FAST: "You have posted a lot in the last hour. Wait a while, then try again.",
	ALREADY_REPORTED: "You have already reported this post. The academy will look at it.",
	OWN_POST: "You cannot report your own post.",
	NOT_FOUND: "That post is no longer there.",
};

const refusal = (code: string) =>
	REFUSALS[code] ?? "That did not work. Check what you wrote and try again.";

const DONE: Record<string, string> = {
	posted: "Posted",
	edited: "Post changed",
	deleted: "Post deleted",
	reported: "Thank you. The academy will look at this post.",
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

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });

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
): PostView {
	const mine = post.mine === true;
	const shown = post.status !== "deleted" && post.body !== null;
	return {
		id: post.id,
		author: post.author?.name ?? null,
		team: post.author?.type === "team",
		when: DAY.format(new Date(post.createdAt)),
		edited: post.editedAt !== null,
		state: post.status,
		note:
			post.status === "deleted"
				? "This post was deleted."
				: post.status === "hidden"
					? mine
						? "The academy has hidden this post: only you and the academy see it."
						: "Hidden by the academy."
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
 * The view of what Monopane answered, for the page at `here`. `lessons`
 * names each thread's lesson, on a page that shows several lessons' threads.
 */
export function discussionView(
	read: DiscussionRead,
	url: URL,
	opts: {
		lessons?: Map<string, { title: string; href: string }>;
		moreHref?: string | null;
		error?: string | null;
		typed?: DiscussionView["typed"];
	} = {},
): DiscussionView {
	const here = `${url.pathname}${url.search}`;
	const open = url.searchParams;
	const done = open.get("done");
	return {
		threads: read.data.map((thread: DiscussionThread) => ({
			...postView(thread, open, here, read.canPost),
			replies: thread.replies.map((reply) => postView(reply, open, here, read.canPost)),
			lesson: thread.lessonId ? (opts.lessons?.get(thread.lessonId) ?? null) : null,
			replying: read.canPost && open.get("reply") === thread.id,
			replyHref: opening(here, "reply", thread.id),
		})),
		canPost: read.canPost,
		closed: read.canPost
			? null
			: read.discussion === "read_only"
				? "This discussion is closed to new posts. You can still read it."
				: "You can read this discussion, but not post in it.",
		here: `${bare(here)}#discussion`,
		moreHref: opts.moreHref ?? null,
		done: done ? (DONE[done] ?? null) : null,
		error: opts.error ?? null,
		typed: opts.typed ?? null,
	};
}

/** A course whose discussion is on: open, or read only. */
export const discussionOn = (course: object) => {
	// `discussion` is newer than some versions of the SDK's types.
	const setting = (course as { discussion?: string }).discussion;
	return setting === "open" || setting === "read_only";
};

/** Whether a form sent to the page is about its discussion. */
export const isDiscussionForm = (form: FormData) =>
	String(form.get("do") ?? "").startsWith("discussion-");

/**
 * Carries out a discussion form as the enrollment's user. Returns where to go
 * once it is done, or why it was not, with what they typed.
 */
export async function discussionAction(
	enrollmentId: string,
	form: FormData,
	here: URL,
	lessonId: string | null,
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
			reason: String(form.get("reason") ?? "other"),
			...(note ? { note } : {}),
		});
		done = "reported";
	} else {
		return { error: refusal(""), typed: null };
	}
	if (refused) {
		return {
			error: refusal(refused),
			typed: task === "discussion-post" ? { replyTo, body } : null,
		};
	}
	const back = new URL(bare(`${here.pathname}${here.search}`), here);
	back.searchParams.set("done", done);
	return { redirect: `${back.pathname}${back.search}#${anchor ? `post-${anchor}` : "discussion"}` };
}
