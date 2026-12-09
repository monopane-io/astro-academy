/**
 * Connecting a person's own AI agent to the academy.
 *
 * Monopane gives each project a connector for its users: an MCP server at
 * `<API>/projects/<project>/learn/mcp`, and at `/mcp` on each of the
 * project's production addresses when Monopane serves the site, that an agent (Claude, Cursor, VS Code's
 * assistant ...) uses to find the academy's courses, teach the person one
 * lesson at a time, take quizzes with them and record their progress. An
 * agent that adds it by its address alone (Claude, ChatGPT ...) is sent to
 * sign in: Monopane sends the person to this site's connect page
 * (`/connect`), where they allow it as themselves. One that takes a header
 * uses the person's own key, which the "Connect your agent" page makes for
 * them (`/my-learning/agent`, lib/pages.ts): a key that acts as that person
 * only, shown once, and good until they revoke it there. That page lists
 * and disconnects the agents allowed on the connect page too.
 *
 * Nothing here holds a key; these functions only lay out what the page shows.
 */
import type { Translate } from "./i18n";

/** The page where a signed-in person makes and revokes their agent's keys. */
export const AGENT_PAGE = "/my-learning/agent";

/** Where Monopane sends a person to allow an agent that added the connector by its address. */
export const CONNECT_PAGE = "/connect";

/**
 * The address of the project's connector for its users: `/mcp` on the site's
 * own address when Monopane serves it as the project's production (its
 * domain or its address there, `siteOrigin`), otherwise the API's.
 */
export function connectorUrl(
	apiUrl: string,
	projectId: string,
	siteOrigin?: string | null,
): string {
	if (siteOrigin) return `${siteOrigin.replace(/\/+$/, "")}/mcp`;
	return `${apiUrl.replace(/\/+$/, "")}/projects/${encodeURIComponent(projectId)}/learn/mcp`;
}

/** A name for the connector in an agent's settings: the site's name, as a slug. */
export function serverName(siteName: string): string {
	const slug = siteName
		.normalize("NFKD")
		// The accents NFKD split off: "é" becomes "e".
		.replace(/\p{M}/gu, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 40)
		.replace(/-+$/, "");
	return slug || "academy";
}

export interface AgentSetup {
	/** Which agent: "Claude Code". */
	client: string;
	/** Where it goes, in the page's language: "Run in a terminal", "In ~/.cursor/mcp.json". */
	where: string;
	/** What to paste. */
	text: string;
}

const json = (value: unknown) => JSON.stringify(value, null, 2);

/**
 * How to add the connector to the common agents, with the key in place. The
 * key is a header on every request; Claude Desktop reaches a server with a
 * header through `mcp-remote`, run by npx.
 */
export function agentSetups(
	input: { name: string; url: string; key: string },
	t: Translate,
): AgentSetup[] {
	const { name, url, key } = input;
	const authorization = `Bearer ${key}`;
	return [
		{
			client: "Claude Code",
			where: t("agent.whereClaudeCode"),
			text: `claude mcp add --transport http ${name} ${url} --header "Authorization: ${authorization}"`,
		},
		{
			client: "Claude Desktop",
			where: t("agent.whereClaudeDesktop"),
			text: json({
				mcpServers: {
					[name]: {
						command: "npx",
						args: ["-y", "mcp-remote", url, "--header", "Authorization:${AUTHORIZATION}"],
						env: { AUTHORIZATION: authorization },
					},
				},
			}),
		},
		{
			client: "Cursor",
			where: t("agent.whereCursor"),
			text: json({ mcpServers: { [name]: { url, headers: { Authorization: authorization } } } }),
		},
		{
			client: "VS Code",
			where: t("agent.whereVsCode"),
			text: json({
				servers: { [name]: { type: "http", url, headers: { Authorization: authorization } } },
			}),
		},
	];
}
