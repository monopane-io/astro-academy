/**
 * Settings, Approval: whether publishing waits for an owner's or admin's
 * approval (Content, Review). Monopane keeps it for the whole project.
 * Whoever holds `project.content_approval.manage` changes it; anyone else
 * signed in sees it as text.
 */
import type { PageContext, PageResult } from "../pages";
import {
	type AdminPage,
	doneMessage,
	go,
	handle,
	mayChange,
	minutesLeft,
	projectOf,
	signedIn,
} from "./pages";
import { APPROVAL_PATH } from "./settings";

export interface ApprovalData extends AdminPage {
	canChange: boolean;
	enabled: boolean;
}

export function approvalPage(context: PageContext): Promise<PageResult<ApprovalData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.content_approval.manage");
		const result = canChange
			? await handle(context, async (form) => {
					const on = form.get("enabled") === "on";
					// Only this field is sent: the name beside it would ask for the whole project.
					await api.send("PATCH", "", { contentApproval: on });
					return go(
						context,
						APPROVAL_PATH,
						on
							? "Saved: publishing waits for approval"
							: "Saved: publishing no longer waits for approval",
					);
				})
			: {};
		if (result instanceof Response) return result;
		// Read here, not from `adminApproval`, which is off when the read fails.
		const project = await projectOf<{ contentApproval?: boolean; permissions?: string[] }>(api);
		return {
			canChange,
			enabled: project.contentApproval === true,
			error: result.error,
			done: doneMessage(context),
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
