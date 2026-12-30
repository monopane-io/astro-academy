import type { PageContext, PageResult } from "../pages";
/**
 * Settings, AI tutor: whether signed-in people may ask the tutor about the
 * academy's courses, on the catalogue and on each lesson. Monopane keeps the
 * setting per environment and answers only while the academy also has a
 * monthly AI budget, which an owner or admin sets beside it (Settings, AI budget).
 * Owners and admins change it; anyone else signed in sees it as text.
 */
import { AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, mayChange, minutesLeft, signedIn } from "./pages";
import { TUTOR_PATH } from "./settings";

export interface TutorData extends AdminPage {
	canChange: boolean;
	enabled: boolean;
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
				return go(
					context,
					TUTOR_PATH,
					on
						? "Saved: the tutor is on while the academy has an AI budget"
						: "Saved: the tutor is off",
				);
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
			}
		}
		const { enabled } = await api.get<{ enabled: boolean }>("/tutor-settings");
		return {
			canChange,
			enabled,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
