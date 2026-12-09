#!/usr/bin/env node
/**
 * One-time setup. Run it after putting MONOPANE_PROJECT_ID and
 * MONOPANE_SETUP_API_KEY in .dev.vars:
 *
 *   npm run setup
 *
 * It does two things you would otherwise do by hand:
 *
 *   1. Creates the site's own API key in Monopane, limited to the ten
 *      scopes the site uses. (The console creates unrestricted keys only, so
 *      the scoped key is made through the API with your setup key.)
 *   2. Generates SESSION_SECRET.
 *
 * Both are appended to .dev.vars for local development, and written with the
 * project ID to .prod.vars, ready for `npx wrangler secret bulk .prod.vars`.
 * Neither file is committed. Running it again changes nothing.
 */
import { randomBytes } from "node:crypto";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { client, createApiKey } from "@monopane/sdk";

const SCOPES = [
	"content:read",
	"users:read",
	"users:write",
	"enrollments:read",
	"enrollments:write",
	"progress:write",
	"analytics:read",
	// For selling a course: its price, the order a buyer comes back from paying, and the seats a user bought for a team.
	"offers:read",
	"orders:read",
	"assignments:read",
	// The seats a user bought for their own LMS, and who it sent.
	"dispatches:read",
];

const projectId = process.env.MONOPANE_PROJECT_ID || process.env.MONOPANE_TENANT_ID; // the second is its older name
const setupKey = process.env.MONOPANE_SETUP_API_KEY;
const baseUrl = (process.env.MONOPANE_API_URL || "https://api.monopane.io").replace(/\/+$/, "");

if (!existsSync(".dev.vars")) {
	console.error(
		"There is no .dev.vars yet. Copy .dev.vars.example to .dev.vars and fill in the first two values.",
	);
	process.exit(1);
}
if (!projectId || !setupKey) {
	console.error("Put MONOPANE_PROJECT_ID and MONOPANE_SETUP_API_KEY in .dev.vars first.");
	process.exit(1);
}

let apiKey = process.env.MONOPANE_API_KEY;
let sessionSecret = process.env.SESSION_SECRET;
const added = [];

if (!apiKey) {
	client.setConfig({ baseUrl, auth: () => setupKey });
	const result = await createApiKey({
		path: { projectId },
		body: { name: "Site", mode: "live", scopes: SCOPES },
	});
	if (!result.data) {
		const message = result.error?.error?.message ?? `HTTP ${result.response?.status ?? "error"}`;
		console.error(`Monopane would not create the site's key: ${message}`);
		console.error("MONOPANE_SETUP_API_KEY must be an unrestricted key for MONOPANE_PROJECT_ID.");
		process.exit(1);
	}
	apiKey = result.data.rawKey;
	appendFileSync(
		".dev.vars",
		`\n# The site's own key (ten scopes). Created by npm run setup.\nMONOPANE_API_KEY=${apiKey}\n`,
	);
	added.push(`MONOPANE_API_KEY (new key "Site", scopes: ${SCOPES.join(", ")})`);
}

if (!sessionSecret) {
	sessionSecret = randomBytes(32).toString("hex");
	appendFileSync(".dev.vars", `\nSESSION_SECRET=${sessionSecret}\n`);
	added.push("SESSION_SECRET");
}

// Exactly what the deployed Worker needs, and nothing else: no setup key.
writeFileSync(
	".prod.vars",
	`MONOPANE_API_KEY=${apiKey}\nMONOPANE_PROJECT_ID=${projectId}\nSESSION_SECRET=${sessionSecret}\n`,
	{ mode: 0o600 },
);

console.log(
	added.length > 0
		? `Added to .dev.vars:\n  ${added.join("\n  ")}`
		: ".dev.vars already had MONOPANE_API_KEY and SESSION_SECRET; nothing was created.",
);
console.log("Wrote .prod.vars (the three secrets for the deployed site).");
console.log("Next: npm run seed, then npm run dev.");
