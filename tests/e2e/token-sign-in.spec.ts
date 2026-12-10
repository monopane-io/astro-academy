import { expect, test } from "@playwright/test";

/**
 * Sign-in with a Monopane user token (TOKEN_SIGN_IN=on, src/lib/auth/token.ts),
 * as a test or a monitor would: a user and a token made with the setup key,
 * posted to /auth/token, then a signed-in page. Skipped unless the site has
 * TOKEN_SIGN_IN=on (exported from .dev.vars) and the setup key is given.
 */

const API = process.env.MONOPANE_API_URL ?? "";
const KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";

async function api(method: string, path: string, body?: unknown) {
	const answer = await fetch(`${API}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${await answer.text()}`);
	return answer.status === 204 ? null : answer.json();
}

test.skip(
	process.env.TOKEN_SIGN_IN !== "on" || !API || !KEY || !PROJECT,
	"Needs TOKEN_SIGN_IN=on, MONOPANE_API_URL, MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID",
);

test("a user token signs its user in, once", async ({ page }) => {
	const stamp = Date.now();
	const user = await api("POST", "/users", {
		externalId: `e2e-token-${stamp}`,
		email: `e2e-token-${stamp}@example.dev`,
		displayName: "Token Tester",
	});
	try {
		const { token } = await api("POST", `/users/${user.id}/token`, { expiresIn: 300 });

		// The site reads the user with the token, never its own key: a token
		// whose claims were changed (its signature no longer matches) is refused.
		const [head, body, signature] = token.split(".");
		const claims = JSON.parse(Buffer.from(body, "base64url").toString());
		const forged = `${head}.${Buffer.from(JSON.stringify({ ...claims, iat: claims.iat - 1 })).toString("base64url")}.${signature}`;
		const refused = await page.request.post("/auth/token", {
			form: { token: forged },
			maxRedirects: 0,
		});
		expect(refused.status()).toBe(400);

		const first = await page.request.post("/auth/token", {
			form: { token, next: "/my-learning" },
			maxRedirects: 0,
		});
		expect(first.status()).toBe(303);
		expect(first.headers().location).toMatch(/\/my-learning$/);
		await page.goto("/my-learning");
		await expect(page).toHaveURL(/\/my-learning$/);
		await expect(page.locator("[data-signed-in-as]").first()).toContainText("Token Tester");

		const again = await page.request.post("/auth/token", { form: { token }, maxRedirects: 0 });
		expect(again.status()).toBe(400);
		expect(await again.json()).toEqual({ error: "TOKEN_SIGN_IN_FAILED" });

		const elsewhere = await page.request.post("/auth/token", {
			form: { token },
			headers: { Origin: "https://elsewhere.test" },
			maxRedirects: 0,
		});
		expect(elsewhere.status()).toBe(403);
	} finally {
		await api("DELETE", `/users/${user.id}`);
	}
});
