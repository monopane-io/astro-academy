/// <reference types="astro/client" />

/** WebAssembly the Workers runtime compiles when the Worker loads (src/lib/card.ts). */
declare module "*.wasm?module" {
	const module: WebAssembly.Module;
	export default module;
}

interface Env {
	MONOPANE_API_KEY?: string;
	MONOPANE_PROJECT_ID?: string;
	/** The older name of MONOPANE_PROJECT_ID. */
	MONOPANE_TENANT_ID?: string;
	SESSION_SECRET?: string;
	MONOPANE_ENVIRONMENT?: string;
	MONOPANE_API_URL?: string;
	AUTH_MODE?: string;
	SITE_NAME?: string;
	SITE_TAGLINE?: string;
	BRAND_COLOR?: string;
	BRAND_DARK?: string;
	BRAND_HEADER?: string;
	BRAND_COLOR_SCHEME?: string;
	BRAND_FONT?: string;
	BRAND_RADIUS?: string;
	BRAND_TINT?: string;
	BRAND_LOGO_URL?: string;
	RESEND_API_KEY?: string;
	EMAIL_FROM?: string;
	MAGIC_LINKS?: import("./lib/auth/types").TokenStore;
	/** Set by Monopane when it runs the academy from a template (src/lib/settings.ts). */
	MONOPANE_TEMPLATE?: string;
	MONOPANE_DEPLOYMENT_TARGET?: string;
	/** Set by Monopane: the deployment's own permanent address (src/lib/config.ts). */
	MONOPANE_DEPLOYMENT_HOST?: string;
}

declare module "cloudflare:workers" {
	export const env: Env;
	/** Keeps the request that calls it running until `promise` settles. */
	export function waitUntil(promise: Promise<unknown>): void;
}

declare namespace App {
	interface Locals {
		/** The signed-in person, or null. Set by src/middleware.ts. */
		user: import("./lib/auth/types").User | null;
		/** The signed-in admin's session, or null. Set by src/middleware.ts. */
		admin: import("./lib/admin/session").AdminSession | null;
		/** What the signed-in admin may do in the project (src/lib/admin/pages.ts, `mayChange`). */
		adminMay?: Promise<ReadonlySet<string>>;
		/** Whether the project asks for approval before publishing (src/lib/admin/pages.ts, `submitsForReview`). */
		adminApproval?: Promise<boolean>;
		/** How much work waits to be graded, for the menu (src/lib/admin/grading.ts, `waitingCount`). */
		adminWaiting?: Promise<string | null>;
		config: import("./lib/config").Config;
		/** The academy's brand: its settings, then the project's branding in Monopane. */
		brand: import("./lib/brand").Brand;
		/** The academy's points and leaderboard, for a signed-in person; null otherwise (src/middleware.ts). */
		points: import("./lib/monopane").PointsSettings | null;
		/** Its words, what is on and how people sign in (src/lib/settings.ts). */
		settings: import("./lib/settings").Settings;
		/** The page's language, a BCP 47 tag (src/lib/i18n.ts); English in the admin area. */
		lang: string;
		/** Which way its text runs. */
		dir: "ltr" | "rtl";
		/**
		 * The language the visitor reads courses in: the page's, or one a
		 * published course is in that the academy has no words for
		 * (src/middleware.ts). Each item's own `contentLanguage` says what it got.
		 */
		reading: string;
		/** The languages to choose from: the academy's and its courses'; none when there is one. */
		languages: string[];
		/** Its words: a message in the page's language (src/messages). */
		t: import("./lib/i18n").Translate;
		/** Addresses this page frames besides video hosts: SCORM players, embedded labs (src/lib/frames.ts). */
		frameOrigins?: string[];
		/** The page may never be shown inside another (the connect page: middleware.ts). */
		unframed?: boolean;
		/**
		 * The page is always loaded whole, never swapped in place: what it may
		 * frame differs from other pages (an embedded lab), and the browser keeps
		 * the policy of the page it loaded first. src/layouts/Document.astro.
		 */
		fullPageLoad?: boolean;
	}
}
