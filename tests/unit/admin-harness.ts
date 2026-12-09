/**
 * An admin page run without a browser or a server: a page context for a
 * signed-in admin, and Monopane as a table of answers. Every request the
 * page makes is recorded, so a test can say what was sent and what was not.
 */
import { vi } from "vitest";
import type { Config } from "../../src/lib/config";
import { pageLanguage } from "../../src/lib/i18n";
import type { PageContext } from "../../src/lib/pages";

const API_URL = "https://api.example.test";
const PROJECT_PATH = "/projects/prj_test";

export interface Call {
	method: string;
	/** Under the project, without the query: `/courses/crs_1`. */
	path: string;
	query: URLSearchParams;
	body: unknown;
}

type Answer = unknown | ((call: Call) => unknown);

export const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Monopane refusing, as it answers. */
export const refusal = (status: number, message: string, code?: string) =>
	json({ error: { message, code } }, status);

/** One page of a list, the whole of it. */
export const list = (data: unknown[]) => ({ data, nextCursor: null, hasMore: false });

/**
 * Monopane answering by `"METHOD /path"`. The project itself (`GET ""`)
 * answers with `permissions` unless the table says otherwise; anything not in
 * the table is a 404. An answer that is a function is called with the request;
 * a Response is sent as it is; `undefined` is a 204.
 */
export function monopane(answers: Record<string, Answer>, permissions: string[] = []): Call[] {
	const calls: Call[] = [];
	vi.stubGlobal("fetch", async (input: string, init: RequestInit = {}) => {
		const url = new URL(input);
		const method = init.method ?? "GET";
		const path = url.pathname.slice(PROJECT_PATH.length);
		const call = {
			method,
			path,
			query: url.searchParams,
			body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
		};
		calls.push(call);
		const key = `${method} ${path}`;
		if (!(key in answers)) {
			return key === "GET " ? json({ id: "prj_test", permissions }) : refusal(404, "Not found");
		}
		const answer = answers[key];
		const reply = typeof answer === "function" ? answer(call) : answer;
		if (reply instanceof Response) return reply;
		return reply === undefined ? new Response(null, { status: 204 }) : json(reply);
	});
	return calls;
}

/** The context Astro hands a page at `path`, signed in as an admin; posted when `form` is given. */
export function adminPage(
	path: string,
	options: {
		form?: Record<string, string | File>;
		params?: Record<string, string>;
		config?: Partial<Config>;
	} = {},
): PageContext {
	const url = new URL(path, "https://academy.example.com");
	let body: FormData | undefined;
	if (options.form) {
		body = new FormData();
		for (const [name, value] of Object.entries(options.form)) body.set(name, value);
	}
	return {
		url,
		request: new Request(url, { method: body ? "POST" : "GET", body }),
		params: options.params ?? {},
		locals: {
			// The admin area is in English.
			...pageLanguage("en"),
			admin: { token: "mpa_test", expires: Date.now() + 60 * 60 * 1000, email: "ann@acme.com" },
			config: {
				projectId: "prj_test",
				apiUrl: API_URL,
				authMode: "demo",
				template: null,
				previewUrl: null,
				...options.config,
			} as Config,
			settings: {
				features: { dispatches: true },
				signIn: { emailLink: false },
				language: "en",
				languages: ["en", "fr"],
			},
		},
		cookies: { get: () => undefined, set: () => {}, delete: () => {} },
		redirect: (to: string, status = 302) =>
			new Response(null, { status, headers: { Location: to } }),
		rewrite: (to: string) => new Response(null, { status: 404, headers: { "X-Rewrite": to } }),
	} as unknown as PageContext;
}

/** Where a page's reply sends the browser. */
export const location = (result: { response?: Response }) =>
	result.response?.headers.get("Location") ?? null;
