import type { APIRoute } from "astro";
import { tokenSignIn } from "../../lib/pages";

/** Sign-in with a Monopane user token, for tests and monitoring (TOKEN_SIGN_IN=on). See tokenSignIn. */
export const POST: APIRoute = (context) => tokenSignIn(context);
