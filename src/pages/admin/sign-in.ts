import type { APIRoute } from "astro";
import { startSignIn } from "../../lib/admin/sign-in";
import { isPrefetch, noSignInForPrefetch } from "../../lib/sign-in";

/**
 * Sends the person to Monopane to sign in. They come back to /admin/callback.
 * A prefetch starts nothing: starting writes the cookie the callback checks
 * (lib/sign-in.ts, isPrefetch).
 */
export const GET: APIRoute = async ({ locals, cookies, url, redirect, request }) =>
	isPrefetch(request)
		? noSignInForPrefetch()
		: redirect(await startSignIn(locals.config, cookies, url, url.searchParams.get("next")));
