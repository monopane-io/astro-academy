/**
 * Connecting a person's own AI agent to the academy.
 *
 * Monopane gives each project a connector for its users: an MCP server at
 * `<API>/projects/<project>/learn/mcp` that an agent (Claude, Cursor, VS Code's
 * assistant ...) uses to find the academy's courses, teach the person one
 * lesson at a time, take quizzes with them and record their progress. It
 * takes the person's own key, which the "Connect your agent" page makes for
 * them (`/my-learning/agent`, lib/pages.ts): a key that acts as that person
 * only, shown once, and good until they revoke it there.
 *
 * Nothing here holds a key; these functions only lay out what the page shows.
 */

/** The page where a signed-in person makes and revokes their agent's keys. */
export const AGENT_PAGE = "/my-learning/agent";

/** What a key is called when the person leaves the name empty. */
export const DEFAULT_KEY_NAME = "My AI agent";

/** The address of the project's connector for its users. */
export function connectorUrl(apiUrl: string, projectId: string): string {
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
	/** Where it goes: "Run in a terminal", "In ~/.cursor/mcp.json". */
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
export function agentSetups(input: { name: string; url: string; key: string }): AgentSetup[] {
	const { name, url, key } = input;
	const authorization = `Bearer ${key}`;
	return [
		{
			client: "Claude Code",
			where: "Run in a terminal",
			text: `claude mcp add --transport http ${name} ${url} --header "Authorization: ${authorization}"`,
		},
		{
			client: "Claude Desktop",
			where: "In claude_desktop_config.json (Settings, Developer, Edit config), then restart it",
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
			where: "In ~/.cursor/mcp.json",
			text: json({ mcpServers: { [name]: { url, headers: { Authorization: authorization } } } }),
		},
		{
			client: "VS Code",
			where: "In .vscode/mcp.json, or your user settings' MCP servers",
			text: json({
				servers: { [name]: { type: "http", url, headers: { Authorization: authorization } } },
			}),
		},
	];
}
