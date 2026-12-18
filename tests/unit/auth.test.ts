import { describe, expect, it } from "vitest";
import { createDemoAdapter } from "../../src/lib/auth/demo";
import { EmailLimit, ProjectEmailLimit, monopaneSender } from "../../src/lib/auth/email";
import { MAGIC_LINK_TTL, createMagicLinkAdapter } from "../../src/lib/auth/magic-link";
import type { EmailMessage, EmailSender, TokenStore } from "../../src/lib/auth/types";
import { pageLanguage } from "../../src/lib/i18n";

/** An in-memory stand-in for the KV namespace. */
function memoryStore() {
	const items = new Map<string, { value: string; ttl?: number }>();
	const store: TokenStore = {
		async get(key) {
			return items.get(key)?.value ?? null;
		},
		async put(key, value, options) {
			items.set(key, { value, ttl: options?.expirationTtl });
		},
		async delete(key) {
			items.delete(key);
		},
	};
	return { store, items };
}

/** A sender that sends nothing and remembers what it was asked to send. */
function fakeSender(fail: Error | false = false) {
	const sent: EmailMessage[] = [];
	const sender: EmailSender = {
		async send(message) {
			if (fail) throw fail;
			sent.push(message);
		},
	};
	return { sender, sent };
}

function setup(options: { failSend?: Error } = {}) {
	const { store, items } = memoryStore();
	const { sender, sent } = fakeSender(options.failSend);
	let time = Date.UTC(2026, 0, 1, 12, 0, 0);
	const adapter = createMagicLinkAdapter({
		store,
		sender,
		siteName: "Acme Academy",
		now: () => time,
	});
	return {
		adapter,
		items,
		sent,
		advance(seconds: number) {
			time += seconds * 1000;
		},
		tokenFrom(message: EmailMessage | undefined): string {
			return /token=([0-9a-f]{64})/.exec(message?.text ?? "")?.[1] ?? "";
		},
	};
}

const form = {
	name: "Ada Lovelace",
	email: "Ada@Example.com",
	origin: "https://academy.example",
	next: "/courses/intro",
	// The words of the page the form was sent from.
	t: pageLanguage("en").t,
	lang: "en",
};

describe("demo sign-in", () => {
	const adapter = createDemoAdapter();

	it("signs in anyone with a name and an email, and says it is not for production", async () => {
		expect(adapter.forProduction).toBe(false);
		expect(await adapter.start(form)).toEqual({
			kind: "signed-in",
			identity: { id: "demo:ada@example.com", name: "Ada Lovelace", email: "ada@example.com" },
		});
	});

	it("asks again for a bad email address", async () => {
		expect(await adapter.start({ ...form, email: "not-an-email" })).toEqual({
			kind: "invalid",
			message: "Enter a valid email address.",
		});
	});

	it("has no links to finish", async () => {
		expect(await adapter.finish("a".repeat(64))).toBeNull();
	});
});

