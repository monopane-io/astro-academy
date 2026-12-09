import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { expect, test } from "@playwright/test";

/**
 * An agent that adds the academy's connector by its address alone. The
 * agent's client (this test) finds the sign-in from the connector's 401,
 * registers and asks to connect; Monopane sends the person to this site's
 * connect page, which signs them in and asks; allowed, the client's code
 * gives a token that acts as the person at the connector, until they
 * disconnect the agent on Connect your agent. The client's return address is
 * served by this test's own node:http server, not the browser's route.
 *
 * Needs the API given this site's address as its connect page
 * (CONNECT_LOCAL_ADDRESS), which the starter job does: elsewhere the test
 * skips itself, unless CONNECT_TEST=required.
 */

const AGENT_PAGE = "/my-learning/agent";
const RETURN = "http://127.0.0.1:9471/callback";

// The agent's own page, where the person comes back with the answer: a server
// of this test's, since a route does not see the redirect that leads there.
const agent = createServer((_request, response) => {
	response.writeHead(200, { "Content-Type": "text/html" });
	response.end("<title>Back at the agent</title>");
});
test.beforeAll(async () => {
	await new Promise<void>((listening) => agent.listen(9471, "127.0.0.1", listening));
});
test.afterAll(() => {
	agent.close();
});

/** An address Monopane named, on the API as this machine reaches it. */
function local(address: string, api: string): string {
	const url = new URL(address);
	return `${api}${url.pathname}${url.search}`;
}

/** The connector's tool list with a token, as the agent would ask. */
async function listTools(connector: string, token?: string) {
	const response = await fetch(connector, {
		method: "POST",
		headers: {
			...(token ? { Authorization: `Bearer ${token}` } : {}),
			"Content-Type": "application/json",
			Accept: "application/json, text/event-stream",
		},
		body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
	});
	return { status: response.status, text: await response.text(), headers: response.headers };
}

test("an agent added by its address is allowed here, learns as the person, and is disconnected", async ({
	page,
	request,
}) => {
	test.skip(
		process.env.CONNECT_TEST !== "required",
		"Needs the API given this site's address as its connect page (CONNECT_LOCAL_ADDRESS)",
	);
	test.setTimeout(120_000);

	// --- The client finds the sign-in, as Claude or ChatGPT would --------------
	const catalog = await (await request.get("/catalog.json")).json();
	const connector: string = catalog.connector.url;
	const api = new URL(connector).origin;
	const challenge = await listTools(connector);
	expect(challenge.status).toBe(401);
	const metadataAddress = /resource_metadata="([^"]+)"/.exec(
		challenge.headers.get("www-authenticate") ?? "",
	)?.[1];
	expect(metadataAddress).toBeTruthy();
	const resource = await (await fetch(local(metadataAddress as string, api))).json();
	const issuer = new URL(resource.authorization_servers[0]);
	const server = await (
		await fetch(`${api}/.well-known/oauth-authorization-server${issuer.pathname}`)
	).json();
	expect(server.issuer).toBe(issuer.toString().replace(/\/$/, ""));
	const registered = await (
		await fetch(local(server.registration_endpoint, api), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({ client_name: "Test agent", redirect_uris: [RETURN] }),
		})
	).json();
	const clientId: string = registered.client_id;

	/** The address the client sends the person to, and its verifier. */
	function authorizeAddress(state: string) {
		const verifier = randomBytes(32).toString("base64url");
		const query = new URLSearchParams({
			response_type: "code",
			client_id: clientId,
			redirect_uri: RETURN,
			state,
			code_challenge: createHash("sha256").update(verifier).digest("base64url"),
			code_challenge_method: "S256",
			resource: resource.resource,
		});
		return { address: `${local(server.authorization_endpoint, api)}?${query}`, verifier };
	}
	function token(form: Record<string, string>) {
		return fetch(local(server.token_endpoint, api), {
			method: "POST",
			headers: { "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ client_id: clientId, ...form }),
		});
	}

	// --- The person signs in here and allows it -------------------------------
	const first = authorizeAddress("first");
	await page.goto(first.address);
	await expect(page).toHaveURL(/\/sign-in\?next=%2Fconnect%3Frequest%3Dcgr_/);
	await page.getByLabel("Your name").fill("Ada Lovelace");
	await page.getByLabel("Email address").fill(`connect-${Date.now()}@example.com`);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(/\/connect\?request=cgr_/);
	const connectAddress = page.url();
	await expect(page.locator("[data-connect-request]")).toContainText("Test agent asks to learn at");
	await expect(page.locator("[data-connect-host]")).toHaveAttribute(
		"data-connect-host",
		"127.0.0.1:9471",
	);
	await expect(page.locator("[data-connect-unverified]")).toBeVisible();

	// Never kept, never inside another page, and never allowed from elsewhere.
	const reply = await page.request.get(connectAddress);
	expect(reply.headers()["cache-control"]).toBe("private, no-store");
	expect(reply.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
	const forged = await page.request.post(connectAddress, {
		headers: { Origin: "https://elsewhere.example" },
		form: { do: "allow" },
	});
	expect(forged.status()).toBe(403);

	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:9471\/callback\?/);
	const back = new URL(page.url());
	expect(back.searchParams.get("state")).toBe("first");
	expect(back.searchParams.get("iss")).toBe(server.issuer);
	const code = back.searchParams.get("code") as string;

	// --- The client's token acts as the person at the connector ---------------
	const exchanged = await token({
		grant_type: "authorization_code",
		code,
		redirect_uri: RETURN,
		code_verifier: first.verifier,
		resource: resource.resource,
	});
	expect(exchanged.status).toBe(200);
	const tokens = await exchanged.json();
	const tools = await listTools(connector, tokens.access_token);
	expect(tools.status, tools.text).toBe(200);
	expect(tools.text).toContain("search_courses");
	const renewed = await token({ grant_type: "refresh_token", refresh_token: tokens.refresh_token });
	expect(renewed.status).toBe(200);
	const second = await renewed.json();
	expect((await listTools(connector, second.access_token)).status).toBe(200);

	// The request was answered: it shows as ended.
	await page.goto(connectAddress);
	await expect(page.locator("[data-connect-ended]")).toBeVisible();

	// --- Refused, the client hears so -----------------------------------------
	await page.goto(authorizeAddress("second").address);
	await expect(page).toHaveURL(/\/connect\?request=cgr_/);
	await page.getByRole("button", { name: "Deny" }).click();
	await expect(page).toHaveURL(/^http:\/\/127\.0\.0\.1:9471\/callback\?/);
	expect(new URL(page.url()).searchParams.get("error")).toBe("access_denied");

	// --- Connect your agent lists it, and disconnects it ----------------------
	await page.goto(AGENT_PAGE);
	const row = page.locator("[data-connected-agents] li").filter({ hasText: "Test agent" });
	await expect(row).toBeVisible();
	await expect(row).toContainText("127.0.0.1:9471");
	await row.getByRole("button", { name: "Disconnect Test agent" }).click();
	const question = page.getByRole("alertdialog", { name: "Disconnect Test agent?" });
	await question.getByRole("button", { name: "Disconnect", exact: true }).click();
	await expect(page).toHaveURL(`${AGENT_PAGE}?done=disconnected`);
	await expect(page.getByText("The agent is disconnected.")).toBeVisible();
	await expect(page.getByText("No agents connected")).toBeVisible();
	expect((await listTools(connector, second.access_token)).status).toBe(401);
	expect(
		(await token({ grant_type: "refresh_token", refresh_token: second.refresh_token })).status,
	).toBe(400);
});
