import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import { createServer, get as httpGet } from "node:http";

/**
 * A stand-in for another LMS that launches courses through LTI 1.3, for the
 * admin test of LMS platforms (tests/e2e/admin.spec.ts). Monopane only calls
 * public https addresses; the API that test runs against is started with
 * LTI_LOCAL_PLATFORM naming this server's origin, which lets it through.
 *
 * What it does, as an LMS would:
 *
 * - `GET /course?login=&target=&sub=`: an LMS course page that starts a
 *   launch of `target` for the person `sub`, by a form post to the tool's
 *   login URL.
 * - `GET /auth`: its authorization endpoint. It signs who the person is
 *   (an id_token, RS256, with the LMS course and its Names and Roles
 *   service) and posts it to the tool's launch URL.
 * - `GET /jwks`: the key it signs with.
 * - `POST /token`: an access token for the tool, once the tool's signed
 *   client assertion checks out against the tool's own keys.
 * - `GET /memberships`: who is in the LMS course (Names and Role
 *   Provisioning Services 2.0), for a request with one of those tokens.
 *
 * Node's own crypto only: nothing to install.
 */

const LEARNER = "http://purl.imsglobal.org/vocab/lis/v2/membership#Learner";
const INSTRUCTOR = "http://purl.imsglobal.org/vocab/lis/v2/membership#Instructor";

/** The people in the LMS course: `sub` is who the LMS says each is. */
export const MEMBERS = [
	{ user_id: "2", name: "Ada Lovelace", email: "ada@example.com", roles: [LEARNER] },
	{ user_id: "3", name: "Grace Hopper", email: "grace@example.com", roles: [LEARNER] },
	{ user_id: "9", name: "Tess Teacher", email: "tess@example.com", roles: [INSTRUCTOR] },
];

export const COURSE = { id: "course-7", title: "Onboarding" };

const base64url = (value) =>
	Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");