describe("magic-link sign-in", () => {
	it("emails a link and signs in the address it was sent to", async () => {
		const t = setup();
		expect(t.adapter.forProduction).toBe(true);
		expect(await t.adapter.start(form)).toEqual({ kind: "link-sent" });

		expect(t.sent).toHaveLength(1);
		expect(t.sent[0]?.to).toBe("ada@example.com");
		expect(t.sent[0]?.subject).toBe("Sign in to Acme Academy");
		expect(t.sent[0]?.text).toContain("https://academy.example/auth/verify?token=");
		// The link and the name are also given on their own, for a sender that writes the email.
		expect(t.sent[0]?.text).toContain(t.sent[0]?.link);
		expect(t.sent[0]?.link).toMatch(
			/^https:\/\/academy\.example\/auth\/verify\?token=[0-9a-f]{64}$/,
		);
		expect(t.sent[0]?.siteName).toBe("Acme Academy");

		expect(await t.adapter.finish(t.tokenFrom(t.sent[0]))).toEqual({
			identity: { id: "email:ada@example.com", name: "Ada Lovelace", email: "ada@example.com" },
			next: "/courses/intro",
		});
	});

	it("works once", async () => {
		const t = setup();
		await t.adapter.start(form);
		const token = t.tokenFrom(t.sent[0]);
		expect(await t.adapter.finish(token)).not.toBeNull();
		expect(await t.adapter.finish(token)).toBeNull();
		expect(t.items.size).toBe(0);
	});

	it("expires after 15 minutes", async () => {
		const t = setup();
		await t.adapter.start(form);
		expect(MAGIC_LINK_TTL).toBe(900);
		expect([...t.items.values()][0]?.ttl).toBe(900);

		t.advance(14 * 60 + 59);
		const early = setup();
		await early.adapter.start(form);
		early.advance(14 * 60 + 59);
		expect(await early.adapter.finish(early.tokenFrom(early.sent[0]))).not.toBeNull();

		t.advance(2);
		// Even if the store has not dropped the token yet, it is refused, and spent.
		expect(await t.adapter.finish(t.tokenFrom(t.sent[0]))).toBeNull();
		expect(t.items.size).toBe(0);
	});

	it("signs in only the address the link went to", async () => {
		const t = setup();
		await t.adapter.start(form);
		await t.adapter.start({ ...form, email: "grace@example.com", name: "Grace" });
		const [first, second] = t.sent;
		expect((await t.adapter.finish(t.tokenFrom(second)))?.identity.email).toBe("grace@example.com");
		expect((await t.adapter.finish(t.tokenFrom(first)))?.identity.email).toBe("ada@example.com");
	});

	it("refuses tokens it did not issue", async () => {
		const t = setup();
		await t.adapter.start(form);
		for (const token of ["", "nonsense", "f".repeat(64), `${t.tokenFrom(t.sent[0])}0`]) {
			expect(await t.adapter.finish(token)).toBeNull();
		}
		// The real link still works afterwards.
		expect(await t.adapter.finish(t.tokenFrom(t.sent[0]))).not.toBeNull();
	});

	it("stores a hash, not the token", async () => {
		const t = setup();
		await t.adapter.start(form);
		const token = t.tokenFrom(t.sent[0]);
		for (const [key, item] of t.items) {
			expect(key).not.toContain(token);
			expect(item.value).not.toContain(token);
		}
	});

	it("never says the link was sent when the email was not (#1026)", async () => {
		const broken = setup({ failSend: new Error("provider is down") });
		expect(await broken.adapter.start(form)).toEqual({
			kind: "invalid",
			message: "Signing in is not available right now. Try again in a few minutes.",
		});
		const limited = setup({ failSend: new EmailLimit("Monopane answered 429") });
		expect(await limited.adapter.start(form)).toEqual({
			kind: "invalid",
			message:
				"Too many sign-in emails were sent to this address in the last hour. Try again in an hour.",
		});
	});

	it("says the project's daily limit is not the address's", async () => {
		const limited = setup({ failSend: new ProjectEmailLimit("Monopane answered 429") });
		expect(await limited.adapter.start(form)).toEqual({
			kind: "invalid",
			message: "Signing in by email is not available right now. The email was not sent.",
		});
	});

	it("does not carry an off-site return address", async () => {
		const t = setup();
		await t.adapter.start({ ...form, next: "https://evil.example/" });
		expect((await t.adapter.finish(t.tokenFrom(t.sent[0])))?.next).toBe("/");
	});

	it("asks again for a bad email address, and sends nothing", async () => {
		const t = setup();
		expect((await t.adapter.start({ ...form, email: "nope" })).kind).toBe("invalid");
		expect(t.sent).toHaveLength(0);
		expect(t.items.size).toBe(0);
	});

	it("writes the email in the language of the page it was asked from", async () => {
		const t = setup();
		await t.adapter.start({ ...form, t: pageLanguage("fr").t, lang: "fr" });
		expect(t.sent[0]?.subject).toBe("Connexion à Acme Academy");
		// For Monopane, which writes the same words when it sends the email.
		expect(t.sent[0]?.language).toBe("fr");
		expect(t.sent[0]?.text).toBe(
			[
				"Utilisez ce lien pour vous connecter à Acme Academy\u00a0:",
				"",
				t.sent[0]?.link,
				"",
				"Il ne fonctionne qu’une fois et expire dans 15\u00a0minutes.",
				"Si vous ne l’avez pas demandé, ignorez cet e-mail.",
			].join("\n"),
		);
		// And a bad address is refused in it too.
		expect(await t.adapter.start({ ...form, email: "nope", t: pageLanguage("de").t })).toEqual({
			kind: "invalid",
			message: "Geben Sie eine gültige E-Mail-Adresse ein.",
		});
	});
});

