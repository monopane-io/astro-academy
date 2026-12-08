import { expect, test } from "@playwright/test";

/**
 * Connecting a user's own AI agent (`/my-learning/agent`): a signed-in user
 * makes a key, sees it once with the settings for their agent, the key opens
 * the project's MCP connector for users, and revoking it closes it again.
 * The page is never kept by a cache, and a signed-out visitor is sent to
 * sign in.
 */

const PAGE = "/my-learning/agent";

/** Asks the connector which tools it has, with a key, as the user's agent would. */
async function listTools(url: string, key: string): Promise<{ status: number; text: string }> {
	const response = await fetch(url, {
		method: "POST",
		headers: {
			Authorization: `Bearer ${key}`,
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
	});
	return { status: response.status, text: await response.text() };
}

test("a signed-out visitor is sent to sign in", async ({ page }) => {
	await page.goto(PAGE);
	await expect(page).toHaveURL(/\/sign-in\?next=%2Fmy-learning%2Fagent/);
});

test("a user makes a key for their agent, sees it once, and revokes it", async ({
	page,
	request,
}) => {
	const email = `agent-${Date.now()}@example.com`;
	await page.goto(`/sign-in?next=${encodeURIComponent("/my-learning")}`);
	await page.getByLabel("Your name").fill("Grace Hopper");
	await page.getByLabel("Email address").fill(email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL("/my-learning");

	// My learning leads here.
	const opened = page.waitForResponse((r) => new URL(r.url()).pathname === PAGE);
	await page.locator("[data-agent-link]").click();
	await expect(page).toHaveURL(PAGE);
	expect((await opened).headers()["cache-control"]).toBe("private, no-store");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Connect your agent");
	await expect(page.getByText("No keys yet")).toBeVisible();
	const connector = await page.locator("[data-agent-connector]").inputValue();
	expect(connector).toMatch(/\/projects\/[^/]+\/learn\/mcp$/);

	// The catalogue for agents names the same connector, and this page.
	const catalog = await (await request.get("/catalog.json")).json();
	expect(catalog.connector.url).toBe(connector);
	expect(new URL(catalog.connector.keys).pathname).toBe(PAGE);

	// --- Make a key ------------------------------------------------------------
	await page.getByLabel("Name").fill("Claude Code on my laptop");
	const made = page.waitForResponse(
		(r) => new URL(r.url()).pathname === PAGE && r.request().method() === "POST",
	);
	await page.getByRole("button", { name: "Make a key" }).click();
	const reply = await made;
	expect(reply.status()).toBe(200);
	expect(reply.headers()["cache-control"]).toBe("private, no-store");

	const shown = page.locator("[data-agent-key]");
	await expect(shown).toBeVisible();
	const key = await shown.inputValue();
	expect(key).toMatch(/^mpk_(live|test)_/);
	// The key went nowhere but the page: not into the address.
	expect(page.url()).not.toContain(key);
	for (const client of ["Claude Code", "Claude Desktop", "Cursor", "VS Code"]) {
		const setup = await page.locator(`[data-agent-setup="${client}"]`).inputValue();
		expect(setup).toContain(connector);
		expect(setup).toContain(`Bearer ${key}`);
	}
	const vscode = JSON.parse(await page.locator('[data-agent-setup="VS Code"]').inputValue());
	const server = Object.values(vscode.servers)[0] as {
		url: string;
		headers: Record<string, string>;
	};
	expect(server.url).toBe(connector);

	// The key opens the connector, as this user.
	const tools = await listTools(connector, key);
	expect(tools.status, tools.text).toBe(200);
	expect(tools.text).toContain("search_courses");

	// Seen once: the page read again lists the key by name, never the key.
	const again = await page.request.get(PAGE);
	const html = await again.text();
	expect(html).toContain("Claude Code on my laptop");
	expect(html).not.toContain(key);
	await page.goto(PAGE);
	await expect(page.locator("[data-agent-key]")).toHaveCount(0);
	const row = page.locator("[data-agent-keys] li").filter({ hasText: "Claude Code on my laptop" });
	await expect(row).toBeVisible();

	// A form from elsewhere cannot make one.
	const forged = await page.request.post(PAGE, {
		headers: { Origin: "https://elsewhere.example" },
		form: { do: "create", name: "forged" },
	});
	expect(forged.status()).toBe(403);

	// --- Revoke it -------------------------------------------------------------
	await row.getByRole("button", { name: "Revoke Claude Code on my laptop" }).click();
	// It asks first: cancelling leaves the key working.
	const question = page.getByRole("alertdialog", { name: "Revoke Claude Code on my laptop?" });
	await question.getByRole("button", { name: "Cancel" }).click();
	await expect(question).toBeHidden();
	expect((await listTools(connector, key)).status).toBe(200);
	await row.getByRole("button", { name: "Revoke Claude Code on my laptop" }).click();
	await question.getByRole("button", { name: "Revoke", exact: true }).click();
	await expect(page).toHaveURL(`${PAGE}?done=revoked`);
	await expect(page.getByText("The key is revoked.")).toBeVisible();
	await expect(page.getByText("No keys yet")).toBeVisible();
	expect((await listTools(connector, key)).status).toBe(401);
});
