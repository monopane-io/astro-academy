/**
 * Settings, Writing style: the academy's house style in Markdown (tone,
 * audience, terms to use and avoid). Monopane gives it to the AI that drafts
 * a course from a document and to a coding agent that reads the project, so
 * their words sound like the academy's. Whoever holds
 * `project.writing_instructions.manage` changes it; anyone else signed in does not see the field.
 */
import type { PageContext, PageResult } from "../pages";
import { AdminRequestFailed } from "./api";
import {
	type AdminPage,
	doneMessage,
	go,
	mayChange,
	minutesLeft,
	projectOf,
	signedIn,
} from "./pages";
import { WRITING_STYLE_PATH } from "./settings";

/** The API's limit on the project's writing instructions. */
export const WRITING_STYLE_MAX = 5000;

/** Its own permission: the academy admin's token may not update the project as a whole. */
const WRITING_STYLE_PERMISSION = "project.writing_instructions.manage";

export interface WritingStyleData extends AdminPage {
	canChange: boolean;
	value: string;
}

export function writingStylePage(context: PageContext): Promise<PageResult<WritingStyleData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, WRITING_STYLE_PERMISSION);
		let error: string | undefined;
		let value: string | undefined;
		if (context.request.method === "POST" && canChange) {
			const form = await context.request.formData();
			value = String(form.get("writingInstructions") ?? "").replace(/\r\n?/g, "\n");
			try {
				// Empty clears it: Monopane keeps none as null. Only this field is sent:
				// any other asks `project.update`.
				await api.send("PATCH", "", { writingInstructions: value.trim() === "" ? null : value });
				return go(context, WRITING_STYLE_PATH, "Saved: drafts and agents follow the writing style");
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
			}
		}
		const project = await projectOf<{
			writingInstructions?: string | null;
			permissions?: string[];
		}>(api);
		return {
			canChange,
			value: value ?? project.writingInstructions ?? "",
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