describe("the host's sign-in email", () => {
	it("asks the API to send the link, with the site's key", async () => {
		const calls: { url: string; init: RequestInit }[] = [];
		const original = globalThis.fetch;
		globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
			calls.push({ url: String(url), init: init ?? {} });
			return new Response(JSON.stringify({ sent: true }), { status: 202 });
		}) as typeof fetch;
		try {
			await monopaneSender({
				apiUrl: "https://api.example",
				apiKey: "mpk_live_x",
				projectId: "prj_1",
				environment: "production",
			}).send({
				to: "ada@example.com",
				subject: "ignored",
				text: "ignored",
				link: "https://academy.example/auth/verify?token=abc",
				siteName: "Acme Academy",
				language: "fr",
			});
		} finally {
			globalThis.fetch = original;
		}

		expect(calls).toHaveLength(1);
		expect(calls[0]?.url).toBe("https://api.example/projects/prj_1/sign-in-emails");
		expect(calls[0]?.init.method).toBe("POST");
		expect(new Headers(calls[0]?.init.headers).get("Authorization")).toBe("Bearer mpk_live_x");
		expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
			to: "ada@example.com",
			link: "https://academy.example/auth/verify?token=abc",
			siteName: "Acme Academy",
			language: "fr",
		});
	});

	it("marks Monopane's limit, so the page can say when to try again", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response('{"error":{"code":"EMAIL_LIMIT"}}', { status: 429 })) as typeof fetch;
		try {
			await expect(
				monopaneSender({ apiUrl: "https://a", apiKey: "k", projectId: "t", environment: "e" }).send(
					{ to: "a@b.c", subject: "", text: "", link: "https://x.example/", siteName: "X" },
				),
			).rejects.toBeInstanceOf(EmailLimit);
		} finally {
			globalThis.fetch = original;
		}
	});

	it("tells the project's limit from the address's by details.limit", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response('{"error":{"code":"EMAIL_LIMIT","details":{"limit":"project"}}}', {
				status: 429,
			})) as typeof fetch;
		try {
			await expect(
				monopaneSender({ apiUrl: "https://a", apiKey: "k", projectId: "t", environment: "e" }).send(
					{ to: "a@b.c", subject: "", text: "", link: "https://x.example/", siteName: "X" },
				),
			).rejects.toBeInstanceOf(ProjectEmailLimit);
		} finally {
			globalThis.fetch = original;
		}
	});

	it("fails loudly when the API refuses, so the cause reaches the logs", async () => {
		const original = globalThis.fetch;
		globalThis.fetch = (async () =>
			new Response('{"error":{"code":"LINK_NOT_HOSTED"}}', { status: 422 })) as typeof fetch;
		try {
			await expect(
				monopaneSender({ apiUrl: "https://a", apiKey: "k", projectId: "t", environment: "e" }).send(
					{
						to: "a@b.c",
						subject: "",
						text: "",
						link: "https://x.example/",
						siteName: "X",
					},
				),
			).rejects.toThrow(/422.*LINK_NOT_HOSTED/);
		} finally {
			globalThis.fetch = original;
		}
	});
});
