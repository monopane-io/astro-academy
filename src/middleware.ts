import { defineMiddleware } from "astro:middleware";
import { env, waitUntil } from "cloudflare:workers";
import type { APIContext, MiddlewareNext } from "astro";
import { fromThisSite, isAdminPath, protectAdminReply } from "./lib/admin/pages";
import { adminCookieNames, openAdminSession } from "./lib/admin/session";
import { asPerson, carryBookmark, readAheadWithBookmark } from "./lib/bookmark";
import { brandFromSettings, mergeBrand, toBrand, withoutLook } from "./lib/brand";
import { withPageCaching } from "./lib/caching";
import { type Config, SetupError, readConfig } from "./lib/config";
import { contentOrigins, frameSourcePolicy } from "./lib/frames";
import {
	ENGLISH,
	type Translate,
	chooseLanguage,
	keepLanguage,
	languageChoice,
	languageCookieName,
	offeredLanguages,
	pageLanguage,
} from "./lib/i18n";
import { courseLanguages } from "./lib/metadata";
import {
	checkApiKey,
	configure,
	courseRatings,
	getPointsSettings,
	keepAlive,
	listPublishedCourses,
	listPublishedPaths,
	readAhead,
	readBranding,
	readIn,
	readTemplateSettings,
	timed,
	withServerTiming,
} from "./lib/monopane";
import { ACCESS_ENDED, SIGNED_OUT_PATH } from "./lib/pages";
import { sessionCookieName } from "./lib/session";
import { accessOf, brandOf, codeSettings, fileSettings, templateSettings } from "./lib/settings";
import {
	closedReply,
	currentUser,
	keepUserLanguage,
	signInUrl,
	signedOutReply,
	staysOpen,
} from "./lib/sign-in";

/**
 * The academy's own settings file, `academy.json` at the root (see
 * lib/settings.ts), read when the site is built. A copy without one runs
 * with everything on.
 */
const OWN_SETTINGS: unknown =
	Object.values(import.meta.glob("../academy.json", { eager: true, import: "default" }))[0] ?? null;

/**
 * Runs before every page. It reads the settings, checks once that the API key
 * can do what the site needs, and works out who is signed in: the user,
 * and separately the admin, if there is one. If the
 * site is not set up correctly, every page says what is wrong instead of
 * failing somewhere later.
 */
export const onRequest = defineMiddleware((context, next) =>
	withServerTiming(
		() => handle(context, next),
		() => busyReply("t" in context.locals ? context.locals : pageLanguage(ENGLISH)),
	),
);

