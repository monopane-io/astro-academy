# Astro course site

A course site you own: it is built with [Astro](https://astro.build), runs on Cloudflare Workers and gets its courses from [Monopane](https://monopane.io). Learners browse courses, sign in, enroll, read lessons, take quizzes, and earn a certificate anyone can check.

Your brand, your address, your way of teaching. Monopane is the backend: it keeps the courses, the learners' progress, quiz grades and certificates (learners are users in the API). This site is what people see, and it is yours to restyle and change, by hand or with your coding agent.

What is in it:

- A catalogue of course tiles with cover images, topics and durations, and a filter by topic
- Course pages with progress, a lesson player with the curriculum alongside, readings, videos, links and quizzes
- "Learn with your agent", a switch on each course: short exercises a person does with the AI agent they already use, which AI drafts and you approve. While it is on, the course's quizzes are taken on this site alone. After the course they can write a playbook for that agent, in their own words, checked against the course and approved by them
- Refreshers: a few questions from a course, sent to a person some weeks after they complete it and answered in two minutes. AI drafts them or you write them, and nobody is sent one you have not approved; what they miss links back to its lesson, and each person can turn them off
- Certifications: a page for each says what it takes, before anyone signs in; signed in, people see what is done, what is left and by when, and send proof or credits from elsewhere, which count once your team accepts them. Each award has a public page anyone can check, and an Open Badge
- A "My learning" page, with "Connect your agent": a key for the user's own AI agent to be taught the courses here, and, for a manager, "My team": how the people who report to them stand with their required training and courses
- A printable certificate and a public page for checking one, where it can be added to a LinkedIn profile
- Role-plays: a conversation by text with a character an AI plays, then feedback on it that only the person sees
- Taught sessions: the AI tutor teaches a subject section by section, from your courses and PDFs only, to an outline you edited
- Learning plans, with the AI tutor on: the home page asks a signed-in person "What would you like to learn?" and answers with up to seven of your courses and lessons that they may open, each with why it is there and how long it takes. They can save the plan, take steps out and share it with a link; it enrolls nobody and buys nothing.
- An AI tutor, when you turn it on: beside each lesson, it answers a signed-in person's questions from your own courses as it writes, with links to the lessons it used. Beside a lesson it suggests questions, explains words they select, shows an example, and asks practice questions of its own. It never answers a quiz they have open
- Sign-in that works on the first deploy (demo mode), and email magic links for real use
- A demo course, so there is something to click through straight away
- Every page is rendered on the server. One small script (Astro's client router) swaps pages in place, so links and forms never reload the whole page; without JavaScript they work as ordinary page loads

## What you need

- A Monopane account. Registration is by invite: ask for access at [monopane.io](https://monopane.io) and use the link you are emailed.
- [Node.js](https://nodejs.org) 22.12 or newer.
- A [Cloudflare](https://dash.cloudflare.com/sign-up) account. The free plan is enough.

## Hosting with Monopane

Monopane can host the site for you. Connect GitHub in the Monopane console and deploy a project from your copy of this repository. Monopane builds it straight away, and from then on every push builds and goes live:

- A push to the repository's default branch is deployed at your site's address, `<name>.monopane.dev`.
- A push to any other branch becomes a preview with an address of its own. If the branch has an open pull request, Monopane comments the address on it.
- Each commit gets a **Monopane** status that links to its deployment.

Monopane runs the build itself (`npm ci`, then `npm run build`, on Node 22), so the repository needs no workflow, deploy script or secret, and GitHub Actions plays no part. Each build has 45 minutes, and its log is shown with the deployment in the Monopane console. The build can download what `npm ci` needs over HTTP and HTTPS, and nothing else. The project's environment variables for the target (production or preview) are set while it builds.

Each build starts from its branch's build cache (a new branch from the production branch's): npm's download cache and Astro's `node_modules/.astro`, so packages already downloaded are not fetched again. npm still checks each one against `package-lock.json`. A build that succeeds saves a new cache. To build without it, untick **Use the existing build cache** when you redeploy, or set the environment variable `MONOPANE_FORCE_NO_BUILD_CACHE=1`; `MONOPANE_FORCE_NO_BUILD_CACHE_UPLOAD=1` stops saving one.

A copy made before Monopane built pushes itself has `.github/workflows/monopane.yml` and `scripts/deploy.mjs`. Delete both: the workflow no longer deploys anything, and ends its run with a notice saying so.

Preview and deployment addresses ask for a Monopane sign-in: only people who work on the project can open them. Your site's own address and your domains stay public. A project's owner can turn this off, or make a bypass secret for automated tests, in the project's deployment settings.

### Cookies on `monopane.dev`

Every site on `monopane.dev` shares that domain, so browsers treat them as one site for cookies until `monopane.dev` is on the Public Suffix List. Until then:

- Use `__Host-` cookies (`Secure`, `Path=/`, no `Domain`), as this site does for its sessions. Monopane drops any cookie a site on `monopane.dev` sets with a `Domain` attribute; a cookie set from JavaScript is not covered, so do not set one there.
- Do not rely on `SameSite` to keep other `monopane.dev` sites out: to the browser they are the same site.
- Use a domain of your own for production. The `monopane.dev` address is for trying things out and for previews.

To host the site yourself instead, on your own Cloudflare account, follow the steps below.

## From an invite to a deployed site

About 15 minutes. Steps 1 to 4 get it running on your machine; step 5 puts it online.

### 1. Get the code

Create your own copy of this repository (on GitHub: **Use this template**), clone it, and install:

```sh
npm install
```

npm 12 does not run a dependency's install script unless `package.json` allows it. The `allowScripts` list there allows `esbuild` and `workerd`, which the build needs; if npm warns that another package's script was blocked, review it with `npm install-scripts ls` before approving it.

### 2. Create a project and a key in Monopane

1. Open the link in your invite email and register. The console asks how you want to start: choose **Empty project**, and give one name, **Your company or team**.
2. In the console, open **Settings** and copy the **Project ID**. It starts with `prj_`.
3. Open **API Keys**, create a key, and copy it. It is shown once.

Put both in a file called `.dev.vars`:

```sh
cp .dev.vars.example .dev.vars
```

```ini
MONOPANE_PROJECT_ID=prj_...
MONOPANE_SETUP_API_KEY=mpk_live_...
```

The key from the console can do anything in your project. It stays on your machine and is used only by the next two commands. The site itself runs on a second, limited key, which the next step creates.

### 3. Set up and add the demo course

```sh
npm run setup
npm run seed
```

`npm run setup` creates the site's own API key, limited to the [four scopes](#the-sites-api-key) the site uses, and generates the secret that signs the sign-in cookie. It adds both to `.dev.vars` and writes `.prod.vars` for step 5.

`npm run seed` creates the demo courses, "A tour of this site" and "Taking a path", and a learning path of the two, "First steps", and "A live workshop", whose live session it keeps one time ahead for. Both commands are safe to run again.

### 4. Run it

```sh
npm run dev
```

Open http://localhost:4321. Sign in with any name and email address, enroll in the tour, and finish it: three readings, a video, a link and a quiz. You get a certificate at the end, and "My learning" shows where you are.

The yellow bar at the top says demo sign-in is on. That is expected for now; see [Before you invite users](#before-you-invite-users).

### 5. Deploy

```sh
npx wrangler login
npm run deploy
npx wrangler secret bulk .prod.vars
```

`npm run deploy` builds the site and creates a Worker called `astro-academy`. It prints the address, which looks like `https://astro-academy.<your-subdomain>.workers.dev`. The second command gives the Worker its three secrets.

Open the address. If you open it before the secrets are set, the page lists what is missing; set them and reload.

To rename the Worker, change `name` in `wrangler.jsonc`. To use your own domain, add it under the Worker's **Settings → Domains & Routes** in the Cloudflare dashboard.

## Before you invite users

Demo sign-in lets anyone sign in as anyone. It is there so the first deploy needs no email provider. Before real people use the site, switch to email magic links, below, or, if they already have accounts with your product, to [single sign-on](#signing-users-in-with-your-own-product).

To switch to magic links:

1. Create a [Resend](https://resend.com) account, verify a domain you send from, and create an API key.
2. Give the Worker the key:

   ```sh
   npx wrangler secret put RESEND_API_KEY
   ```

3. In `wrangler.jsonc`, change `AUTH_MODE` and add the sender:

   ```jsonc
   "vars": {
   	"AUTH_MODE": "magic-link",
   	"EMAIL_FROM": "Acme <training@your-domain.example>",
   	"SITE_NAME": "Acme"
   }
   ```

4. `npm run deploy`

A user now enters their email address and gets a link. The link signs in that address only, works once, and expires after 15 minutes. The storage for pending links (a Cloudflare KV namespace called `MAGIC_LINKS`) is created by the deploy.

If Monopane hosts the site, you can skip steps 1 to 3: set `AUTH_MODE` to `magic-link` in the site's settings and Monopane sends the sign-in emails, up to 200 a day for a project and five an hour to one address (20 an hour to an address that many sites write to). Past a limit the email is not sent, and the sign-in page says so. With a Resend account of your own (the two settings above, set on the site) the emails come from your address and those limits do not apply.

People who signed in during demo mode do not carry over: a demo identity is never treated as a verified email address, so each user starts fresh on their first magic-link sign-in.

Sign-in is open to anyone with an email address. If the site is for a known list of people, put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/policies/access/) in front of it or write your own adapter (below). The sign-in form has no rate limit of its own; add a [rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/) for `/sign-in` if you see abuse.

### People of a client company, through its identity provider

When companies buy training for their staff, those people can sign in with their work account (Okta, Microsoft Entra ID, Google Workspace, any SAML 2.0 or OpenID Connect provider) instead of by email. Monopane runs this for the project: in the [admin area](#the-admin-area), People, Single sign-on, add one company, with the email domains it serves, and give the company's IT administrator Monopane's side of it (for SAML, the entity ID and ACS URL, or the metadata address; for OpenID Connect, the redirect URI), or send them a set-up link that lets them do their part themselves. Nothing changes in the site's settings.

With `AUTH_MODE=magic-link`, the sign-in form then asks Monopane first. When an active connection serves the address typed, the person goes to their company's provider, signs in there, and comes back to `/auth/sso/callback` signed in; nobody else notices a change, and they get their email link as before. The people of a connected domain never get an email link: their company decides who may sign in, so someone it removes cannot come back by email.

- The site's address plus `/auth/sso/callback` must be one of the project's addresses in its environment: its address on Monopane, an active domain, or a sign-in address added in the project's settings (as for the [admin area](#the-admin-area)). Where it is not, people of a connected company see "Signing in is not available right now"; everyone else signs in by email as before.
- A link of your own can send people straight to one company's provider: `/sign-in?connection=ssc_...` (the connection's ID: the last part of its address in the admin area).
- Monopane makes the user at the first sign-in and finds them by who they are at their company (`externalId` `sso:<connection>:<their ID there>`), never by email address; their name and address come from the provider each time. Someone who signed in by email before is a different user.
- The site never sees the provider's answer. It keeps a state and a PKCE verifier in a cookie for the ten minutes a sign-in may take, and exchanges the one-use code Monopane sends back, with them, for the user.

## Signing users in with your own product

If the people who take your courses already have an account with your product, they can arrive at the site signed in, with no second account. Two modes do this, chosen by `AUTH_MODE`; in both, the site keeps your ID for the person as the user's `externalId` in Monopane.

### A signed hand-off from your product (`AUTH_MODE=jwt`)

Your product, where the person is signed in, signs a short-lived token and sends their browser to the site:

```
https://<your site>/auth/jwt?token=<JWT>&next=<page on the site>
```

The token is a JWT signed with HS256 under `SSO_JWT_SECRET`, a random value of at least 32 characters that only your product and the site know. Its claims:

| Claim | |
|---|---|
| `sub` | Your ID for the person. Becomes their `externalId`. |
| `email` | Their email address. |
| `name` | Their name (optional). |
| `iat`, `exp` | When it was signed, and when it stops working: at most 5 minutes later. |
| `jti` | A random ID, new for every token. Each token works once. |

For example, in Node:

```js
import { createHmac, randomUUID } from "node:crypto";

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
const now = Math.floor(Date.now() / 1000);
const body = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
	sub: user.id, email: user.email, name: user.name, plan: user.plan,
	iat: now, exp: now + 60, jti: randomUUID(),
})}`;
const token = `${body}.${createHmac("sha256", process.env.SSO_JWT_SECRET).update(body).digest("base64url")}`;
redirect(`https://academy.example.com/auth/jwt?token=${token}&next=${encodeURIComponent(returnTo ?? "/")}`);
```

A token that is altered, signed any other way (including `alg: none`), expired, meant to live more than 5 minutes, dated more than a minute ahead, or used before is refused: the page says the link did not work and nobody is signed in. Why it failed is in the Worker's logs. `next` is followed only to a page on the site.

Set `SSO_LOGIN_URL` to your product's sign-in page, and someone who opens the site's sign-in is sent there with `return_to` set to the address they wanted; send them back to `/auth/jwt` with a token and `next` set to it. Without it, the sign-in page says to sign in from your product.

```sh
npx wrangler secret put SSO_JWT_SECRET
```

```jsonc
"vars": { "AUTH_MODE": "jwt", "SSO_LOGIN_URL": "https://app.example.com/login" }
```

Used tokens are remembered in the `MAGIC_LINKS` KV namespace until they expire.

### OpenID Connect (`AUTH_MODE=oidc`)

Any OpenID provider: Auth0, Okta, Microsoft Entra ID, Google, Clerk, WorkOS or your own. Register the site with it as a web application (a confidential client) with the redirect address `https://<your site>/auth/oidc/callback`, then set:

```sh
npx wrangler secret put OIDC_CLIENT_SECRET
```

```jsonc
"vars": {
	"AUTH_MODE": "oidc",
	"OIDC_ISSUER": "https://your-tenant.example-idp.com/",
	"OIDC_CLIENT_ID": "..."
}
```

`OIDC_ISSUER` is the issuer exactly as the provider writes it, trailing slash included; the site reads the rest from its `/.well-known/openid-configuration`. Signing in uses the authorization code flow with PKCE, `state` and `nonce`, and the ID token's signature (RS256 or ES256, from the provider's published keys), issuer, audience, expiry and nonce are all checked. The ID token's `sub` becomes the `externalId`; `email` and `name` fill in the user. An address the provider has not verified (`email_verified: false`) is accepted and kept as `emailVerified: false` on the user's metadata; the site never matches people by email.

### For both

- `SSO_METADATA_CLAIMS` names claims to keep on the user's metadata in Monopane, for example `plan,company`. They are updated at every sign-in.
- Sign-out ends the site's session only, not the one with your product or provider.
- The [admin area](#the-admin-area) is not affected: admins sign in with Monopane.
- If Monopane hosts the site, set these in the project's environment variables. `SSO_JWT_SECRET` and `OIDC_CLIENT_SECRET` can only be stored as secrets, and a deployment that needs one and lacks it fails, naming it. Previews keep demo sign-in unless you set `AUTH_MODE` for previews too.
- SAML is not built into these two modes, which are your own product's single provider. A broker that speaks OpenID Connect (WorkOS, Auth0, Okta) covers it; for each client company's own provider, see [People of a client company](#people-of-a-client-company-through-its-identity-provider), which Monopane runs over SAML or OpenID Connect.

### Signing in from tests and monitoring (`TOKEN_SIGN_IN`)

A script cannot open an emailed link. With `TOKEN_SIGN_IN=on` (off unless set to exactly `on`), whatever `AUTH_MODE` is, the site signs a user in from a Monopane [user token](#clients-without-a-server-user-tokens): make one with a key that has `users:write`, then

```sh
curl -c cookies.txt -X POST https://<your site>/auth/token \
  --data-urlencode "token=$USER_TOKEN" --data-urlencode "next=/my-learning"
```

The answer is a redirect to `next` (a path on the site, else `/`) with the same session cookie any other sign-in sets. The site reads the user from Monopane with the token itself, so a token of another project or environment is refused, and signs in as that user (their `externalId`, email address and name). A token works once, within 5 minutes of being made, and only in the body of a `POST`: a request from another site's page (its `Origin`) is refused. Every other refusal is the same `400` `{ "error": "TOKEN_SIGN_IN_FAILED" }`; the reason is in the site's logs. Without the setting, `/auth/token` does not exist.

## Settings

Secrets are set with `npx wrangler secret put NAME` (or `secret bulk`), and locally in `.dev.vars`. The others can go in `vars` in `wrangler.jsonc`.

| Name | Required | What it is |
|---|---|---|
| `MONOPANE_API_KEY` | yes, secret | The site's key. Created by `npm run setup`. |
| `MONOPANE_PROJECT_ID` | yes | Your project's ID (`prj_...`). |
| `SESSION_SECRET` | yes, secret | At least 32 random characters. Changing it signs everyone out. |
| `MONOPANE_ENVIRONMENT` | no | The Monopane environment to read from. Default `production`. An API key works in one environment only, so `MONOPANE_API_KEY` must be a key made for this one. |
| `AUTH_MODE` | no | `demo` (default), `magic-link`, `jwt` or `oidc`. |
| `SITE_NAME` | no | Shown in the header, page titles, certificates and emails. Default `Site`. The project's branding in Monopane, if it names the site, wins. |
| `SITE_TAGLINE` | no | One line under the name on the home page. |
| `BRAND_COLOR` | no | The main colour, `#rrggbb`. See "Making it yours". |
| `BRAND_DARK` | no | The main colour in dark mode, `#rrggbb`, when the brand's dark look has its own (a dark website's accent). Default: `BRAND_COLOR`. |
| `BRAND_HEADER` | no | A colour to fill the header with, `#rrggbb`, for a logo made for a coloured bar (a white logo on purple). Its words, links and menu are white or black, whichever reads on it. Default: none; the header is the page's own colour. |
| `BRAND_COLOR_SCHEME` | no | `light` or `dark` keeps the site so for everyone; `auto` (default) follows each reader's own setting. |
| `BRAND_FONT` | no | The typeface: `schibsted-grotesk` (default), `inter`, `dm-sans`, `manrope`, `ibm-plex-sans`, `plus-jakarta-sans`, `outfit`, `source-serif-4`, `lora` or `system`. |
| `BRAND_RADIUS` | no | Corners in rem, `0` to `1.5`. Default `0.5`. |
| `BRAND_TINT` | no | How much of the colour the greys carry, `0` to `0.05`. Default `0.006`. |
| `BRAND_LOGO_URL` | no | An `https://` address of a logo, shown beside the name in the header. |
| `RESEND_API_KEY` | for magic links, secret | Your Resend API key. |
| `EMAIL_FROM` | for magic links | The sender, on a domain verified in Resend. |
| `SSO_JWT_SECRET` | for `jwt`, secret | At least 32 random characters, shared with your product. |
| `SSO_LOGIN_URL` | no | For `jwt`: your product's sign-in page. |
| `OIDC_ISSUER` | for `oidc` | Your OpenID provider's issuer. |
| `OIDC_CLIENT_ID` | for `oidc` | The site's client ID there. |
| `OIDC_CLIENT_SECRET` | for `oidc`, secret | Its client secret. |
| `OIDC_SCOPES` | no | Default `openid email profile`. |
| `SSO_METADATA_CLAIMS` | no | For `jwt` and `oidc`: claims to keep on the user's metadata, comma-separated. |
| `TOKEN_SIGN_IN` | no | `on` lets tests and monitoring sign a user in with a user token at `/auth/token` (see above). Off unless set. |
| `EMAIL_VIA` | no | Who sends the sign-in email: `resend` (default; your own account, with the two settings above) or `monopane`. Monopane sends it only for sites it hosts, and sets this for you there. |
| `MONOPANE_API_URL` | no | Default `https://api.monopane.io`. |
| `MONOPANE_TEMPLATE` | no | Set by Monopane when it runs this site for a project from a template (see below). Leave it unset in your own copy. |
| `MONOPANE_DEPLOYMENT_TARGET` | no | Set by Monopane on each deployment it hosts: `production` or `preview`. |
| `PREVIEW_URL` | no | Where the admin area's "Preview" button sends, when Monopane has not given the site a preview address: for running a copy and its preview side by side on your own machine. |

If a required setting is missing or wrong, every page says which one instead of failing later.

### Run by Monopane from a template

Monopane can also run this same site for a project with no code at all: a
template. Its people then set it up in Monopane and in the admin area, and
`MONOPANE_TEMPLATE` tells the site to read those settings on every request
(kept a few seconds, as the branding is) instead of the ones above:
`src/lib/settings.ts` says which. They are the look (the brand values, a logo
and an icon), the words (the site's name, the home page's heading and
text, links to a terms and a privacy page, the site's language and the
languages it offers), what is on (the catalogue,
learning paths, selling, certificates, keys for users' own agents, and the
admin area's dispatches) and how people sign in (an emailed link, their
company's single sign-on, or both). A preview deployment shows their draft.
Your own copy reads its own file instead (below).

### The site's own settings: `academy.json`

Run as your own code, the site reads the same settings from
`academy.json` at the root of the repository when it is built: change a
value, push, and the next build has it. As this starter ships it, everything
is on and the words are empty, so the name and the home page's text are
`SITE_NAME` and `SITE_TAGLINE`.

| Section | What it holds |
|---|---|
| `look` | `color`, `darkColor`, `headerColor`, `colorScheme`, `font`, `radius`, `tint` and `logoUrl`, as the `BRAND_*` settings take them (which win over the file), and `iconUrl`: an `https://` address of the icon browsers show in a tab. |
| `words` | `name` (wins over `SITE_NAME`), `heading` (the home page's heading; null: "Welcome to" and the name), `text` (the home page's text; null: `SITE_TAGLINE`, `""`: none), `termsUrl` and `privacyUrl` (links in every page's footer; null: none), `language` (the site's language, a tag of a file in `src/messages`: `"en"` when left out) and `languages` (those its pages are offered in, the site's own always among them; left out: the site's own alone). See "Languages". |
| `header` | `style`: `"bar"` (the default), a bar the full width of the page, or `"floating"`, inset from the page's edges with its corners rounded as the look's, over a see-through ground. |
| `navigation` | Links to your company's own website in the header, after the site's own (on a phone, in its menu): `links`, up to six `{ "label", "url" }` with `https://` addresses, and `action`, one more shown as a button ("Get a demo"), or null. Empty: none. |
| `features` | `catalog`, `paths`, `selling`, `certificates`, `userConnector` (users may give their own agent a key) `dispatches` (the admin area's tab for sending a course to another learning platform) and `accessCodes` (the `/redeem` page where people use an access code, and its links, and seats bought for a team): `true` or `false`. Left out: on. |
| `signIn` | `emailLink` and `singleSignOn`: `true` or `false`; at least one stays on. `access`, who may see the site: `"open"` (the default), anyone reads the catalogue and taking a course asks for a sign-in, or `"signed_in"`, every page asks for a sign-in first (but signing in and out, `/auth/*`, `/admin`, the page that checks a certificate or a certification's award, and a review link) and anyone with an email address can make an account, or `"invited"`, the same, and only the environment's active users and people who come through single sign-on get in: an address the site does not know is sent no email, in the same words (with your own Resend account it is sent a link, which signs no one in). Files in `public/` are served before the site's code runs, so they stay readable by their address. |

The project's branding in Monopane's console still wins over the look and
the name, as it does over the `BRAND_*` settings. When Monopane turns a
site it ran from a template into your own code, it writes that site's
settings into this file, so the build serves the same site.

### Languages

Every word of the user pages is in a messages file per language,
`src/messages/<tag>.ts`: English (`en`), French (`fr`), German (`de`),
Spanish (`es`) and Brazilian Portuguese (`pt-BR`). A page is in the
language its visitor chose from the list at the foot of every page (kept in
a `lang` cookie for a year), else the one their browser asks for (`fr-CA`
gets French, `pt` Brazilian Portuguese), else the site's own
(`words.language`); only ever one listed in `words.languages`. A site
that changes nothing is English only. Dates, numbers, prices and lengths
follow the page's language; the site's name, heading and text, and each
course's own text, are shown as written, marked with their own language. A
page has one address in every language, so search engines index the
site's own. The admin area is in English.

The French, German, Spanish and Brazilian Portuguese words are translated
by AI.

To add a language: copy `src/messages/en.ts` to `src/messages/<tag>.ts`
(a BCP 47 tag: `it`, `ja`, `ar`), translate each message (keep each
`{placeholder}`, and give a counted message the plural forms the language
has), and add the tag to `languages` in `academy.json`. `npm test` fails on
a key missing or extra, or a placeholder that differs from English's. A
language written right to left (`ar`, `he`) turns the pages around by
itself. A new word in a page goes into every file in the same change.

#### A course in several languages

A course is written in one language (its `language`) and may be translated
into others in Monopane: one course, so a person keeps their progress, due
dates and certificate whatever language they read it in. Its translations
come through the Monopane API (`PUT .../translations/{language}` on the
course, a module, a lesson or an activity, then `published: true` on the
course's own; the content model guide says how) or the MCP connector's
`set_translation` and `publish_translation` tools, with which your agent
translates a course for you. The site never shows a language before it is
published.

Each person reads courses in their language: the one they chose, else
their browser's, among the site's languages and every language a
published course is in, so a course can be offered in a language the
site's own words are not (the site's words then stay in the best
language the site has). Each part of a course is shown translated where
it is, else in the course's own words, marked with its own language; a
lesson not translated yet says so once. A course's page lists its
languages, and a quiz is graded in the language it was shown in.
`npm run seed` translates the tour into French, all but its last lesson.

### The site's API key

The site's key does two things, read what is the same for every visitor and sign people in, and it checks for these scopes when it starts:

| Scope | Used for |
|---|---|
| `content:read` | Courses, modules, lessons and activities |
| `sign_ins:write` | Signing a person in, once they opened the link Monopane emailed or came back from their company's single sign-on |
| `sign_ins:vouch` | Signing a person in on the site's word: `AUTH_MODE` `demo`, `jwt` or `oidc`, or emails sent from your own Resend account. Whoever holds such a key can act as any of your users. Leave it out when Monopane sends the emails |

If the key lacks one, the site names it: "MONOPANE_API_KEY is missing the scope sign_ins:write."

`npm run setup` also includes `offers:read`, for [selling a course](#selling-a-course). Without it a course with a price says it is not on sale yet.

The key cannot list or search your users, nor open anyone's record until they have signed in here. When someone signs in, Monopane gives the site a **session token** for that person, good for 30 days, and every page about them (their courses, progress, quizzes, certificates, team, seats, points, agents) is read and changed with it. The token is kept in their session cookie, encrypted, and Monopane takes it only beside the site's key. So a mistake in one page can show a person only what is theirs. What it does not stop: code on your site can act for whoever is visiting it, an admin included, and with `sign_ins:vouch` it can sign in any of your users. Read what you change.

In code: `asPerson` in `lib/bookmark.ts` runs a request as the person signed in, and `createSession` in `lib/monopane.ts` signs one in. A key made for an older version of this site is missing `sign_ins:write`: run `npm run setup` without `MONOPANE_API_KEY` in `.dev.vars` to make a new one, then revoke the old one.

If Monopane hosts the site, it makes the key, without `sign_ins:vouch`. A site that signs people in itself (`AUTH_MODE` `jwt` or `oidc`, or your own Resend account) goes live only once an owner or admin has turned on "Your code signs people in itself" in the Monopane console, under Settings, Environment Variables.

## Adding your own courses

Anything you publish in Monopane shows up on the site within about a minute. Four ways to add content:

- **The site's own [admin area](#the-admin-area)**, at `/admin`: an editor for courses, lessons, activities and quizzes.
- **Ask Claude.** Monopane has a connector at `https://mcp.monopane.io`. Add it as a custom connector in Claude, sign in, and describe the course you want. [`seed/connector-prompt.md`](seed/connector-prompt.md) is a prompt that creates the demo course this way; use it as a pattern.
- **The API or an SDK.** [`seed/seed.mjs`](seed/seed.mjs) is a complete example using `@monopane/sdk`. API reference: https://api.monopane.io/docs
- **The Monopane console**, for looking at what is there.

A course can have a cover image (`imageUrl`), topics (`tags`, which become the filter on the home page) and a length (`estimatedMinutes`). A `video` activity takes an `https` address: YouTube, Vimeo, Loom and Wistia links are embedded, a link to a video file plays in the browser's own player, an MP4 uploaded to Monopane among them, and anything else is shown as a link.

Only published content appears: a course, lesson or activity must be published, and so must the module a lesson sits in. Drafts are not listed and their addresses return "Page not found".

### Learning paths

A path is courses taken one after another, with a certificate at the end (`/paths/<slug>`). Each course in it is required or optional, and a path can be taken in order: then a course opens when the required ones before it are completed. Enrolling in a path enrolls the user in its required courses as each one opens; when every required course is completed, the path is too, and its certificate is issued and checked like a course's. Paths are listed under the courses on the home page and on My learning. With learning paths switched off nobody browses them, but a path required of someone is still on their My learning, and its pages open for them. Make them in the admin area, with the connector, or through the API (`/projects/{projectId}/paths`).

### Hands-on labs

A `lab` activity is work the user does in your real product, checked by your product, or done at a lab provider. It comes in three forms:

- **Checked step by step** (`"mode": "check"`). Each step has instructions and a `checkUrl` on your own backend. When the user presses "Check my work", Monopane sends that address a signed request naming the user (`externalId`, your own ID for them) and the step; your backend looks at its own data and answers `{ "passed": true }` or `{ "passed": false, "message": "..." }`. The lesson shows each step's state and your message, without reloading the page. When every step has passed, the activity is done. [`seed/lab-check-endpoint.mjs`](seed/lab-check-endpoint.mjs) is such an endpoint, with the signature check; it says what the request holds. The signing secret is made in the Monopane console (project Settings, Webhooks, under Lab checks); without one, checks are refused.
- **Embedded** (`"mode": "embed"`, an `embedUrl` and an optional `height`): a lab from a lab provider (or your own sandbox), shown in a frame. When the provider tells your backend the user finished, your backend marks the activity completed through Monopane's progress API with the project's key. The frame gets the `sandbox` and `allow` that lab providers' embed codes ask for (`src/lib/labs.ts`, where to add one a provider needs), and only that lesson's page may frame the lab's address: it is always loaded whole, never swapped in place, so the browser applies its own Content-Security-Policy.
- **Opened at a lab provider** (`"mode": "lti"`, a `providerId`, a `launchUrl` and an optional `passingThreshold`): a lab at a provider that takes LTI 1.3, such as Skillable or Instruqt. "Open the lab" opens it in a new window, where the user is signed in already, and the provider sends the score to Monopane, which marks the activity done. An owner or admin registers the provider in the Monopane console (project Settings, Webhooks, under Lab providers). See https://monopane.io/docs/labs.md.

A lab of any other kind, such as `"mode": "ai"`, shows its description and a line saying that it cannot be done on this site yet.

Labs are made through the API, an SDK or the connector (`createActivity` with `"type": "lab"`); the admin area shows them and changes their titles.

### Practice tasks

A `practice` activity is a task the user does on your own site (a page of this site, or of your product) and that your backend grades, with your own model, a person or fixed rules. Its `url` is where the task is. The lesson shows "Start the task", a link to that address with `monopane_enrollment`, `monopane_activity` and `monopane_return` added, so the task knows where to report and where to send the person back. Your backend checks the enrollment is the signed-in person's, grades the attempt, and reports the result to Monopane with a key that has `assessments:write` (kept on your server, never this site's key). A passed result completes the activity; the lesson then shows the latest attempt: a tick or a cross per answer, what went well, what to consider next time, a level per skill, "Written by AI and can be wrong" when a model wrote it, and "Try again". [`seed/practice-grader.mjs`](seed/practice-grader.mjs) grades a sample task and reports it; https://monopane.io/docs/practice.md describes the result. Practice tasks are made through the API, an SDK or the connector (`"type": "practice"`); the admin area shows them and changes their titles.

### Role-plays

A `role_play` activity is a conversation by text with a character an AI plays, then feedback on it. Add one to a lesson in the admin area: the situation, who the person is and their goal, who the character is and how hard, what the character says first, and what good looks like, one line each; optionally a course the character knows. The form starts as a whole example. **Try it** on the same page has the conversation with the version you last saved, and keeps nothing. On the lesson a person reads who can read the conversation (only them, for 30 days), presses Start, and talks until they end it or run out of messages; the feedback follows your list, with the words it is based on. Ending it completes the activity: the feedback never fails anyone. The page counts how often it was started and finished, never by whom. It uses the budget of the tutor and role-plays (Settings, AI budget); with that used up, the page says so and the activity can still be finished. The forms post to this site, so all of it works without script. See https://monopane.io/docs/role-plays.md.

### Taught sessions

A `taught_session` activity is the AI tutor teaching one subject to one person, section by section, from sources you choose. Add one to a lesson in the admin area: what the tutor should teach, the level, about how long, the courses it teaches from and PDFs of your own. Monopane writes an outline (each section with its goals and what it is taught from), which you change: add, move, edit and delete sections, or have it written again. **Try it** on the same page teaches the version you last saved and keeps nothing; a session can be published only once it was tried as it is. On the lesson a person presses Start, says how well they know the subject, and is taught on a page of its own (`/courses/<slug>/<lesson>/session/<activity>`), the outline beside it showing how far they are. They answer, ask for an example or a simpler explanation, go on to the next section, and can leave and come back. Each answer names the lessons it comes from. A course someone cannot open is not quoted to them unless you chose so when adding it. Covering every section completes the activity; nothing is graded, so put a quiz after it for that. Only the person can read their session, for 30 days; its page in the admin area counts how often each section was reached and covered, never by whom, and says when a lesson it teaches from changed. It uses the budget of the tutor and role-plays (Settings, AI budget); with that used up, the page says so and the activity can still be finished. All of it works without script. See https://monopane.io/docs/taught-sessions.md.

### Hand-ins

A `hand_in` activity is work a person on your team grades: a written answer, a plan, a screenshot or a PDF. Add one to a lesson in the admin area: its instructions, whether people hand in text, files or both, "Graded out of" and "Pass mark" (or leave both empty to grade it passed or not passed), and its reviewers, the admins whose list it waits on. On the lesson a person writes their answer and adds up to five pictures or PDFs; the form posts to this site, whose server sends each file to Monopane and then hands the work in, so it works without script and the upload address never reaches the page. They see it waiting, can hand in again (which replaces what waits), and once graded read passed or not, the points and the feedback, as plain text; who graded is not shown. Not passed, the form is there again; passed, the activity is complete. Their files open through `/courses/<slug>/<lesson>/hand-in/<hand-in>/<file>`, which asks Monopane for a five-minute address for that person's own file; nothing is kept on this site. Staff grade it under **Learners, Grading**: the queue, oldest first, with "For you", a course and a status; and each hand-in's page with the work, the person's earlier hand-ins and the form (points or passed, feedback, a headline). A grade is final. Grading uses the admin's own sign-in: this site's key never grades. Reminders, under Required training, also turns the grading emails on or off. See https://monopane.io/docs/hand-ins.md.

### Work someone watches and signs

An `observation` activity is work seen, not handed in: someone watches the person do it, scores it against your scoring guide and signs. You say who may be asked: people of your project, the person's manager, or addresses outside it. On the lesson the person picks one of them by name; Monopane emails that assessor a link, and neither the person nor this site is ever given it. The link opens `/sign-off/<token>` on this site, with no account: whose work it is, what to watch, each criterion, a note, the day, the place and their name. Opening it records nothing, so a mail scanner cannot sign. What an assessor enters stays on their device, and if there is no connection when they sign it is sent when there is one again; the page says which of the two it is. It asks no search engine in and tells no other site its address. The person then reads the result on the lesson, and can ask again if it was not passed, ended or was taken back. The record says the assessor was signed in, or signed by a link sent to their address: never that anyone checked who they are. These activities are made through the API, an SDK or the connector; the admin area shows them and changes their titles. The link needs Monopane to know this site's address (it does when Monopane hosts it; otherwise set it under Required training, Reminders). See https://monopane.io/docs/hand-ins.md.

### Live sessions

A `live_session` activity is done by attending a session at a set time, held in your own meeting tool. Add one to a lesson in the admin area (its title, what it covers, and whether Monopane emails the people who register), then schedule its times under Learners, Live sessions: date, time and time zone, length, places, the meeting link or a place, and who runs it. The lesson lists the coming times with the places left; a person registers, or joins the waiting list when every place is taken. Their own session then shows first, in the session's own time zone ("15:00 to 16:30, London time"), with Join (the meeting link, prominent from 15 minutes before the start), Add to calendar (the calendar file, read by this site's server at `/courses/<slug>/<lesson>/sessions/<session>.ics`, so your Monopane address is never in the page), Change session and Cancel my place. "My learning" lists what is coming up. The site marks who came on the session's page, one by one, everyone at once, or from the meeting tool's attendance file (checked first), and attending completes the activity: there is no "Mark as done". With a Zoom account connected in the Monopane console (Settings, Meetings), scheduling also offers "Make a Zoom meeting": it follows the session's time, each person gets a link of their own, and those who stayed long enough are marked when it ends; anyone in the meeting who matches nobody registered is listed on the session's page to match by hand. Once it is over, the recording's address set there shows in the lesson to everyone enrolled.

### Embedded pages and templates

An `embed` activity shows a page you host somewhere else (a game, a simulation, an interactive explainer, a notebook) in a frame in the lesson, `height` pixels high (600 unless you set it), with "Open in a new tab" under it for a browser or network that refuses the frame. The user marks it done, as a link. The frame gets the `sandbox` and `allow` of `src/lib/embeds.ts` (scripts, its own storage, forms and new windows; full screen; it cannot move this page elsewhere) and no referrer, and nothing about the user is put in its address. Like an embedded lab, its lesson is always loaded whole, so only that page may frame the address. Give the address the page ends up at: one that redirects to another host is refused by the browser. The framed site sees the visitor's IP address, as any site they open does; say so in your own privacy notice if it is someone else's site.

An `external_link` with a `buttonLabel` ("Make your own copy", "Open in Claude") or an `imageUrl` (a preview) is shown as a card with the picture and a button instead of the bare address: a template the user opens and copies. Both are set in the admin area too.

## Selling a course

A course can have a price. People then pay before they can start it, on a payment page hosted by Stripe, and the money goes straight to your own Stripe account. Monopane does not hold it and takes no part of it.

1. **Connect Stripe**, in this site's admin area under Payments (`/admin/payments`), signed in as an owner or admin of the project. Stripe asks for your business and bank details, then sends you back there. The live site connects the account that takes real payments; a preview that reads another environment connects a test account of its own, where no money moves.
2. **Put a price on a published course**, under Prices on the course's page in the admin area (`/admin/courses/<course>`), as an owner or admin: a name, an amount, a currency, and once, every month or every year. Archive one there to take it off sale. Or ask Claude through the connector ("put a price of 49 dollars on the course A tour of this site"), or call the API with your setup key:

   ```bash
   curl https://api.monopane.io/projects/$MONOPANE_PROJECT_ID/offers \
     -H "Authorization: Bearer $MONOPANE_SETUP_API_KEY" -H "Content-Type: application/json" \
     -d '{"courseId": "crs_...", "name": "Lifetime access", "amount": 4900, "currency": "usd"}'
   ```

   `amount` is in the currency's smallest unit: 4900 is $49.00. Add `"interval": "month"` or `"year"` for a subscription. A price cannot be changed afterwards; archive it and make another.

The site needs nothing else. The course's page shows the price and a "Buy" button (with more than one price, the newest comes first and has the main button); the buyer pays on Stripe's page and lands back on the course, enrolled. "My learning" marks it as purchased, and the order appears in the admin area.

What to know before you sell:

- **Until Stripe has approved your account**, a course with a price says "This course is not on sale yet".
- **People already enrolled stay enrolled** when a course gets a price. To let someone in without paying, enroll them through the API with `"grant": true`, or give their company access codes (below).
- **A company's people, invoiced some other way**: make access codes under Sales, Access codes, one code for a group (with a number of seats) or a code for each person, for a course or a learning path. People redeem one at `/redeem` ("Have an access code?" on a paid course's page and on My learning), or from a link to `/redeem?code=...`, and are enrolled without paying. The code's page shows who used it and how far they are; when the deal ends, "Take back access" ends theirs.
- **Seats for a team**: give a price (paid once) a number of seats, in the admin area on the course's page under Prices ("Seats for a team, up to", when adding the price or beside an existing one) or in Monopane (`maxSeats` on the offer, `PATCH /projects/{projectId}/offers/{offerId}`), and a course's page also offers "Buy for a team": how many seats and who they are for, then Stripe's page, which charges the price for each seat. The buyer is enrolled in nothing; their Seats page (under My learning) lists a code for each seat, to copy as a link, download as a CSV file, email (on a site Monopane hosts), replace or use themselves, and shows how each person who used one is getting on. It needs `accessCodes` on, as well as `selling`. Unused seats are refunded in the admin area under Orders, "Refund unused seats".
- **Seats in a company's own learning system**: a price made with `"delivery": "lms"` (in the admin area on the course's page under Prices: "Sold", "For an organization's own LMS", with its seats and, if they last a while, "Days the seats last", neither changeable afterwards; or `POST /projects/{projectId}/offers`, with `maxSeats` and `durationDays`) is offered on the course's page as "Use it in your own LMS": how many seats and for which organization, then Stripe's page. Such a price leaves the course free here. Once paid, the buyer's Seats page shows the seats used and until when, the people their learning system sent with how far each is, "Make a set-up link" (a page for whoever runs that system, who downloads the course's package or connects it through LTI, with no account) and "Buy more seats", which also moves the end on. The admin area's Dispatches tab of the course shows it, bought by whom. It needs `selling` on.
- **Refunds** are made in the admin area under Orders, by an owner or admin of the project, or in Stripe's own dashboard. A full refund ends the buyer's access to the course and the certificate they earned in it; their progress is kept, and they can buy it again.
- **A subscription that ends**, because it was cancelled or could not be paid, ends access in the same way.
- **A course with a price inside a learning path** is still bought on its own. Enrolling in the path does not include it, and a path taken in order waits at it until it is bought.
- **The site's address must be one Monopane knows for your project**, because that is where buyers are sent back to. It is, when Monopane hosts the site. Hosting it yourself, add the address to the project's sign-in addresses, the same list the admin area needs.
- **To try it without real money**, use an environment other than production: it sells in Stripe's test mode, on a test account you connect in the same way from that environment, and takes Stripe's test cards.

## The admin area

`/admin` is for the people who run the site. It opens on an overview (published courses, enrollments, completions, the newest users, and what is left to set up) and has these parts, grouped in its menu as most learning systems group them: **Content** (Courses, Learning paths, Content library, Files), **Learners** (People, Required training, Certifications, Grading, Live sessions, Discussions, Reports), **Sales** (Orders, Payments, Access codes) and **Setup** (LTI platforms, Import, CRM, Settings):

- **Courses.** Make a course, write its lessons and activities (readings, videos, links, and quizzes with four kinds of question), group lessons into modules, put things in order, and publish. Everything starts as a draft. A user sees a lesson only when the course, the lesson, its module and the activity are all published; "Publish everything" lists what it will publish and, once you confirm, does all of them at once. What you change shows on the site straight away, and saving a part learners already see says so. Moving a published course back to draft is in the course's menu, and asks first. "Preview as a learner" shows the course as a learner sees it, drafts included, with every button they would press shown and turned off: nobody is enrolled and nothing is recorded.
  - A course's, module's, lesson's or learning path's page has "Publish at" and "Unpublish at" under its details, in UTC: Monopane publishes the draft, or takes it back to a draft, within minutes of that time, as long as whoever set it may still do so then. Empty a field to clear its time. An admin who signs in with their work email and no Monopane account cannot schedule; their save is refused. Only that item changes, so schedule each part that should go live. See https://monopane.io/docs/content-model.md.
  - "Draft from a document" makes a new draft course from a PDF, a PowerPoint or Word file (up to 10 MB and 100 pages or slides), or pasted text, and who it is for: AI writes its modules and lessons, each with a reading and a quiz whose explanations quote the passage each question tests. A presentation's speaker notes are used too, and its hidden slides are left out; pictures and scans are not read, and the finished draft says when that was much of the document. It takes a minute or two, carries on if you leave the page, and opens the draft when it is done; read it through and change it before you publish it. The document's text is sent to Anthropic's Claude, and neither this site nor Monopane keeps the document. It needs AI included for your organization or a monthly AI budget above zero, which an owner or admin sets under Settings, AI budget, and each draft counts towards it. Through the API it is `POST /projects/{projectId}/courses/drafts`.
  - "Rebuild an old course" is for a course that no longer runs, or whose source is lost: a Flash project, a SCORM package, or the pages, narration and pictures that are left. Send its files in one zip (up to 500 MB, without the videos) and confirm that you may adapt the course. AI reads them and shows an outline, what it would leave out and about what the rest costs; nothing is made until you press "Make the draft course". The new draft course comes with a report: what was taken from the old course and from which file, what AI wrote, what was left out, and the questions whose right answer the files do not say, which start with "[Check the answer]". It takes some minutes and carries on if you leave the page. The text and pictures are sent to Anthropic's Claude, and recordings are turned into text by Cloudflare Workers AI. Monopane deletes the files once the draft is made, when you press "Delete the files", and after 7 days at the latest. Nothing in them is ever run, and a course left only as Flash files (`.swf`) cannot be read yet. It uses the same included AI or monthly AI budget as a draft from a document. Through the API it is `POST /projects/{projectId}/courses/rebuilds`.
  - "Rehearse", on a course's page, sends AI readers through its readings, video transcripts and quizzes, drafts included, before people take it. They say which questions the course never answers, which are answered another way than marked, which can be guessed and which words are not explained, each linked to the lesson or quiz to change. They are not people: what they find is advice and never stops a publish. Nothing is recorded for any learner. The course's words are sent to Anthropic's Claude. The page says about what it costs first; it needs the same included AI or monthly AI budget as a draft.
  - A course's Translations tab puts it in other languages: say which language it is written in, add a language, and translate it part by part (the course, its modules, lessons and activities), the original beside each field; a quiz keeps its questions and right answers, and a typed question takes its answers in that language. Each part says "Translated", "Not translated" or "Changed since translated" (changed in any way after its translation was saved). "Preview in" shows the course in the language, drafts included; publish it and learners can read it in that language, any part or field left untranslated in the course's own words. "Translate the rest with AI" on a draft language has Monopane translate every part not translated yet, as a draft to read before publishing (it uses the same included AI or monthly AI budget); your own agent can translate through Monopane's tools as well.
  - A course's Versions tab lists what learners saw after each change to the course (the 50 newest), with what changed. Restore one and it is published at once; anything else learners saw in the course is archived, drafts stay as they are, and what learners saw just before is kept, so a restore can be undone the same way. A module of the course that other courses also use is changed in them too.
- **Learning paths.** Make a learning path, add courses to it, put them in order, mark a course optional, choose whether they are taken in order, and publish it.
- **Content library.** Courses your company licenses from Go1, searched by words, topic and language. One added becomes one of your courses: enroll people, assign it and give certificates as for your own; it plays in Go1's player and its completion comes back from Go1. An owner or admin connects Go1 first, in the Monopane console.
- **Files.** The pictures, PDFs and videos uploaded for your courses, newest first, with how much is kept in all, and those that have not arrived, such as the ones an import that was cut off did not copy. A video activity takes a video's address or an MP4 file (H.264, up to 500 MB), which goes from the browser straight to Monopane, and a caption file (WebVTT, `.vtt`) for each language.
- **People.** Everyone who can sign in, to search by name, email or reference and to order by name or by when they joined; then the courses and paths each is enrolled in, how far along they are, and what they did lately.
  - "Add a person" adds someone before they ever sign in, with their name and email address, optionally enrolled in a course or path and invited by email (a link that signs them in once, within 7 days). They are the same person when they sign in with that address.
  - "Upload a list" adds many from a spreadsheet saved as CSV, its first line naming the columns (`email`, and `name` or `first name` and `last name`), up to 500 a file, optionally all enrolled in a course or path. Every line is checked first: a file with a problem adds nobody and names each line to fix. Afterwards the page says who was added, who was there already, and any line not done.
  - "Update details" brings in what your HR system knows of people (department, job title, location, employee number, cost center, start date and manager) from its export saved as CSV, up to 10,000 people a file. The file is checked first and the page lists, line by line, what it would add, change or cannot do; "Make these changes" does exactly that, or nothing if someone changed in between. People are found by email address; columns it does not know (a salary, say) are left alone and not kept. Where people sign in elsewhere, a file only updates the people already here. A company with a directory sends these through directory sync instead.
  - On a person's page: their work details, who they report to, "Their team" and "Their team's reports"; "Change work details" sets them one at a time, the manager by email address. The people list filters by department and location, and by a client company when reached from Reports.
  - On a person's page: enroll them in a course or path, drop a course (their progress is kept, and "Enroll again" brings it back), send an invitation, and "End their access": they are signed out within a few minutes and cannot sign in again, their records kept, until "Let them sign in again".
  - For a quiz that limits attempts (set under "Attempts allowed" and "Wait after a failed attempt" in the quiz editor), a person's page shows the attempts they used, and "Reset attempts" gives them all back: their next try is the first again, with no wait.
  - People are added ahead only where this site signs them in itself (an emailed link, or demo sign-in). With `AUTH_MODE` `jwt` or `oidc`, or a company's single sign-on, they appear the first time they sign in.
  - Its Admins tab lists the people who help run the site without a Monopane account, and adds one by their email address (they must be a person here already) as an Admin, Editor, Viewer or Recipient, changes their role or removes it. Admins do everything but connect payments, change the domain, a company's sign-in, the AI budget or whether publishing waits for approval; editors change courses and people; viewers look; recipients see only Dispatches, where they download the packages of courses sent to other learning systems (for a client collecting their own, given only by an admin). A recipient given a company, chosen from the site's (the companies of its people) and changeable on the row, is that client's training lead: they see only My company (the people whose company or parent company is theirs, each with their required training, progress and certificates, the training report's numbers and CSV, and Remind for those overdue). A client you send courses to, for its own learning system, takes a project of its own. You give a role up to your own. They sign in at `/admin` with their work email (see Signing in below).
  - Its Single sign-on tab lets the people of a client company sign in through their company's own sign-in, by SAML or OpenID Connect ([People of a client company](#people-of-a-client-company-through-its-identity-provider)): add the company and its email domains, give their IT administrator what their identity provider asks for or a set-up link (shown once, for seven days), set their side, turn it off and on, or remove it. Directory sync lets their directory (Okta, Microsoft Entra ID or any SCIM 2.0 one) add people, end a leaver's access at once and enroll its groups in the courses and paths you tick; its secret is shown once. Owners and admins change these; anyone else sees them.
- **Reports.** For each course and path: how many are enrolled, in progress, completed and dropped, and the share who completed (of those not dropped), as Monopane counts them. "Download CSV" gives every enrollment, with each person's name, email address, state and dates, then their work details, manager and client company, for a spreadsheet. Its Trends tab shows how many enrolled, completed, did something and earned a certificate each week or month (the last 12 or 26 weeks, 12 or 24 months), for a course or path, with the numbers and a CSV; people who did something are counted from the day the site's Monopane started recording it. Both tabs narrow to a client company (a company's single sign-on), a department, a location or a manager's team; a manager's page and a client company's page link to theirs.
  - **Quizzes and packages**, a tab of Reports: each quiz's results by question (how many get it right the first time, the options people choose, the wrong answers given most, and a note on a question most people get wrong or that does not tell who knows), and each SCORM package's people, completed, passed and failed, and the time the package itself recorded, the only time shown. A lesson's quizzes and packages have a "Results" button; each page downloads as CSV.
- **Required training.** A course or path that people must take by a date, once or every few months. "Assign training" assigns it to people named by email or reference, to a group (everyone whose field in their user data, such as `department`, has a value) or to everyone. A rule keeps it assigned to a group as people join; someone who leaves keeps what they completed and loses what is open. The report says, per course and path (and per group), how many are on time, late, overdue, excused or expired, as of today or a past date, and downloads as CSV. An assignment's page changes its due date, excuses the person (owners and admins only, with a reason) or withdraws it. Users see what is due, and what is overdue, first on their "My learning" page; Monopane emails them reminders; Reminders, beside the report, turns the emails off or on and sets how many days before the due date they start, how often they repeat while overdue, the name they come from and the site address they link to (owners and admins; everyone else sees how they are set). An "acknowledgement" activity is a statement a user confirms, kept with the time and the statement as it was shown.
- **Certifications.** The proof and credits people sent, the longest waiting first: accept each or not, with a reason they can read. Then the people who did everything but wait for an approval, and the list of certifications, each linking to its page on the site. Nobody decides about themselves. A certification's rules are written through Monopane's API: see https://monopane.io/docs/certifications.md. Reminders, under Required training, turns each of its four emails on or off.
- **Orders.** What has been bought, newest first, with who bought it, the amount and where it stands. An owner or admin of the project can refund a paid order from its row. See [Selling a course](#selling-a-course).
- **Payments.** The site's own Stripe account: whether it is connected and can take payments, and connecting or disconnecting it (an owner or admin; everyone else sees where it stands). Disconnecting asks first, and is refused while a subscription is still being paid through the account.
- **Access codes.** Codes that let a company's people into a course or learning path without paying here, for a deal you invoice yourself: one code for everyone (typed by you or made for you, with a number of seats) or a code for each person (download them as CSV), with an optional end date for redeeming and the email domains its people must be at. A code's page lists who used it and how far each has got; turn it off and on, change it, add codes, or "Take back access", which asks first and then ends the access it gave (their progress is kept). A code nobody used can be deleted. Owners and admins make and change them; anyone else sees them.
- **Dispatches and LTI platforms.** LTI 1.3 calls the other LMS the *platform* and this site the *tool*, so a registered LMS is an LTI platform here, as it is in Monopane's API. A course's Dispatches tab sends it to another LMS: as a small SCORM package to load there, through LTI 1.3 set up for that one LMS, or offered on one of your LTI platforms. Under LTI platforms, register another LMS once (with a registration link, or by typing in the values it gives you), and its teachers add any course offered on it from their content selection. "Edit limits" in a dispatch's menu changes its name, users, end date and LMS addresses; it keeps working in their LMS. A dispatch launched through LTI lists the LMS courses it was opened or placed from; for one, "Show people" asks that LMS who is in it and shows who has not opened the course yet. Nothing of that list is kept. These are for the project's owners and admins. Sales, Dispatches lists every dispatch of the site in one place, with its packages to download for owners, admins and Recipients.
- **CRM.** The site's connection to your HubSpot account: "Connect HubSpot" takes you to HubSpot to approve, and Monopane then keeps each person's courses enrolled in and completed, learning paths completed, credentials held and last active date on their HubSpot contact (matched by email address), and a summary on the contact's company (the people enrolled, those active in the last 30 days, completions, the last one's date), within minutes of each change. It counts who it matched, who is not in HubSpot, who has no email address and whom HubSpot refused, each a list. Two settings: add people who are not in HubSpot as contacts (off at first), and link a contact with no company to the company at their email address's domain (on). "Send everyone again" sends everyone; "Disconnect" stops it and leaves what was written in HubSpot. Each environment connects its own account. Only owners and admins with a Monopane account connect or change it. **Salesforce** connects the same way, as a production org or a sandbox, by a Salesforce administrator (Monopane adds fields named "Academy: ..." to Contacts, Leads and Accounts, an object Academy Enrollment with a record per enrollment, and a permission set "Academy (Monopane)", which needs Customize Application): a person is matched to their Contact, else their Lead; adding people makes a Lead, never a Contact; the company is the Contact's Account, never one found by domain; the people list counts addresses on several records. "Add people from Salesforce" (off at first) also brings people in: the Contacts of a list view you choose, or those whose field (or whose Account's) has the value you set, become people of the site with their company, parent company, job title and department, and up to three more fields you name, which a training rule can assign by. One who leaves the view or stops matching has their access ended and keeps their learning; nothing is written to Salesforce for this.
- **Settings.** The site's look (its main colour, typeface, corners, greys and logo, with "Suggest from our website" to start from your own site) and its name, saved at once; they are the project's branding in Monopane. Run by Monopane from a template, also the icon, the home page's heading and text, links to your terms and privacy pages, what is on and how people sign in: "Preview" keeps them as a draft and opens the preview address, "Save" makes them live, "Discard draft" drops the draft. Its Domain tab adds your own domain (with the one DNS record to set) and removes one after asking. Its Points tab turns on points for finishing activities, courses and learning paths (with a streak of days on My learning and what a course or path earned on its completion page) and a leaderboard at `/leaderboard` for signed-in people, which each person can hide themselves from; Monopane awards the points. Its Tutor tab turns the tutor on and counts how much it is used; it answers only while it also has a monthly AI budget of its own. Its AI budget tab sets that budget, in US dollars, and a second one that drafting, rebuilding, translating and rehearsing courses, and keeping lessons up to date share, and shows what each spent this month; 0 turns the tutor off, and the others once any AI included for your organization is used up. Its Approval tab makes publishing wait for an owner's or admin's approval on the Review page. Owners and admins with a Monopane account change these two, here or in the Monopane console. Its Writing style tab holds the site's house style in Markdown (up to 5,000 characters; empty clears it): drafts from a document and coding agents that read the project follow it; it is the project's `writingInstructions` in Monopane, changed by owners and admins. A value Monopane refuses is shown next to its field. Owners and admins change them; anyone else sees them as text.

**The agent.** While Monopane has its agent open to your project, the menu has an Agent button for people signed in with a Monopane account. It answers questions about your courses, people and training from what you may see yourself, and what it would change waits as a plan: nothing changes until you approve it. It is the agent of Monopane's console, with the same conversations, which only you can read. Your question and what it reads to answer are sent to Anthropic's Claude. It uses the AI included for your organization, then the monthly AI budget. Through the API it is `POST /projects/{projectId}/assistant/messages`.

When you are signed in as an admin, a course and a lesson on the site itself carry an "Edit" button that takes you to it in the editor.

What each person may do is Monopane's to say, by their role in the project: someone who may only look (a viewer) sees every page and none of the buttons that change something, and owners and admins alone refund, excuse and send courses to other LMSs.

**Writing without Markdown.** A reading's text, a video's transcript and a quiz question's explanation are written in a visual editor: a toolbar (heading, subheading, bold, italic, code, link, bulleted and numbered lists, callout, block of code, picture, video) over the text, shown as the lesson will show it; a callout's kind is chosen at its start, a block of code's filename typed at its top, and a picture's caption asked with its address. It stores Markdown, so Monopane and every other client see what they always saw, and it offers exactly what the site shows (`src/lib/markdown.ts`), nothing more. A text opened and saved again is sent exactly as it was. From the keyboard: Tab reaches the toolbar and then the text, the arrow keys move along the toolbar, Alt+F10 goes from the text to the toolbar and Escape back, and Ctrl (⌘ on a Mac) with B, I, E or K makes bold, italic, code or a link. "Plain text" in the toolbar shows the plain text box instead; the browser remembers that choice. Without JavaScript the text box is all there is. To turn the editor off for everyone, delete the `<script>` that imports `text-editor` in `src/layouts/Admin.astro`: the boxes then take Markdown. The editor is `src/lib/admin/text-editor.ts` and `src/components/ui/TextEditor.astro`, and uses no library.

- **Signing in.** Go to `/admin` and you are sent to Monopane to sign in, then back. The page asks for a work email first, in your site's own logo, name and colour (its branding), for the site's admins without an account (People, Admins): Monopane emails them a six-digit code, or sends them through their company's sign-in when their email domain has one; a browser that gave a code skips it for 30 days. Anyone who can open the project in Monopane chooses "Sign in with a Monopane account instead"; that always works, even when a company's sign-in is down. Nobody else can sign in, and there are no admin accounts or passwords on the site: Monopane, never the site, decides who signs in.
- **What the site holds.** Monopane hands the site a token that acts for you: it can edit this project's courses, add, enroll and deactivate its users (never act as one of them), give them back their quiz attempts, assign their training and, as an owner or admin, change the site's settings, domain, AI budget and training reminders, in one environment, for an hour, and nothing else. The site keeps it in an encrypted cookie that scripts cannot read, and uses it only on the server. The site's own API key still cannot change a course.
- **Where it works.** Monopane only sends you back to addresses it knows belong to the project: its `monopane.dev` address and its verified domains when Monopane hosts the site. For a copy you host yourself, or for `http://localhost:4321` on your own machine, add the address first:

  ```bash
  curl -X PUT https://api.monopane.io/projects/$MONOPANE_PROJECT_ID/sign-in/addresses \
    -H "Authorization: Bearer <an unrestricted API key>" -H "Content-Type: application/json" \
    -d '{"addresses":[{"url":"http://localhost:4321"}]}'
  ```

  This replaces the list, so send every address you want kept. Preview deployments cannot be used for admin sign-in.
- **Leaving.** "Leave admin" ends the token at Monopane and removes the cookie. Otherwise it ends by itself after an hour and you are asked to sign in again.

The code is in `src/lib/admin/` (`sign-in.ts`, `session.ts`, `api.ts`, `pages.ts`, `content.ts` for the editor, `paths.ts` for paths, `users.ts` and `people.ts` for people, `admins.ts` for People, Admins, `reports.ts` and `results.ts` for Reports, `preview.ts`, `training.ts` for required training, `settings.ts` for Settings) and `src/pages/admin/`. Every change in the editor is an ordinary form post, so it works without JavaScript. `src/middleware.ts` refuses any form sent to `/admin` from another site and marks every reply from it as private.

## The catalogue for agents

People ask AI agents what to learn. The site answers them in two files that list every published course and learning path, with its address, description, topics, length and whether it is paid, and nothing about anyone:

- `/catalog.json`, for an agent or a tool to read: `{ version, name, description, url, llms, courses: [...], paths: [...], connector }`. Each course has `id`, `slug`, `title`, `description`, `url`, `tags`, `estimatedMinutes`, `access` (`open` or `paid`) and `imageUrl`, `languages` (the languages it can be read in, its own first), and `level`, `language` and `audience` when the course has them. Each path lists its courses' slugs in order. `connector` is `{ url, auth: "bearer", authMethods: ["oauth", "bearer"], keys }`: the user connector's address, how it signs people in (`oauth`: an agent given the address signs in on the site at `/connect`, no key; `bearer`: a key sent as a header) and the page where a signed-in person makes the key.
- `/llms.txt`, the same list as text in the [llms.txt](https://llmstxt.org) format, to read straight into a prompt.

Both are built from the same reads as the home page (`lib/catalog.ts`) and kept like it: 10 seconds for a visitor who is not signed in. Monopane's agent skills include `course-guide`, a template for a skill of your own that recommends one or two courses from `/catalog.json`: copy it, set your address, and publish it for the people who take your courses.

## Learning with your own agent

Monopane can also teach a course through a person's own AI agent: each project has a user connector, an MCP server at `https://api.monopane.io/projects/<projectId>/learn/mcp`, and at `/mcp` on each of the project's production addresses when Monopane hosts the site (`https://learn.acme.com/mcp`, `https://acme.monopane.dev/mcp`), that finds the courses, teaches them one activity at a time, takes the quizzes with the person and records their progress. It acts as the person only, never with the site's key.

The "Connect your agent" page and `/catalog.json` give the address on the site's own host when Monopane serves it as the project's production (`MONOPANE_DEPLOYMENT_TARGET=production`) on one of the project's addresses, and the `api.monopane.io` address otherwise: on the deployment's own permanent address (`MONOPANE_DEPLOYMENT_HOST`), under `npm run dev`, or on a site hosted elsewhere. On those addresses `/mcp` is always the connector, before anything the site serves.

**Adding it by its address.** Claude, ChatGPT and most editors add a connector by its address alone (either address above) and ask the person to sign in. Monopane sends them to this site's connect page (`/connect?request=...`, on the site's custom domain, else its `monopane.dev` address): it signs them in the site's usual way, names the agent as it named itself (nobody has checked it) and the address it takes them back to, and asks. "Allow" answers Monopane as the signed-in user; the agent then acts as that user, renewing its token for up to 90 days. "Deny" sends the refusal back. The page is never kept by a cache nor shown inside another page, and a form sent from another site is refused. The code is `connectPage` in `lib/pages.ts` and the "Agents added by the connector's address" functions in `lib/monopane.ts` (`GET` and `POST .../connector-requests/{requestId}/answer`, with the person's session token). Hosting the site yourself, tell Monopane where its connect page is: mark its address, among the project's sign-in addresses (as for the [admin area](#the-admin-area)), with `"connectPage": true` (one address, in production; the list is replaced whole, so send every address you keep):

```bash
curl -X PUT https://api.monopane.io/projects/$MONOPANE_PROJECT_ID/sign-in/addresses \
  -H "Authorization: Bearer <an unrestricted API key>" -H "Content-Type: application/json" \
  -d '{"addresses":[{"url":"https://learn.example.com","connectPage":true},{"url":"http://localhost:4321"}]}'
```

Mark `http://localhost:4321` only to try the page on your own machine: while it is marked, everyone who adds the connector is sent there. Until an address is marked, a site hosted elsewhere gives its people a key.

**Using a key.** An agent that takes a header instead uses a key the person makes on "Connect your agent" (`/my-learning/agent`, linked from My learning). That page also lists the agents allowed on the connect page, and "Disconnect" ends one at once.

- **Making a key.** A signed-in user names a key and gets it once, in the reply to the form, with the connector's address and settings to paste into Claude Code, Claude Desktop, Cursor and VS Code. The key acts as that user and nobody else, with the same limits as the user's own pages (published content, their own progress, no enrolling or buying), and lasts until it is revoked. A user may have ten.
- **Seeing and revoking keys.** The page lists the user's keys by name, never the key itself; "Revoke" ends one at once.
- **Kept nowhere.** The key is never put in an address, written to a log, or kept by a cache: the page, like every page a signed-in user sees, is `private, no-store`, and a form sent from another site is refused.

The site makes these keys as the person, with their session token (`POST /projects/{projectId}/users/{userId}/api-keys`; listed and revoked under the same address). The code is `agentPage` in `lib/pages.ts`, `lib/agent.ts` (the address and each agent's settings) and the agent functions at the end of `lib/monopane.ts`.

## How it works

Every request is handled on the server, in a Cloudflare Worker. The Worker calls Monopane with the site's key; the browser never talks to Monopane and never receives the key.

```
src/
  middleware.ts          checks the settings and the key, works out who is signed in
  lib/pages.ts           what each page does: one function per page, no markup
  lib/catalog.ts         /catalog.json and /llms.txt, the catalogue for agents
  lib/agent.ts           the user connector's address and each agent's settings
  lib/monopane.ts        every call to Monopane, in one file
  lib/auth/              sign-in adapters: demo.ts, magic-link.ts, jwt.ts, oidc.ts, and the interface;
                         single-sign-on.ts sends a client company's people to its identity provider
  lib/session.ts         the encrypted session cookie
  lib/bookmark.ts        the bookmark a signed-in person's reads carry
  lib/quiz.ts            reading a submitted quiz form
  lib/text.ts            turning a reading's text into HTML
  lib/video.ts           working out how to show a video's address
  pages/                 one file per page: the markup only
  components/            the course tile
  layouts/Base.astro     the frame around every page
  styles/global.css      colours, typeface and shared components (Tailwind CSS)
seed/                    the demo courses and path
tests/                   unit tests, an end-to-end test, a check of the built site
```

Things worth knowing before you change it:

- **Quiz answers never reach the site.** Activities are requested with `answers=omit`, so Monopane leaves the answer keys out. Quizzes are marked by Monopane, which says which questions were right and nothing more.
- **Course content is cached for 30 seconds** in the Worker's memory, because it is the same for every user. Past that it is still served at once, for up to five more minutes, while a fresh copy is read in the background for the next visitor (stale-while-revalidate), so only a first read or one after a quiet spell is waited for. The branding and settings are kept 5 seconds and never shown past that, so a change to them shows on the next page. A change made in the admin area clears what is kept, so it shows at once. Progress is never cached. Change `CONTENT_CACHE_SECONDS` and `STALE_SECONDS` in `lib/monopane.ts`. Cloudflare runs a site as several copies at once, and starts new ones often, so content (never the branding or settings) is also put in the Worker's own cache (the Cache API, per Cloudflare location) with the time it was read: a copy that has just started takes it from there instead of waiting for Monopane again, and shows it no longer than the copy that read it would.
- **Reads happen together.** The middleware checks the key, reads the look and the course list (and, for the home page, the paths and ratings) and checks who is signed in at the same time, and the home, course and lesson pages read what does not depend on something else at the same time: a page waits for its slowest read, not for all of them in a row.
- **A signed-out visitor's pages may be kept for 10 seconds.** The catalogue, a course and a learning path, shown to someone not signed in, and `/catalog.json`, `/llms.txt` and `/search.json`, are sent with `Cache-Control: public, max-age=10, s-maxage=10` and `Vary: Cookie` (and `Accept-Language`, in a site that offers more than one language or has a course in more than one: the catalogue for agents is English, each course in its own words). Every other page, every page for a signed-in user or admin, and any reply that sets a cookie is sent with `private, no-store`, so nobody sees old progress. Hosted on Monopane, a kept signed-out page is also sent with `Monopane-CDN-Cache-Control: s-maxage=10, stale-while-revalidate=300`, which only Monopane's cache reads: for five minutes past its 10 seconds it answers from the kept copy while a new one is made, so a signed-out visitor may once see a page up to five minutes old. See `lib/caching.ts`.
- **A signed-in person's reads are answered near them.** Monopane's database has read-only copies around the world. Every answer of Monopane's carries a bookmark (`X-Bookmark`: how far the database had got), and a read that sends it back is answered by the nearest copy that has got as far, so the page is quicker and still shows every change the person made, whichever copy of the site handled it. The site keeps a signed-in person's bookmark in a cookie and sends it with their reads; the course content it keeps for everyone is read without one. A missing or stale bookmark only makes a page slower. See `lib/bookmark.ts`.
- **The cookies the site sets**, all `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` with the `__Host-` prefix over https (the prefix is left off on `http://localhost`):

  | Cookie | Holds | Lasts |
  |--------|-------|-------|
  | `__Host-site_session` | who the user is and their Monopane [session token](#the-sites-api-key), encrypted with `SESSION_SECRET` | 30 days, or until they sign out |
  | `__Host-site_oidc` | the state of a sign-in through your identity provider (`AUTH_MODE=oidc`) | 10 minutes |
  | `__Host-site_sso` | the state and verifier of a sign-in through a client company's identity provider | 10 minutes |
  | `__Host-site_bookmark` | the signed-in user's bookmark, nothing else | a day, or until they sign out |
  | `__Host-lang` | the language the visitor chose at the foot of a page, a tag, nothing else | a year |
  | `__Host-admin` | the admin's Monopane token, encrypted | an hour, or until they leave |
  | `__Host-admin_start` | the state of an admin sign-in | 10 minutes |
  | `__Host-admin_left` | that the admin chose to leave, so the next sign-in asks for their password | 30 days, or until they sign in again |
  | `__Host-admin_bookmark` | the admin's bookmark, nothing else | a day, or until they leave |
- **Links are fetched ahead.** The site fetches a link's page while the pointer rests on it or it has focus, and on a touch screen from the moment a finger comes down (`src/layouts/Document.astro`; Astro's own `prefetch` is off in `astro.config.mjs`). The page is kept in the tab's memory for five seconds and is the one shown on click, signed in or out, so the click waits only for what is left of the fetch. Sending a form drops it, so the page shown after "Mark as done" is never one from before. A change made with no form on the page (a package's player, a lab's backend) can show up to five seconds late on a page fetched before it. A page that redirects, or that loads whole, is fetched again by the click. Hosted on Monopane, the pages that are the same for every signed-out visitor (`src/lib/caching.ts`) are also kept at the edge for 10 seconds and served to visitors who carry no cookie, in a site that offers one language (Monopane's cache keys on no language, so it keeps none of the pages of one that offers several). If you put a cache of your own in front of the site, make sure it never serves a stored page to a request that carries the session cookie: not every cache honours `Vary: Cookie`. A page that starts a sign-in (`/sign-in` with OpenID Connect or a company connection, `/admin/sign-in`) is never started by a fetch ahead: it answers a request marked `Purpose: prefetch` (the site's own) or `Sec-Purpose: prefetch` (a browser's) with an empty 204, and the sign-in links carry `data-astro-prefetch="false"`, which the site's fetch honours. Starting a sign-in writes a cookie, and one written ahead would race the click's own.
- **A course page makes one request per lesson** the first time it is shown, to count activities. Cloudflare's free plan allows 50 outgoing requests per page view, so a course with more than about 40 lessons needs a paid plan or a change to how progress is counted.
- **Forms are protected against cross-site requests** by Astro's origin check, which is on by default. Leave it on.
- **Readings** understand a small, safe subset of Markdown (see `lib/markdown.ts`): headings, paragraphs, lists, callouts (of a kind with a first line `> [!NOTE]`, `> [!TIP]`, `> [!IMPORTANT]`, `> [!WARNING]` or `> [!CAUTION]`), blocks of code (with a filename after the language: ```` ```ts title="src/app.ts" ````), **bold**, *italic*, `code`, links, pictures by their `https` address (`![what it shows](https://...)`, with a caption under one alone on its line: `![what it shows](https://... "Caption")`), and a video's address alone on a line, which plays as its host's player (the hosts `lib/video.ts` knows, or a video file). A backslash before a mark shows the mark itself. All text is escaped. If you replace the renderer with full Markdown, turn the admin area's visual editor off (see [The admin area](#the-admin-area)): it writes only this subset.

### Using your own sign-in

Sign-in is one interface, `AuthAdapter` in [`src/lib/auth/types.ts`](src/lib/auth/types.ts). An adapter turns a submitted form, or a token from a link, into an identity: a stable ID, a name and an email address. The ID becomes the user's `externalId` in Monopane. Everything after that (creating or updating the user, the session cookie, signing out) is shared.

Before writing one, see whether [single sign-on](#signing-users-in-with-your-own-product) already covers your provider. Otherwise, write an adapter and return it from `getAuthAdapter` in `src/lib/auth/index.ts`.

To send email through something other than Resend, write a function that returns an `EmailSender` (one method, `send`) and pass it to `createMagicLinkAdapter`.

## Clients without a server: user tokens

This site keeps its API key on a server. A mobile app or a single-page app has no server of its own to keep a key on, and must never be shipped one. For those, Monopane issues user tokens.

Your backend asks for a token for one user, with its API key:

```ts
import { createUserToken } from "@monopane/sdk";

const { data } = await createUserToken({
	path: { projectId, userId },
	body: { expiresIn: 3600 }, // seconds; 60 to 86400
});
// data.token goes to the app. It expires at data.expiresAt.
```

The app sends that token as its bearer token. With it, the app can read published course content, read that user's own enrollments, and read and write that user's own progress and quiz submissions. It cannot see drafts or quiz answers, and cannot touch anyone else's data.

Two things still go through your backend, with the API key: enrolling a user and issuing a credential. A token cannot do either.

This starter does not use user tokens; it has a server, so it does not need them. The one exception is [signing in from tests and monitoring](#signing-in-from-tests-and-monitoring-token_sign_in), off unless you turn it on.

## Tests

```sh
npm test            # unit tests: settings, session cookie, sign-in adapters, quizzes, videos, labs
npm run check       # type check
npm run build && npm run test:build   # no key in what is built
npm run test:e2e    # the whole user journey in a browser (single sign-on too, when its sites are running: see tests/e2e/sso.spec.ts and company-sso.spec.ts)
```

The end-to-end test needs the site running (`npm run dev`) in demo mode against a project that has been seeded, and Playwright's browser (`npx playwright install chromium`). It signs in as a new user each time and completes the demo course, so it leaves one user and one credential behind per run.

## Making it yours

- **Look:** set the brand in the site's admin area (`/admin/settings`, where Import brand copies it from your company's website), or set `BRAND_COLOR`, `BRAND_DARK`, `BRAND_HEADER`, `BRAND_COLOR_SCHEME`, `BRAND_FONT`, `BRAND_RADIUS`, `BRAND_TINT` and `BRAND_LOGO_URL` (see "Settings"), or change the five brand values at the top of `src/styles/global.css` (colour, dark mode's colour, typeface, corner radius, tint). Dark mode is worked out from its own colour when one is given (a dark website with a lime accent beside a light product in blue), else from the main one. A header colour fills the header, in light and dark, with white or black words on it: for a logo made for a coloured bar. Monopane's branding wins where it sets a value, then the settings, then the stylesheet. The site reads Monopane's on each request (kept a few seconds), so a change there shows without a redeploy. Every other colour, light and dark, follows from those values, with readable text on every button whatever the colour; a value that is not what it should be (a colour that is not `#rrggbb`, a logo that is not `https://`) is ignored. The colours are named the way shadcn-style kits name theirs (`background`, `foreground`, `primary`, `border`, ...). The elements themselves are components; see "How the pages are built" below.
- **Name, words and what is on:** `academy.json` (see "The site's own settings"), with `SITE_NAME` and `SITE_TAGLINE` for a name and tagline it leaves out.
- **Pages:** each is one `.astro` file under `src/pages`, and is almost all HTML. What a page does (who may see it, what a form does, what it shows) is a function in `src/lib/pages.ts`; the page calls it and draws the result. So you can rewrite every page's HTML, or rebuild the site on a UI library, without touching how it behaves.
- **Words:** all the text users see is in `src/messages`, one file per language (see "Languages"); a page asks for each by its key with `t("key")`. The admin area's words are in its own pages, in English.
- **Course tiles:** a course with an `imageUrl` shows that image; one without gets its first letter on a tinted cover (`src/components/blocks/CourseTile.astro`).

### How the pages are built

There are four layers, and a page only uses the one above it:

- **Tokens** in `src/styles/global.css`: the five brand values and the
  colours worked out from them.
- **Components** in `src/components/ui`: `Button`, `Badge`, `Tag`, `Avatar`,
  `Icon`, `Field`, `Input`, `Checkbox`, `RadioGroup`, `Toggle`, `Card`,
  `Alert`, `Toast`, `Dialog`, `Menu`, `Tooltip`, `Progress`, `Skeleton`,
  `TextLink`. Each has a base look, variants and sizes, described once
  (`src/lib/ui.ts`). Icons are [Lucide](https://lucide.dev)'s.
- **Blocks** in `src/components/blocks`: pieces of a screen, such as
  `PageHeader`, `Tabs`, `Section`, `ItemList`, `Table`, `Stats`, `FormCard`,
  `Feed`, `Checklist` and `DeleteAction`.
- **Layouts** in `src/layouts`: `Base` for the user pages, `Lesson` for a
  lesson, `Player` for a SCORM package in the whole window, `Auth` for signing in and `Admin` for the admin area.

[`DESIGN.md`](DESIGN.md) is the guide to building a page from these: who the
pages are for, which shape fits which content, the pieces by name, and the
habits to refuse. Read it before adding a page. A coding agent is sent to it by
[`AGENTS.md`](AGENTS.md), which most load by themselves (`CLAUDE.md` has Claude
Code read the same file).

`npm run dev` and open `/design` to see most of the components and blocks on
one page; the complete list is "The pieces" in `DESIGN.md`. A built site does
not have that page.

To change how every button looks, change `Button.astro`; to add a screen,
put blocks in a layout. A page should not need a list of classes of its own
for anything a component already draws.

## Credits

The components and blocks are written for this template, and each follows the structure of an open-source reference:

- [shadcn/ui](https://ui.shadcn.com) (MIT, © 2023 shadcn): buttons, badges, fields, cards, alerts, dialogs, menus, tabs, breadcrumbs, empty states, list rows, the stat cards, the sign-in page and the lesson's reading layout.
- [Untitled UI React](https://www.untitledui.com/react), open-source components only (MIT, © 2025 Untitled UI): the site header, the admin sidebar, the table and its pagination.
- [HyperUI](https://www.hyperui.dev) (MIT, © Mark Mead): the course tile.
- [Flowbite](https://flowbite.com) (MIT, © 2023 Bergside Inc.): the timeline behind the lesson track.
- [Lucide](https://lucide.dev) (ISC): the icons.

Page layouts in the admin area (list page, details page, settings page, where delete goes) apply the published guidance of Shopify Polaris in our own markup; no Polaris code is used.

## Licence

MIT. See [LICENSE](LICENSE).
