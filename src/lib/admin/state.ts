/**
 * A course's, module's, lesson's, activity's or path's state as the admin
 * area shows it, and what its publish button does. While the academy asks for
 * approval before publishing, a person who may not approve submits for review
 * instead (`submitsForReview` in pages.ts); review.ts is the Review page.
 */
/** A course's, module's, lesson's, activity's or path's state, as its badge shows it. */
export type State = "draft" | "in_review" | "published";

export const stateOf = (status: string): State =>
	status === "published" || status === "in_review" ? status : "draft";

export const STATES = {
	draft: { label: "Draft", badge: "neutral" },
	in_review: { label: "In review", badge: "primary" },
	published: { label: "Published", badge: "success" },
} as const;

/**
 * The state a part's publish button asks for, from the state it is in.
 * `review`: the person submits for review instead of publishing
 * (`submitsForReview`); for them, a part in review goes back to a draft.
 */
export function flip(state: string, review: boolean): State {
	if (state === "published") return "draft";
	if (state === "in_review") return review ? "draft" : "published";
	return review ? "in_review" : "published";
}

/** Said in place of the button, where a person who may not approve sees a published part. */
export const ADMIN_TAKES_DOWN = "An owner or admin can take this down.";

/** Whether the button is offered: not to take down a published part while approval is asked of someone who may not give it. */
export const canToggle = (state: State, review: boolean): boolean =>
	!(review && state === "published");

/** What a part's publish button says, by the state it is in. */
export function toggleLabel(
	state: State,
	review: boolean,
	publish = "Publish",
	unpublish = "Unpublish",
): string {
	if (state === "published") return unpublish;
	if (state === "in_review") return review ? "Withdraw from review" : publish;
	return review ? "Submit for review" : publish;
}

/** What a part's publish form did, said after it. */
export function toggledMessage(what: string, state: State): string {
	if (state === "published") return `${what} published`;
	if (state === "in_review") return `${what} submitted for review`;
	return `${what} moved back to draft`;
}
