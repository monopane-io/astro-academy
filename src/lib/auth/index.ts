import type { Config } from "../config";
import { createDemoAdapter } from "./demo";
import { monopaneSender, resendSender } from "./email";
import { createJwtAdapter } from "./jwt";
import { createMagicLinkAdapter } from "./magic-link";
import { createOidcAdapter } from "./oidc";
import type { AuthAdapter, TokenStore } from "./types";

/**
 * The sign-in adapter for this deployment, chosen by AUTH_MODE. This is the
 * one place to change if you bring your own sign-in.
 */
export function getAuthAdapter(config: Config, store: TokenStore | undefined): AuthAdapter {
	// Both sign people in elsewhere; readConfig has checked their settings.
	if (config.authMode === "jwt") return createJwtAdapter();
	if (config.authMode === "oidc") return createOidcAdapter();
	if (config.authMode === "magic-link" && store) {
		if (config.emailVia === "monopane") {
			return createMagicLinkAdapter({
				store,
				sender: monopaneSender(config),
				siteName: config.siteName,
			});
		}
		if (config.resendApiKey && config.emailFrom) {
			return createMagicLinkAdapter({
				store,
				sender: resendSender(config.resendApiKey, config.emailFrom),
				siteName: config.siteName,
			});
		}
	}
	return createDemoAdapter();
}
