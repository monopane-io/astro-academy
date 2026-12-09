import { describe, expect, it } from "vitest";
import { AGENT_PAGE, agentSetups, connectorUrl, serverName } from "../../src/lib/agent";
import { isShareablePage, pageCacheControl } from "../../src/lib/caching";
import { buildCatalog, catalogText } from "../../src/lib/catalog";
import { pageLanguage } from "../../src/lib/i18n";

describe("connecting a user's agent", () => {
	it("gives the project's connector address", () => {
		expect(connectorUrl("https://api.monopane.io/", "prj_abc")).toBe(
			"https://api.monopane.io/projects/prj_abc/learn/mcp",
		);
	});

	it("gives /mcp on the site's own address when Monopane serves its production", () => {
		expect(connectorUrl("https://api.monopane.io", "prj_abc", "https://learn.acme.com")).toBe(
			"https://learn.acme.com/mcp",
		);
		expect(connectorUrl("https://api.monopane.io", "prj_abc", "https://acme.monopane.dev/")).toBe(
			"https://acme.monopane.dev/mcp",
		);
		expect(connectorUrl("https://api.monopane.io", "prj_abc", null)).toBe(
			"https://api.monopane.io/projects/prj_abc/learn/mcp",
		);
	});

	it("names the server after the site", () => {
		expect(serverName("Acme Academy")).toBe("acme-academy");
		expect(serverName("École d'été!")).toBe("ecole-d-ete");
		expect(serverName("***")).toBe("academy");
	});

	it("lays out each agent's settings with the address and key, saying where in the page's language", () => {
		const setups = agentSetups(
			{
				name: "acme-academy",
				url: "https://api.example/projects/p/learn/mcp",
				key: "mpk_live_secret",
			},
			pageLanguage("en").t,
		);
		expect(setups[0]?.where).toBe("Run in a terminal");
		expect(setups.map((s) => s.client)).toEqual([
			"Claude Code",
			"Claude Desktop",
			"Cursor",
			"VS Code",
		]);
		expect(setups[0]?.text).toBe(
			'claude mcp add --transport http acme-academy https://api.example/projects/p/learn/mcp --header "Authorization: Bearer mpk_live_secret"',
		);
		const desktop = JSON.parse(setups[1]?.text ?? "");
		expect(desktop.mcpServers["acme-academy"].args).toContain(
			"https://api.example/projects/p/learn/mcp",
		);
		expect(desktop.mcpServers["acme-academy"].env.AUTHORIZATION).toBe("Bearer mpk_live_secret");
		const cursor = JSON.parse(setups[2]?.text ?? "");
		expect(cursor.mcpServers["acme-academy"]).toEqual({
			url: "https://api.example/projects/p/learn/mcp",
			headers: { Authorization: "Bearer mpk_live_secret" },
		});
		const vscode = JSON.parse(setups[3]?.text ?? "");
		expect(vscode.servers["acme-academy"].type).toBe("http");
	});

	it("is never kept by a cache, for anyone", () => {
		expect(isShareablePage(AGENT_PAGE)).toBe(false);
		for (const method of ["GET", "POST"]) {
			expect(
				pageCacheControl({
					method,
					pathname: AGENT_PAGE,
					status: 200,
					signedIn: true,
					setsCookie: false,
					languages: false,
				}),
			).toBe("private, no-store");
		}
	});

	it("is named in the catalogue for agents", () => {
		const catalog = buildCatalog({
			name: "Acme",
			description: "Learn Acme.",
			origin: "https://learn.example.com",
			courses: [],
			paths: [],
			isPaid: () => false,
			connector: {
				url: "https://api.example/projects/p/learn/mcp",
				keys: `https://learn.example.com${AGENT_PAGE}`,
			},
		});
		expect(catalog.connector).toEqual({
			url: "https://api.example/projects/p/learn/mcp",
			auth: "bearer",
			authMethods: ["bearer"],
			keys: "https://learn.example.com/my-learning/agent",
		});
		expect(catalogText(catalog)).toContain(
			"[MCP connector](https://api.example/projects/p/learn/mcp)",
		);
	});
});