async function handle(context: APIContext, next: MiddlewareNext): Promise<Response> {
	let config: Config;
	try {
		config = readConfig(env as unknown as Record<string, unknown>);
	} catch (error) {
		if (error instanceof SetupError) return setupProblem(error.problems);
		throw error;
	}
	configure(config);
	// A read that outlives the reply (a kept answer refreshed behind it,
	// lib/monopane.ts) is finished before the Worker stops. The runtime's
	// waitUntil holds it in the request that started it, never in another
	// request that happens to be running at the time.
	keepAlive(waitUntil);

	// The key check, the look, who is signed in and the courses (for the
	// languages they are in, the same whatever language they are read in) do
	// not depend on one another, so they are asked for at the same time: a page
	// waits for the slowest of them, not for all of them in a row.
	const keyChecked = checkApiKey();
	const look = timed(
		"look",
		config.template ? readTemplateSettings(config.preview) : readBranding(),
	);
	const signedInNow = currentUser(context.cookies, context.url, config);
	const adminNow = openAdminSession(
		context.cookies.get(adminCookieNames(context.url).session)?.value,
		config.sessionSecret,
	);
	const admin = isAdminPath(context.url.pathname);
	const coursesNow = admin ? [] : listPublishedCourses(ENGLISH).catch(() => []);
	// What else the home page reads is asked for now too, for the page to find
	// kept: on a copy of the site that has just started, a second round of
	// reads is as long a wait as the first. One that fails is the page's to ask
	// for again.
	const pathsNow = () => readIn(ENGLISH, () => listPublishedPaths());
	const homeNow =
		context.url.pathname === "/"
			? Promise.allSettled([courseRatings(), pathsNow()])
			: context.url.pathname.startsWith("/paths/")
				? pathsNow().catch(() => {})
				: null;
	// Points and the leaderboard are only ever shown to someone signed in.
	const pointsNow = context.cookies.get(sessionCookieName(context.url))
		? getPointsSettings()
		: null;
	// What a lesson's page asks first about its user is asked for as soon as
	// its course is found, with their bookmark, for the page to find: its reads
	// would otherwise start only once the look is in, which is waited for
	// whenever it is older than a few seconds.
	const lessonNow =
		context.request.method === "GET" && /^\/courses\/[^/]+\/lsn_\w+$/.test(context.url.pathname)
			? Promise.all([signedInNow, coursesNow]).then(
					([{ user, person }, courses]) => {
						const slug = context.url.pathname.split("/")[2];
						const course = courses.find((item) => item.slug === slug);
						return user && course
							? asPerson(person, () =>
									readAheadWithBookmark(context.cookies, context.url, () =>
										readAhead(user.userId, course.id),
									),
								)
							: null;
					},
					() => null,
				)
			: null;
	// If the key check fails, the others are not waited for.
	signedInNow.catch(() => {});
	look.catch(() => {});
	try {
		await keyChecked;
	} catch (error) {
		if (error instanceof SetupError) return setupProblem(error.problems);
		throw error;
	}

	// The look: the site's own settings, then the project's branding in
	// Monopane where it sets a value. Read on every request, so a change
	// there shows without a redeploy. Run as its own code, the words and
	// what is on are its academy.json, whose look and name come under the
	// site's settings. Run by Monopane from a template, the look, the words
	// and what is on are the template's settings (lib/settings.ts), which
	// hold the branding too.
	const fromSettings = brandFromSettings(env as unknown as Record<string, unknown>);
	let brand = fromSettings;
	if (config.template) {
		const raw = await look;
		const set = toBrand(brandOf(raw));
		// Its own stylesheet's look wins over values set before it had one.
		brand = config.ownLook
			? withoutLook(mergeBrand(fromSettings, set))
			: mergeBrand(fromSettings, set);
		context.locals.settings = templateSettings(config.template, raw);
		context.locals.settings.signIn.access = accessOf(context.locals.settings, raw);
	} else {
		const fromFile = mergeBrand(toBrand(brandOf(OWN_SETTINGS)), fromSettings);
		brand = mergeBrand(fromFile, (await look) as Awaited<ReturnType<typeof readBranding>>);
		context.locals.settings = OWN_SETTINGS
			? fileSettings(OWN_SETTINGS, config.tagline)
			: codeSettings(config.tagline);
	}
	context.locals.brand = brand;
	context.locals.config = {
		...config,
		...(brand.name ? { siteName: brand.name } : {}),
		tagline: context.locals.settings.text ?? "",
	};

	// A closed academy (lib/settings.ts, `signIn.access`): someone signed in,
	// as a user or to run it, sees its pages; anyone else is sent to sign in,
	// but for the few addresses that stay open (lib/sign-in.ts). Decided
	// before anything the page would show is waited for.
	const closed = context.locals.settings.signIn.access !== "open";
	if (closed && !staysOpen(context.url.pathname)) {
		// Someone whose access ended is told so below, on a GET only.
		const { user, ended } = await signedInNow;
		const toldEnded = ended && context.request.method === "GET";
		if (!user && !toldEnded && !(await adminNow)) return closedReply(context.url);
	}

	// The page's language (lib/i18n.ts): the visitor's choice, else their
	// browser's, else the academy's; only ever one it offers. Courses are read
	// in the visitor's language chosen the same way among those and every
	// language a published course is in, else in the page's: a course may be
	// offered in a language the academy's own words are not. Choosing one
	// (`?lang=fr`) keeps it in a cookie for a year and goes back to the same
	// address without it. The admin area is in English, and reads each course
	// in its own words.
	const { own, offers } = offeredLanguages(context.locals.settings);
	const chosen = context.cookies.get(languageCookieName(context.url))?.value;
	const browser = context.request.headers.get("Accept-Language");
	const lang = admin ? ENGLISH : chooseLanguage(offers, own, chosen, browser);
	const courses = await coursesNow;
	const languages = [
		...new Set([
			...offers,
			// A course in one language offers nothing to choose.
			...courses.flatMap((course) => {
				const tags = courseLanguages(course);
				return tags.length > 1 ? tags : [];
			}),
		]),
	];
	const choice =
		admin || context.request.method !== "GET" ? null : languageChoice(context.url, languages);
	if (choice) {
		if (choice.keep) {
			keepLanguage(context.cookies, context.url, choice.keep);
			// Signed in, it is their language too: Monopane's emails to them follow
			// it. Monopane changes nothing when it is theirs already.
			const signedIn = await signedInNow.catch(() => null);
			const { user, person } = signedIn ?? {};
			if (user && person) {
				await asPerson(person, () => keepUserLanguage(user.userId, choice.keep as string));
			}
		}
		return withPageCaching(context.redirect(choice.to, 303), {
			method: "GET",
			pathname: context.url.pathname,
			status: 303,
			signedIn: false,
			setsCookie: true,
			languages: languages.length > 1,
		});
	}
	Object.assign(context.locals, pageLanguage(lang), {
		reading: admin ? lang : chooseLanguage(languages, lang, chosen, browser),
		languages: languages.length > 1 ? languages : [],
	});
	await homeNow;
	const signedIn = await signedInNow;
	context.locals.user = signedIn.user;
	context.locals.points = signedIn.user ? await pointsNow : null;
	// Deactivated while signed in: the next page says their access has ended.
	if (
		signedIn.ended &&
		context.request.method === "GET" &&
		!admin &&
		context.url.pathname !== SIGNED_OUT_PATH
	) {
		return signedOutReply(context.cookies, `${SIGNED_OUT_PATH}?${ACCESS_ENDED}`);
	}
	context.locals.admin = await adminNow;

	// The admin area: a form sent from anywhere but this site is refused, and
	// nothing it answers may be stored or shown inside another page.
	if (!isAdminPath(context.url.pathname)) {
		// A signed-out visitor's catalogue, course and path pages may be kept for
		// a few seconds; anything else is never kept (lib/caching.ts). A signed-in
		// user's reads are made as them and carry their bookmark (lib/bookmark.ts).
		const { person } = signedIn;
		const ahead = await lessonNow;
		let response: Response | undefined;
		let failure: unknown;
		try {
			response = await asPerson(person, () =>
				carryBookmark(
					{
						cookies: context.cookies,
						url: context.url,
						who: "user",
						session: sessionCookieName(context.url),
						signedIn: context.locals.user !== null,
						ahead,
					},
					() => readIn(context.locals.reading, next),
				),
			);
		} catch (error) {
			failure = error;
		}
		// Monopane refused them while the page was made: checked now rather than
		// at the next few minutes' check, and signed out in place of a broken page.
		if (person?.refused) {
			const now = await currentUser(context.cookies, context.url, config, true);
			if (!now.user) {
				const to = now.ended
					? `${SIGNED_OUT_PATH}?${ACCESS_ENDED}`
					: signInUrl(context.url.pathname);
				return signedOutReply(context.cookies, to);
			}
		}
		if (!response) throw failure;
		// What the page may show in a frame: video hosts, and the project's SCORM
		// players (with the address of any the page launched, should it differ).
		if ((response.headers.get("Content-Type") ?? "").startsWith("text/html")) {
			const players = [
				...contentOrigins(config.projectId, config.apiUrl),
				...(context.locals.frameOrigins ?? []),
			];
			const policy = frameSourcePolicy(players);
			// A page that allows something at a click (the connect page) is never inside another.
			response.headers.set(
				"Content-Security-Policy",
				context.locals.unframed ? `${policy}; frame-ancestors 'none'` : policy,
			);
		}
		const reply = withPageCaching(response, {
			method: context.request.method,
			pathname: context.url.pathname,
			status: response.status,
			signedIn: context.locals.user !== null || context.locals.admin !== null,
			setsCookie: [...context.cookies.headers()].length > 0,
			languages: languages.length > 1,
		});
		// Nothing of a closed academy is for a search engine, its sign-in included.
		if (!closed) return reply;
		try {
			reply.headers.set("X-Robots-Tag", "noindex");
			return reply;
		} catch {
			// A reply made with Response.redirect() has headers that cannot change.
			const unlisted = new Response(reply.body, reply);
			unlisted.headers.set("X-Robots-Tag", "noindex");
			return unlisted;
		}
	}
	if (!fromThisSite(context.request, context.url)) {
		return new Response("This form was not sent from this site.", {
			status: 403,
			headers: { "Cache-Control": "no-store" },
		});
	}
	// The admin's reads carry the admin's own bookmark, in a cookie of its own.
	const response = await carryBookmark(
		{
			cookies: context.cookies,
			url: context.url,
			who: "admin",
			session: adminCookieNames(context.url).session,
			signedIn: context.locals.admin !== null,
		},
		() => next(),
	);
	protectAdminReply(response.headers);
	return response;
}