const escapeHtml = (value) =>
	String(value).replace(
		/[&<>"']/g,
		(c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
	);

/**
 * GET an http address's JSON. A name under `.localhost` (the project's
 * content address, on this machine) is asked of 127.0.0.1 with its own Host,
 * since not every system resolves such names outside a browser.
 */
function getJson(address) {
	const url = new URL(address);
	const local = url.hostname === "localhost" || url.hostname.endsWith(".localhost");
	return new Promise((resolve, reject) => {
		const request = httpGet(
			{
				host: local ? "127.0.0.1" : url.hostname,
				port: url.port || 80,
				path: `${url.pathname}${url.search}`,
				headers: { Host: url.host, Accept: "application/json" },
			},
			(response) => {
				const chunks = [];
				response.on("data", (chunk) => chunks.push(chunk));
				response.on("end", () => {
					try {
						resolve(JSON.parse(Buffer.concat(chunks).toString()));
					} catch (error) {
						reject(error);
					}
				});
			},
		);
		request.on("error", reject);
	});
}

/** A page that posts `fields` to `action` as soon as it loads. */
const postPage = (title, action, fields) =>
	`<!doctype html><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<h1>${escapeHtml(title)}</h1>
<form id="go" method="post" action="${escapeHtml(action)}">${Object.entries(fields)
		.map(
			([name, value]) =>
				`<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`,
		)
		.join("")}</form>
<script>document.getElementById("go").submit();</script>`;

/**
 * Serve the stand-in on `port` of 127.0.0.1. `toolJwks()` is where the
 * tool's public keys are (its "Public keyset URL"), known once the platform
 * is added. Resolves to the server and what an admin types in for it.
 */
export async function serveLtiPlatform({ port, clientId = "academy-tool", toolJwks }) {
	const origin = `http://127.0.0.1:${port}`;
	const deploymentId = "deployment-1";
	const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const kid = `lms-${randomUUID().slice(0, 8)}`;
	const jwk = { ...publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
	const tokens = new Set();
	/** What the tool asked for, in order: for the test to look at. */
	const seen = [];

	const signJwt = (payload) => {
		const head = `${base64url({ alg: "RS256", typ: "JWT", kid })}.${base64url(payload)}`;
		return `${head}.${sign("sha256", Buffer.from(head), privateKey).toString("base64url")}`;
	};

	/** Whether the tool's client assertion is signed by one of its keys, for us. */
	async function assertionChecks(assertion) {
		const [head, body, signature] = String(assertion).split(".");
		if (!head || !body || !signature) return false;
		const header = JSON.parse(Buffer.from(head, "base64url").toString());
		const claims = JSON.parse(Buffer.from(body, "base64url").toString());
		const keys = (await getJson(toolJwks())).keys ?? [];
		const key = keys.find((k) => k.kid === header.kid);
		if (!key || header.alg !== "RS256") return false;
		const signed = verify(
			"sha256",
			Buffer.from(`${head}.${body}`),
			createPublicKey({ key, format: "jwk" }),
			Buffer.from(signature, "base64url"),
		);
		return (
			signed &&
			claims.iss === clientId &&
			claims.sub === clientId &&
			claims.aud === `${origin}/token` &&
			claims.exp * 1000 > Date.now()
		);
	}

	function idToken({ nonce, target, sub }) {
		const now = Math.floor(Date.now() / 1000);
		const person = MEMBERS.find((member) => member.user_id === sub) ?? MEMBERS[0];
		return signJwt({
			iss: origin,
			aud: clientId,
			sub,
			iat: now,
			exp: now + 60,
			nonce,
			name: person.name,
			email: person.email,
			"https://purl.imsglobal.org/spec/lti/claim/message_type": "LtiResourceLinkRequest",
			"https://purl.imsglobal.org/spec/lti/claim/version": "1.3.0",
			"https://purl.imsglobal.org/spec/lti/claim/deployment_id": deploymentId,
			"https://purl.imsglobal.org/spec/lti/claim/target_link_uri": target,
			"https://purl.imsglobal.org/spec/lti/claim/resource_link": {
				id: "link-1",
				title: "The course",
			},
			"https://purl.imsglobal.org/spec/lti/claim/roles": person.roles,
			"https://purl.imsglobal.org/spec/lti/claim/context": COURSE,
			"https://purl.imsglobal.org/spec/lti-nrps/claim/namesroleservice": {
				context_memberships_url: `${origin}/memberships`,
				service_versions: ["2.0"],
			},
		});
	}

	const server = createServer(async (req, res) => {
		const url = new URL(req.url ?? "/", origin);
		seen.push(`${req.method} ${url.pathname}`);
		const chunks = [];
		for await (const chunk of req) chunks.push(chunk);
		const reply = (status, type, body) => {
			res.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store" });
			res.end(typeof body === "string" ? body : JSON.stringify(body));
		};
		try {
			if (url.pathname === "/course") {
				const q = url.searchParams;
				return reply(
					200,
					"text/html; charset=utf-8",
					postPage(COURSE.title, q.get("login") ?? "", {
						iss: origin,
						login_hint: q.get("sub") ?? "2",
						target_link_uri: q.get("target") ?? "",
						lti_message_hint: q.get("target") ?? "",
						client_id: clientId,
						lti_deployment_id: deploymentId,
					}),
				);
			}
			if (url.pathname === "/auth") {
				const q = url.searchParams;
				if (q.get("client_id") !== clientId || q.get("response_mode") !== "form_post") {
					return reply(400, "text/plain", "Bad request");
				}
				const token = idToken({
					nonce: q.get("nonce") ?? "",
					target: q.get("lti_message_hint") ?? "",
					sub: q.get("login_hint") ?? "2",
				});
				return reply(
					200,
					"text/html; charset=utf-8",
					postPage("Signing in", q.get("redirect_uri") ?? "", {
						id_token: token,
						state: q.get("state") ?? "",
					}),
				);
			}
			if (url.pathname === "/jwks") return reply(200, "application/json", { keys: [jwk] });
			if (url.pathname === "/token" && req.method === "POST") {
				const form = new URLSearchParams(Buffer.concat(chunks).toString());
				if (form.get("grant_type") !== "client_credentials") {
					return reply(400, "application/json", { error: "unsupported_grant_type" });
				}
				if (!(await assertionChecks(form.get("client_assertion")))) {
					return reply(401, "application/json", { error: "invalid_client" });
				}
				const accessToken = `at-${randomUUID()}`;
				tokens.add(accessToken);
				return reply(200, "application/json", {
					access_token: accessToken,
					token_type: "Bearer",
					expires_in: 3600,
					scope: form.get("scope"),
				});
			}
			if (url.pathname === "/memberships") {
				const bearer = (req.headers.authorization ?? "").replace(/^Bearer /, "");
				if (!tokens.has(bearer)) return reply(401, "application/json", {});
				return reply(200, "application/vnd.ims.lti-nrps.v2.membershipcontainer+json", {
					id: url.toString(),
					context: { ...COURSE, label: "ONB" },
					members: MEMBERS.map((member) => ({ ...member, status: "Active" })),
				});
			}
			return reply(404, "text/plain", "Not found");
		} catch (error) {
			return reply(500, "text/plain", String(error));
		}
	});
	await new Promise((resolve, reject) => {
		server.once("error", reject);
		server.listen(port, "127.0.0.1", resolve);
	});
	return {
		server,
		origin,
		seen,
		/** What an admin types in for this LMS. */
		registration: {
			issuer: origin,
			clientId,
			deploymentIds: deploymentId,
			authLoginUrl: `${origin}/auth`,
			authTokenUrl: `${origin}/token`,
			jwksUrl: `${origin}/jwks`,
		},
	};
}
