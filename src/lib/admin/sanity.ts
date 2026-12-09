/**
 * Settings, Sanity: the academy's header links, call to action and logo read
 * from the company's own Sanity, so a change its team makes to the website's
 * menu reaches the academy within five minutes. Monopane keeps the query and
 * reads it; a query whose result breaks the rules (https addresses, at most
 * six links, plain-text labels) is refused with the reason, and when Sanity
 * fails later the header keeps what it read last. "Test" reads the query and
 * shows what the header would show, saving nothing. Disconnecting goes back
 * to the links in Settings, Academy, Header.
 *
 * Only an academy Monopane runs from a template reads Sanity. Owners and
 * admins change it; anyone else signed in sees it as text.
 */
import type { PageContext, PageResult } from "../pages";
import type { Navigation } from "../settings";
import { AdminRequestFailed } from "./api";
import { type AdminPage, doneMessage, go, mayChange, minutesLeft, signedIn, text } from "./pages";
import { SANITY_PATH } from "./settings";

/** A query to start from, written against a schema the company may not have. */
export const EXAMPLE_QUERY =
	'*[_type == "settings"][0]{ "logo": logo.asset->url, "links": links[]{ label, url }, "cta": cta{ label, url } }';

/** Sanity's dated API versions never change: this one is given to a new source. */
export const API_VERSION = "v2025-02-19";

/** What the header shows from Sanity. */
export interface Sourced {
	navigation: Navigation;
	logoUrl: string | null;
}

/** The source as Monopane answers it. */
export interface Source {
	projectId: string;
	dataset: string;
	apiVersion: string;
	query: string;
	hasToken: boolean;
	result: Sourced;
	fetchedAt: string;
	error: string | null;
}

export interface SanityData extends AdminPage {
	canChange: boolean;
	/** False when the academy runs as its own code: its header is in its code. */
	onTemplate: boolean;
	source: Source | null;
	/** What the form shows. */
	values: { projectId: string; dataset: string; apiVersion: string; query: string };
	/** What a Test read. */
	tried: Sourced | null;
}

/** What the form sends: the read token only when one is typed, or removed. */
function sourceFrom(form: FormData) {
	const token = text(form, "token");
	return {
		projectId: text(form, "projectId"),
		dataset: text(form, "dataset"),
		apiVersion: text(form, "apiVersion"),
		query: text(form, "query"),
		...(token ? { token } : form.get("removeToken") === "on" ? { token: null } : {}),
	};
}

export function sanityPage(context: PageContext): Promise<PageResult<SanityData>> {
	return signedIn(context, async (api, session) => {
		const canChange = await mayChange(context, "project.template_settings.manage");
		let error: string | undefined;
		let tried: Sourced | null = null;
		let typed: SanityData["values"] | null = null;
		if (context.request.method === "POST" && canChange) {
			const form = await context.request.formData();
			const action = text(form, "do");
			const sent = sourceFrom(form);
			try {
				if (action === "disconnect") {
					await api.send("DELETE", "/navigation-source");
					return go(context, SANITY_PATH, "Disconnected: the header shows the links in Settings");
				}
				if (form.has("test")) {
					typed = sent;
					tried = await api.send<Sourced>("POST", "/navigation-source/test", sent);
				} else {
					await api.send("PUT", "/navigation-source", sent);
					return go(context, SANITY_PATH, "Saved: the header reads its links from Sanity");
				}
			} catch (failure) {
				if (!(failure instanceof AdminRequestFailed)) throw failure;
				error = failure.message;
				typed = sent;
			}
		}
		let source: Source | null = null;
		let onTemplate = true;
		try {
			source = await api.get<Source>("/navigation-source");
		} catch (failure) {
			if (!(failure instanceof AdminRequestFailed) || failure.status !== 404) throw failure;
			onTemplate = failure.code !== "NOT_ON_A_TEMPLATE";
		}
		return {
			canChange,
			onTemplate,
			source,
			values: typed ?? {
				projectId: source?.projectId ?? "",
				dataset: source?.dataset ?? "production",
				apiVersion: source?.apiVersion ?? API_VERSION,
				query: source?.query ?? EXAMPLE_QUERY,
			},
			tried,
			done: doneMessage(context),
			error,
			minutesLeft: minutesLeft(session.expires),
		};
	});
}
