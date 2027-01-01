/**
 * A lab's check endpoint: the part of YOUR product's backend that answers
 * "has this user done this step?" when someone presses "Check my work".
 *
 * Monopane posts JSON to the step's `checkUrl`:
 *
 *   { "projectId", "environment", "userId", "externalId", "activityId", "stepId", "attempt" }
 *
 * `externalId` is your own ID for the person (the one the academy signs them
 * in with). The request carries the header
 *
 *   Monopane-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<body>">
 *
 * made with the environment's check secret (Monopane console, project
 * Settings, "Lab checks"). For a day after the secret is rotated there are two
 * `v1` values, one per secret; accept the request if either matches. Answer
 * with 200 and `{ "passed": true | false, "message": "..." }` (at most 500
 * characters, shown to the user as plain text) within ten seconds. Anything
 * else is shown as "could not check" and the user can press the button again.
 *
 * Run it as it is to try it (Node 20 or later, no dependencies):
 *
 *   LAB_CHECK_SECRET=cksec_... node seed/lab-check-endpoint.mjs
 *
 * then put the address it listens on, reachable over https, as the step's
 * `checkUrl`. In your product, keep `verifyLabCheck` and `labCheckHandler`
 * and write `hasDone` against your own data.
 *
 * For a lab that gives each person a place of their own, start from
 * `lab-backend.mjs` instead, which answers for both:
 * https://monopane.io/docs/labs#your-half-ready-to-copy
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

/** How old a signed request may be, in seconds: older ones are refused, so a copy cannot be replayed later. */
const TOLERANCE_SECONDS = 300;

/**
 * Whether a request is Monopane's: its signature matches one of the secrets
 * (the current one, and the one before it while you rotate) and it is recent.
 */
export function verifyLabCheck(header, body, secrets, now = Date.now()) {
	const parts = String(header ?? "").split(",");
	const t = parts.find((part) => part.startsWith("t="))?.slice(2) ?? "";
	const signatures = parts.filter((part) => part.startsWith("v1=")).map((part) => part.slice(3));
	if (!/^\d+$/.test(t) || Math.abs(now / 1000 - Number(t)) > TOLERANCE_SECONDS) return false;
	return secrets.filter(Boolean).some((secret) => {
		const expected = Buffer.from(createHmac("sha256", secret).update(`${t}.${body}`).digest("hex"));
		return signatures.some((given) => {
			const candidate = Buffer.from(given);
			return candidate.length === expected.length && timingSafeEqual(candidate, expected);
		});
	});
}

/**
 * The endpoint, as a function from a Request to a Response (it runs as it is
 * in a Cloudflare Worker, Deno, Bun, or a Node framework that speaks fetch).
 * `hasDone` gets the request's fields and answers `{ passed, message }`.
 */
export function labCheckHandler({ secrets, hasDone }) {
	return async (request) => {
		if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
		const body = await request.text();
		if (!verifyLabCheck(request.headers.get("Monopane-Signature"), body, secrets)) {
			return new Response("Not signed by Monopane", { status: 401 });
		}
		const check = JSON.parse(body);
		const { passed, message } = await hasDone(check);
		return Response.json({ passed: Boolean(passed), ...(message ? { message } : {}) });
	};
}

/** Where your product's own data is asked. Replace this with real checks. */
async function hasDone({ externalId, stepId }) {
	// For example, for a step "api-key":
	//   const keys = await db.apiKeys.count({ owner: externalId });
	//   return keys > 0
	//     ? { passed: true, message: "Found your API key." }
	//     : { passed: false, message: "No API key yet: make one under Settings, API keys." };
	return {
		passed: false,
		message: `This endpoint does not check "${stepId}" for ${externalId} yet: write hasDone() in lab-check-endpoint.mjs.`,
	};
}

/** Serves a handler with Node's own HTTP server. */
export function serve(handler, port, host = "127.0.0.1") {
	const server = createServer(async (incoming, outgoing) => {
		try {
			const chunks = [];
			for await (const chunk of incoming) chunks.push(chunk);
			const request = new Request(`http://${host}${incoming.url}`, {
				method: incoming.method,
				headers: Object.entries(incoming.headers).flatMap(([name, value]) =>
					typeof value === "string" ? [[name, value]] : [],
				),
				body:
					incoming.method === "GET" || incoming.method === "HEAD"
						? undefined
						: Buffer.concat(chunks),
			});
			const response = await handler(request);
			outgoing.writeHead(response.status, Object.fromEntries(response.headers));
			outgoing.end(Buffer.from(await response.arrayBuffer()));
		} catch {
			// A request cut short, or an error of `hasDone`: the server goes on.
			outgoing.writeHead(500).end();
		}
	});
	return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	const secrets = [process.env.LAB_CHECK_SECRET, process.env.LAB_CHECK_PREVIOUS_SECRET];
	if (!secrets[0]) {
		console.error("Set LAB_CHECK_SECRET to the check secret from Monopane's console.");
		process.exit(1);
	}
	const port = Number(process.env.PORT ?? 8790);
	await serve(labCheckHandler({ secrets, hasDone }), port);
	console.log(`Lab check endpoint on http://127.0.0.1:${port}`);
}
