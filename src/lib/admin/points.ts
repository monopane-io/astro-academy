import type { PageContext, PageResult } from "../pages";
/**
 * Settings, Points: points for completing activities, courses and learning
 * paths, a streak of days, and a leaderboard. Monopane keeps these per
 * environment and awards the points itself; this page turns them on and off
 * and sets the values. Owners and admins change them; anyone else signed in
 * sees them as text.
 */
import { AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, mayChange, minutesLeft, signedIn, text } from "./pages";
import { POINTS_PATH } from "./settings";

/** The environment's points settings, as Monopane answers them. */
export interface PointsSettings {
	enabled: boolean;
	leaderboard: boolean;
	pointsPerActivity: number;
	pointsPerCourse: number;
	pointsPerPath: number;
	timeZone: string;
}

export interface PointsData extends AdminPage {
	canChange: boolean;
	settings: PointsSettings;
	/** Every time zone the runtime knows, for the list. */
	timeZones: string[];
	errors: Record<string, string>;
}

const NUMBERS = ["pointsPerActivity", "pointsPerCourse", "pointsPerPath"] as const;

export function pointsPage(context: PageContext): Promise<PageResult<PointsData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.points_settings.manage");
		let error: string | undefined;
		const errors: Record<string, string> = {};
		if (context.request.method === "POST" && canChange) {
			const form = await context.request.formData();
			const body: Record<string, unknown> = {
				enabled: form.get("enabled") === "on",
				leaderboard: form.get("leaderboard") === "on",
				timeZone: text(form, "timeZone"),
			};
			for (const name of NUMBERS) {
				const value = Number(text(form, name));
				if (!Number.isInteger(value) || value < 0 || value > 1000) {
					errors[name] = "A whole number from 0 to 1,000.";
				}
				body[name] = value;
			}
			if (Object.keys(errors).length === 0) {
				try {
					await api.send("PUT", "/points-settings", body);
					return go(context, POINTS_PATH, "Saved: the academy shows it now");
				} catch (failure) {
					if (!(failure instanceof AdminRequestFailed)) throw failure;
					error = failure.message;
				}
			}
		}
		return {
			canChange,
			settings: await api.get<PointsSettings>("/points-settings"),
			timeZones: ["UTC", ...Intl.supportedValuesOf("timeZone").filter((zone) => zone !== "UTC")],
			errors,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