/**
 * Monopane refused a read for now (429: the site's key asked too much this
 * minute) and the page could not be made: say so, and when to try again,
 * instead of an error (#1133).
 */
function busyReply({ t, lang }: { t: Translate; lang: string }): Response {
	const html = `<!doctype html>
<html lang="${lang}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${t("busy.title")}</title>
<style>body{font:1rem/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#16202b}</style></head>
<body>
<h1>${t("busy.title")}</h1>
<p>${t("busy.text")}</p>
</body></html>`;
	return new Response(html, {
		status: 503,
		headers: {
			"Content-Type": "text/html; charset=utf-8",
			"Cache-Control": "no-store",
			"Retry-After": "60",
		},
	});
}

function setupProblem(problems: string[]): Response {
	console.error(`Site setup problem: ${problems.join(" ")}`);
	const items = problems.map((problem) => `<li>${problem.replace(/</g, "&lt;")}</li>`).join("");
	const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>This site is not set up yet</title>
<style>body{font:1rem/1.5 system-ui,sans-serif;max-width:40rem;margin:4rem auto;padding:0 1rem;color:#16202b}code{background:#eef1f4;padding:.1em .3em;border-radius:3px}</style></head>
<body>
<h1>This site is not set up yet</h1>
<p>The site cannot start until this is fixed:</p>
<ul>${items}</ul>
<p>Settings are listed in the README. Secrets are set with <code>npx wrangler secret put NAME</code>; for local development they go in <code>.dev.vars</code>.</p>
</body></html>`;
	return new Response(html, {
		status: 500,
		headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
	});
}
