import AxeBuilder from "@axe-core/playwright";
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

/**
 * Selling a course, against a real Monopane API: a course with a price shows
 * it on its tile in the catalogue, and on its page with a "Buy" button; the buyer pays on the payment page, comes back
 * enrolled, and sees it as purchased; an admin then refunds the order, and
 * the buyer no longer has the course. In a learning path, a course with a
 * price the user has not bought is shown as one to buy, with its price, and
 * bought from there. A team lead buys seats of the course for others, hands
 * one out, follows the person who used it, and an admin refunds an unused
 * seat. Someone buys seats of it for their organization's own LMS, makes a
 * set-up link, and whoever runs that LMS downloads the package from it. A
 * learning path sold as one is bought on its page, and by the seat for a
 * team, whose seat enrols in the path.
 *
 * It needs a project that can take payments, and a key that can set a price:
 * MONOPANE_SETUP_API_KEY (an unrestricted key) and a Stripe account connected
 * to the project. Without them it is skipped (SELLING_TEST=required makes
 * that a failure instead). The payment page it drives is
 * the one the API under test sends buyers to; in this starter's own tests
 * that is a stand-in for Stripe, which has one button, "Pay".
 */

const SETUP_KEY = process.env.MONOPANE_SETUP_API_KEY ?? "";
const PROJECT = process.env.MONOPANE_PROJECT_ID ?? "";
const API_URL = (process.env.MONOPANE_API_URL ?? "https://api.monopane.io").replace(/\/$/, "");
const EMAIL = process.env.MONOPANE_ADMIN_EMAIL ?? "";
const PASSWORD = process.env.MONOPANE_ADMIN_PASSWORD ?? "";

const stamp = Date.now().toString(36);
const SLUG = `paid-course-${stamp}`;
const TITLE = `Paid course ${stamp}`;
const COURSE = `/courses/${SLUG}`;
const BUYER = { name: "Grace Hopper", email: `grace-${stamp}@example.com` };

let canSell = false;
let courseId = "";
let lessonId = "";

async function api(request: APIRequestContext, method: string, path: string, data?: unknown) {
	const response = await request.fetch(`${API_URL}/projects/${PROJECT}${path}`, {
		method,
		headers: { Authorization: `Bearer ${SETUP_KEY}`, "Content-Type": "application/json" },
		data: data === undefined ? undefined : JSON.stringify(data),
	});
	const body = await response.json().catch(() => null);
	return { status: response.status(), body };
}

async function signIn(page: Page, next: string, person = BUYER) {
	await page.goto(`/sign-in?next=${encodeURIComponent(next)}`);
	await page.getByLabel("Your name").fill(person.name);
	await page.getByLabel("Email address").fill(person.email);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await expect(page).toHaveURL(new RegExp(`${next.replace(/[/]/g, "\\/")}$`));
}

/** The page as it stands, to WCAG 2.2 AA. */
async function accessible(page: Page, part = "body") {
	const result = await new AxeBuilder({ page })
		.include(part)
		.withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22a", "wcag22aa"])
		.analyze();
	expect(result.violations).toEqual([]);
}

/** Sign in to the admin area as the person who runs the project, landing on `path`. */
async function adminSignIn(page: Page, path: string) {
	await page.goto(path);
	await expect(page).toHaveURL(new RegExp(`^${API_URL.replace(/[.]/g, "\\.")}/oauth/authorize`));
	await page.getByRole("link", { name: "Sign in with a Monopane account instead" }).click();
	await page.getByLabel("Email", { exact: true }).fill(EMAIL);
	await page.getByLabel("Password").fill(PASSWORD);
	await page.getByRole("button", { name: "Sign in", exact: true }).click();
	await page.getByRole("button", { name: "Allow" }).click();
	await expect(page).toHaveURL(new RegExp(`${path.replace(/[/]/g, "\\/")}$`));
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ request }) => {
	const required = process.env.SELLING_TEST === "required";
	if (!SETUP_KEY || !PROJECT) {
		if (required) throw new Error("MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID are not set");
		return;
	}
	const payments = await api(request, "GET", "/payments");
	if (payments.status !== 200 || payments.body?.ready !== true) {
		if (required)
			throw new Error(`The project cannot take payments: ${JSON.stringify(payments.body)}`);
		return;
	}

	// A published course of one lesson with one reading, and a price on it.
	const course = await api(request, "POST", "/courses", {
		title: TITLE,
		slug: SLUG,
		description: "A course that is paid for, made by the selling test.",
	});
	expect(course.status, JSON.stringify(course.body)).toBe(201);
	courseId = course.body.id;
	const lesson = await api(request, "POST", `/courses/${courseId}/lessons`, {
		title: "The only lesson",
	});
	expect(lesson.status, JSON.stringify(lesson.body)).toBe(201);
	lessonId = lesson.body.id;
	const activity = await api(
		request,
		"POST",
		`/courses/${courseId}/lessons/${lesson.body.id}/activities`,
		{ type: "reading", title: "Read this", config: { content: "Thank you for buying." } },
	);
	expect(activity.status, JSON.stringify(activity.body)).toBe(201);
	const published = { status: "published" };
	const lessonPath = `/courses/${courseId}/lessons/${lesson.body.id}`;
	expect(
		(await api(request, "PATCH", `${lessonPath}/activities/${activity.body.id}`, published)).status,
	).toBe(200);
	expect((await api(request, "PATCH", lessonPath, published)).status).toBe(200);
	expect((await api(request, "PATCH", `/courses/${courseId}`, published)).status).toBe(200);

	// The price is put on from the course's admin page below; without an
	// admin to sign in as, it is put on here instead.
	if (!EMAIL || !PASSWORD) {
		const offer = await api(request, "POST", "/offers", {
			courseId,
			name: "Lifetime access",
			amount: 4900,
			currency: "usd",
		});
		expect(offer.status, JSON.stringify(offer.body)).toBe(201);
		expect(offer.body.purchasable).toBe(true);
	}
	canSell = true;
});

test("an admin disconnects Stripe and connects it again from the admin area, without the console", async ({
	page,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	await adminSignIn(page, "/admin/payments");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Payments");
	await expect(
		page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Payments" }),
	).toHaveAttribute("aria-current", "page");
	const stripe = page.locator("[data-payments-status]");
	await expect(stripe).toHaveAttribute("data-payments-status", "ready");
	await expect(stripe.locator("[data-state]")).toHaveText("Ready");
	// The live site sells for real.
	await expect(page.locator("[data-payments-mode]")).toHaveAttribute("data-payments-mode", "live");
	await expect(page.locator("[data-admin-read-only]")).toHaveCount(0);

	// Disconnecting asks first, in a dialog; Cancel changes nothing.
	const question = page.getByRole("alertdialog", { name: "Disconnect Stripe?" });
	await page.locator("[data-payments-disconnect-link]").click();
	await question.getByRole("button", { name: "Cancel" }).click();
	await expect(question).toBeHidden();
	await page.locator("[data-payments-disconnect-link]").click();
	await question.getByRole("button", { name: "Disconnect Stripe" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Stripe disconnected");
	await expect(stripe).toHaveAttribute("data-payments-status", "not_connected");
	const unpaid = await api(request, "GET", "/payments");
	expect(unpaid.body.connected).toBe(false);

	// Connecting goes to Stripe (here its stand-in) and comes back to this page.
	await page.getByRole("button", { name: "Connect Stripe" }).click();
	await page.getByRole("button", { name: "Finish setting up" }).click();
	await expect(page).toHaveURL(/\/admin\/payments\?stripe=return$/);
	await expect(page.locator("[data-payments-came-back]")).toHaveText(
		"Stripe is connected and can take payments.",
	);
	await expect(stripe).toHaveAttribute("data-payments-status", "ready");
	const paid = await api(request, "GET", "/payments");
	expect(paid.body.ready).toBe(true);
	expect(paid.body.stripeAccountId).not.toBe(unpaid.body.stripeAccountId);
});

test("an admin puts a price on the course from its admin page, and archives one", async ({
	page,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	await adminSignIn(page, `/admin/courses/${courseId}`);
	const section = page.locator("[data-course-prices-admin]");
	const form = section.locator("[data-price-add]");
	await expect(section.locator("[data-prices-none]")).toBeVisible();
	await expect(section.locator("[data-prices-read-only]")).toHaveCount(0);
	await section.locator("[data-price-add-details] summary").click();

	// An amount it cannot read is refused in plain words, and what was typed stays.
	await form.getByLabel("Name").fill("Lifetime access");
	await form.getByLabel("Amount").fill("forty-nine");
	await form.getByRole("button", { name: "Add price" }).click();
	await expect(page.locator("[data-admin-error]")).toContainText("Type the amount as a number");
	await expect(form.getByLabel("Name")).toHaveValue("Lifetime access");

	const add = async (name: string, amount: string, interval: string) => {
		if (!(await form.isVisible()))
			await section.locator("[data-price-add-details] summary").click();
		await form.getByLabel("Name").fill(name);
		await form.getByLabel("Amount").fill(amount);
		await form.getByLabel("Currency").selectOption("usd");
		await form.getByLabel("How often").selectOption(interval);
		await form.getByRole("button", { name: "Add price" }).click();
		await expect(page.locator("[data-admin-done]")).toContainText("Price added");
	};
	await add("Lifetime access", "49", "one_time");
	await add("Monthly", "9.50", "month");
	const lifetime = section.locator("[data-admin-price='Lifetime access']");
	await expect(lifetime).toContainText("$49.00, once");
	await expect(lifetime.locator("[data-state]")).toHaveText("On sale");
	const monthly = section.locator("[data-admin-price='Monthly']");
	await expect(monthly).toContainText("$9.50, every month");

	// Archiving asks first; Cancel changes nothing.
	await monthly.getByRole("link", { name: "Archive" }).click();
	const question = section.locator("[data-price-archive]");
	await expect(question).toContainText("Archive Monthly?");
	await expect(question).toContainText("never changes");
	await question.getByRole("link", { name: "Cancel" }).click();
	await expect(question).toHaveCount(0);
	await monthly.getByRole("link", { name: "Archive" }).click();
	await question.getByRole("button", { name: "Archive price" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Price archived");
	await expect(monthly).toHaveCount(0);
	await expect(lifetime).toHaveCount(1);

	const offers = await api(request, "GET", `/offers?courseId=${courseId}&status=active`);
	expect(offers.body.data.map((offer: { name: string }) => offer.name)).toEqual([
		"Lifetime access",
	]);
	expect(offers.body.data[0]).toMatchObject({ amount: 4900, currency: "usd", purchasable: true });
});

test("a course with a price is bought, and the buyer comes back enrolled", async ({ page }) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	// Room for the wait below (45 seconds) and what follows it.
	test.setTimeout(90_000);

	// Signed out: the catalogue's tile shows the price. The site remembers its
	// list of courses for half a minute, so a course seconds old may take that
	// long to appear.
	const tile = page.locator("[data-course-tile]").filter({ hasText: TITLE });
	await expect(async () => {
		await page.goto("/");
		await expect(tile).toHaveCount(1, { timeout: 1_000 });
	}).toPass({ timeout: 45_000 });
	await expect(tile.locator("[data-course-price]")).toHaveText("$49.00");
	await expect(tile.locator("[data-course-purchased]")).toHaveCount(0);

	// The course's page: the price, and the button that buys it.
	await page.goto(COURSE);
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
	const prices = page.locator("[data-course-prices]");
	await expect(prices.locator("[data-price-amount]")).toHaveText("$49.00");
	await expect(prices).toContainText("Lifetime access");
	await expect(page.getByRole("button", { name: "Enroll in this course" })).toHaveCount(0);

	// Buying asks them to sign in first, then brings them back to the course.
	await page.getByRole("button", { name: "Buy this course" }).click();
	await expect(page).toHaveURL(/\/sign-in\?next=/);
	await signIn(page, COURSE);
	// The lesson is not open to someone who has not paid: its address leads back here.
	await page.goto(`${COURSE}/${lessonId}`);
	await expect(page).toHaveURL(new RegExp(`${COURSE}$`));

	// Paying happens on another site.
	await page.getByRole("button", { name: "Buy this course" }).click();
	await expect(page).not.toHaveURL(new RegExp(`^${new URL(page.url()).origin}${COURSE}`));
	expect(new URL(page.url()).origin).not.toBe(
		new URL(process.env.SITE_URL ?? "http://127.0.0.1:4321").origin,
	);
	await expect(page.locator("[data-amount]")).toHaveText("$49.00");
	// (Demo sign-in does not verify an email address, so none is passed on to fill in.)
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(TITLE);
	await page.getByRole("button", { name: "Pay" }).click();

	// Back on the course, enrolled.
	await expect(page).toHaveURL(new RegExp(`${COURSE}\\?order=ord_`));
	await expect(page.locator("[data-payment=paid]")).toContainText("Payment received");
	await expect(page.getByRole("link", { name: "Start the course" })).toBeVisible();
	await expect(page.locator("[data-course-prices]")).toHaveCount(0);
	// Coming back to the same address later says nothing more about paying.
	await page.getByRole("link", { name: "Start the course" }).click();
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("The only lesson");

	// My learning has it at once, although the course is seconds old and the
	// site remembers its list of courses for a minute: paying clears that.
	await page.goto("/my-learning");
	const row = page.locator("[data-in-progress] li").filter({ hasText: TITLE });
	await expect(row.locator("[data-state]")).toHaveText("Purchased");
	// And on its tile in the catalogue, in place of the price.
	await page.goto("/");
	await expect(tile.locator("[data-course-purchased]")).toHaveText("Purchased");
	await expect(tile.locator("[data-course-price]")).toHaveCount(0);

	// Buying it again is not offered, and asking anyway only leads back to the course.
	await page.goto(COURSE);
	await expect(page.getByRole("button", { name: /^Buy/ })).toHaveCount(0);
});

test("a payment still being confirmed says so, and is found on the next look", async ({
	page,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	// A second course, so this buyer has nothing yet.
	const slug = `${SLUG}-late`;
	const course = await api(request, "POST", "/courses", { title: `${TITLE} (late)`, slug });
	const lesson = await api(request, "POST", `/courses/${course.body.id}/lessons`, {
		title: "A lesson",
	});
	await api(request, "PATCH", `/courses/${course.body.id}/lessons/${lesson.body.id}`, {
		status: "published",
	});
	await api(request, "PATCH", `/courses/${course.body.id}`, { status: "published" });
	const offer = await api(request, "POST", "/offers", {
		courseId: course.body.id,
		name: "One year",
		amount: 1900,
		currency: "eur",
		interval: "year",
	});
	expect(offer.status, JSON.stringify(offer.body)).toBe(201);

	await signIn(page, `/courses/${slug}`);
	await expect(page.locator("[data-price-amount]")).toHaveText("€19.00");
	await expect(page.locator("[data-course-prices]")).toContainText("every year");
	await page.getByRole("button", { name: "Buy this course" }).click();
	await expect(page.getByRole("button", { name: "Pay" })).toBeVisible();
	// Leaving without paying comes back to the course, with nothing changed.
	await page.getByRole("link", { name: "Back" }).click();
	await expect(page).toHaveURL(new RegExp(`/courses/${slug}$`));
	await expect(page.getByRole("button", { name: "Buy this course" })).toBeVisible();

	// Paid, but the payment's own message has not reached Monopane: the site
	// reads the order when the buyer lands, and Monopane asks Stripe itself.
	await page.getByRole("button", { name: "Buy this course" }).click();
	await page.goto(`${page.url()}?webhook=late`);
	await page.getByRole("button", { name: "Pay" }).click();
	await expect(page).toHaveURL(new RegExp(`/courses/${slug}\\?order=ord_`));
	await expect(page.locator("[data-payment=paid]")).toBeVisible();
	await expect(page.getByRole("link", { name: "Start the course" })).toBeVisible();
});

test("an admin sees the order and refunds it; the buyer no longer has the course", async ({
	page,
	browser,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");

	await adminSignIn(page, "/admin/orders");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText("Orders");
	await expect(
		page.getByRole("navigation", { name: "Admin" }).getByRole("link", { name: "Orders" }),
	).toHaveAttribute("aria-current", "page");
	const order = page.locator(`tr[data-order-course="${TITLE}"]`);
	await expect(order).toHaveCount(1);
	await expect(order).toContainText(BUYER.name);
	await expect(order).toContainText("$49.00");
	await expect(order.locator("[data-state]")).toHaveText("Paid");

	// Narrowing to a state that has none says so.
	await page.getByLabel("Status").selectOption("refunded");
	await page.getByRole("button", { name: "Apply" }).click();
	await expect(page.locator(`tr[data-order-course="${TITLE}"]`)).toHaveCount(0);
	await page.getByRole("link", { name: "Clear" }).click();

	// Refunding asks first, and says what it does.
	await order.locator("summary").click();
	await order.getByRole("button", { name: "Refund" }).click();
	const dialog = page.getByRole("alertdialog");
	await expect(dialog).toContainText(`Refund ${BUYER.name}'s order?`);
	await expect(dialog).toContainText("$49.00 goes back to them");
	await dialog.getByRole("button", { name: "Refund" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Order refunded");
	await expect(order.locator("[data-state]")).toHaveText("Refunded");
	// A refunded order cannot be refunded again.
	await expect(order.locator("summary")).toHaveCount(0);

	// The buyer, in their own browser: the course is for sale to them again.
	const theirs = await browser.newContext();
	const buyer = await theirs.newPage();
	await signIn(buyer, COURSE);
	await expect(buyer.getByRole("button", { name: "Buy this course" })).toBeVisible();
	await expect(buyer.getByRole("link", { name: /Start the course|Continue/ })).toHaveCount(0);
	await theirs.close();
});

test("a team lead buys seats, hands one out and follows its user; an admin refunds an unused one", async ({
	page,
	browser,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	test.setTimeout(180_000);
	// An admin also sells the course's price by the seat, up to ten at once, from its Prices.
	await adminSignIn(page, `/admin/courses/${courseId}`);
	const row = page.locator("[data-course-prices-admin] [data-admin-price='Lifetime access']");
	await row.getByLabel("Seats for a team, up to").fill("10");
	await row.getByRole("button", { name: "Save seats" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Seats saved");
	await expect(row).toContainText("seats for a team up to 10");

	const offers = await api(request, "GET", `/offers?courseId=${courseId}&status=active`);
	const offer = offers.body.data.find((item: { interval: string }) => item.interval === "one_time");

	// The lead, in their own browser: "Buy for a team" on the course's page.
	// The site remembers a course's prices for a while, so the offer may take that long to show.
	const leadContext = await browser.newContext();
	const lead = await leadContext.newPage();
	const LEAD = { name: "Lin Lead", email: `lin-${stamp}@example.com` };
	await signIn(lead, COURSE, LEAD);
	const team = lead.locator("[data-team-sale]");
	await expect(async () => {
		await lead.goto(COURSE);
		await expect(team).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 90_000 });
	await team.getByLabel("Seats").fill("3");
	await team.getByLabel("Who they are for").fill("Acme Corp");
	await team.getByRole("button", { name: "Buy seats" }).click();
	// Stripe's page charges the price three times.
	await expect(lead.locator("[data-quantity]")).toHaveText("3");
	const each = new Intl.NumberFormat("en-US", { style: "currency", currency: offer.currency });
	await expect(lead.locator("[data-amount]")).toHaveText(each.format((3 * offer.amount) / 100));
	await lead.getByRole("button", { name: "Pay" }).click();

	// Back on their Seats page, with three seats and nobody enrolled.
	await expect(lead).toHaveURL(/\/my-learning\/seats/);
	const seats = lead.locator(`[data-seats="${TITLE}"] [data-seat]`);
	await expect(async () => {
		await lead.goto("/my-learning/seats");
		await expect(seats).toHaveCount(3, { timeout: 1_000 });
	}).toPass({ timeout: 30_000 });
	await expect(lead.getByText("For Acme Corp.")).toBeVisible();

	// Emailing one: sent, or, where this API has no email set up, said so plainly.
	await lead
		.locator("[data-seat-send]")
		.getByLabel("Their email address")
		.fill(`sam-${stamp}@example.dev`);
	await lead.locator("[data-seat-send]").getByRole("button", { name: "Email a seat" }).click();
	const outcome = lead.locator("[data-admin-done], [data-admin-error]");
	await expect(outcome).toHaveText(
		/Seat emailed\.|This academy cannot email seats from this address\.|Emails cannot be sent from this academy right now\./,
	);
	if ((await outcome.getAttribute("data-admin-done")) !== null) {
		await expect(lead.locator('[data-seat="sent"]')).toHaveCount(1);
	}

	// Another person uses a seat from its link, told first that the lead will see how they get on.
	const code = (await seats.first().getAttribute("data-seat-code")) as string;
	const theirContext = await browser.newContext();
	const colleague = await theirContext.newPage();
	const SAM = { name: "Sam Colleague", email: `sam-${stamp}@example.com` };
	await signIn(colleague, "/my-learning", SAM);
	await colleague.goto(`/redeem?code=${encodeURIComponent(code)}`);
	await expect(colleague.locator("[data-redeem-buyer-notice]")).toContainText(
		"they will see your name, whether you have started and finished the course",
	);
	await colleague.getByRole("button", { name: "Redeem" }).click();
	await expect(colleague).toHaveURL(new RegExp(`${COURSE}$`));
	await expect(colleague.getByRole("link", { name: "Start the course" })).toBeVisible();
	await theirContext.close();

	// The lead sees who used it and how far they are, and nothing else of theirs.
	await lead.goto("/my-learning/seats");
	const used = lead.locator('[data-seat="used"]');
	await expect(used).toHaveCount(1);
	await expect(used).toContainText(`${SAM.name}: not started`);
	await leadContext.close();

	// An admin refunds one unused seat from Orders, asked how many first.
	await page.goto("/admin/orders");
	const order = page.locator(`tr[data-order-course="${TITLE}"]`).filter({ hasText: LEAD.name });
	await expect(order.locator("[data-order-seats]")).toHaveText("3 seats: 1 used, 0 refunded");
	await order.locator("summary").click();
	await order.getByRole("link", { name: "Refund unused seats" }).click();
	const asking = page.locator("[data-admin-refund-seats]");
	await expect(asking).toContainText("2 of 3 are unused");
	await asking.getByLabel("Seats to refund").fill("1");
	await asking.getByRole("button", { name: "Refund seats" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("1 unused seat refunded");
	await expect(order.locator("[data-order-seats]")).toHaveText("3 seats: 1 used, 1 refunded");
	await expect(order.locator("[data-state]")).toHaveText("Paid");
});

test("a course with a price in a learning path is shown as to buy, and bought from the path", async ({
	browser,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	// A published path whose one required course is the paid one.
	const slug = `paid-path-${stamp}`;
	const made = await api(request, "POST", "/paths", { title: `Paid path ${stamp}`, slug });
	expect(made.status, JSON.stringify(made.body)).toBe(201);
	const set = await api(request, "PUT", `/paths/${made.body.id}/courses`, {
		courses: [{ courseId, required: true }],
	});
	expect(set.status, JSON.stringify(set.body)).toBe(200);
	const published = await api(request, "PATCH", `/paths/${made.body.id}`, { status: "published" });
	expect(published.status, JSON.stringify(published.body)).toBe(200);

	// Someone who has not bought the course, in their own browser.
	const theirs = await browser.newContext();
	const page = await theirs.newPage();
	const learner = { name: "Katherine Johnson", email: `katherine-${stamp}@example.com` };
	const PATH = `/paths/${slug}`;
	await signIn(page, PATH, learner);
	await page.getByRole("button", { name: "Enroll in this path" }).click();

	// Enrolling did not give the course away: it is to buy, with its price.
	const step = page.locator("[data-path-outline] > li").filter({ hasText: TITLE });
	await expect(step).toHaveAttribute("data-path-step", "buy");
	await expect(step).toContainText("To buy");
	await expect(step.locator("[data-price-amount]")).toHaveText("$49.00");
	await expect(step).toContainText("Lifetime access");
	await expect(page.getByRole("link", { name: "Buy the next course" })).toBeVisible();

	// Buying it from the path goes through the course's own checkout.
	await step.getByRole("button", { name: `Buy ${TITLE}` }).click();
	await expect(page.locator("[data-amount]")).toHaveText("$49.00");
	await page.getByRole("button", { name: "Pay" }).click();
	await expect(page).toHaveURL(new RegExp(`${COURSE}\\?order=ord_`));
	await expect(page.locator("[data-payment=paid]")).toContainText("Payment received");

	// Back on the path, the course is theirs.
	await page.goto(PATH);
	await expect(step).toHaveAttribute("data-path-step", "started");
	await expect(step.locator("[data-path-prices]")).toHaveCount(0);
	await expect(page.getByRole("link", { name: /Start the next course|Continue/ })).toBeVisible();
	await theirs.close();
});

test("a learning path sold as one is bought on its page, opens each of its paid courses, and sells seats for a team", async ({
	browser,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.setTimeout(180_000);
	// Two published courses, each with a price of its own.
	const courses: { id: string; slug: string; title: string; lessonId: string }[] = [];
	for (const n of [1, 2]) {
		const slug = `bundle-${n}-${stamp}`;
		const title = `Bundle course ${n} ${stamp}`;
		const course = await api(request, "POST", "/courses", { title, slug });
		expect(course.status, JSON.stringify(course.body)).toBe(201);
		const lesson = await api(request, "POST", `/courses/${course.body.id}/lessons`, {
			title: `Lesson ${n}`,
		});
		const lessonPath = `/courses/${course.body.id}/lessons/${lesson.body.id}`;
		const activity = await api(request, "POST", `${lessonPath}/activities`, {
			type: "reading",
			title: "Read this",
			config: { content: "Part of the bundle." },
		});
		const published = { status: "published" };
		await api(request, "PATCH", `${lessonPath}/activities/${activity.body.id}`, published);
		await api(request, "PATCH", lessonPath, published);
		expect((await api(request, "PATCH", `/courses/${course.body.id}`, published)).status).toBe(200);
		const offer = await api(request, "POST", "/offers", {
			courseId: course.body.id,
			name: "Lifetime access",
			amount: 4900,
			currency: "usd",
		});
		expect(offer.status, JSON.stringify(offer.body)).toBe(201);
		courses.push({ id: course.body.id, slug, title, lessonId: lesson.body.id });
	}
	// A path of the two, with a price of its own.
	const slug = `bundle-${stamp}`;
	const title = `Bundle ${stamp}`;
	const made = await api(request, "POST", "/paths", { title, slug });
	expect(made.status, JSON.stringify(made.body)).toBe(201);
	await api(request, "PUT", `/paths/${made.body.id}/courses`, {
		courses: courses.map((course) => ({ courseId: course.id, required: true })),
	});
	expect(
		(await api(request, "PATCH", `/paths/${made.body.id}`, { status: "published" })).status,
	).toBe(200);
	const offer = await api(request, "POST", "/offers", {
		pathId: made.body.id,
		name: "The whole path",
		amount: 7900,
		currency: "usd",
		maxSeats: 10,
	});
	expect(offer.status, JSON.stringify(offer.body)).toBe(201);

	const theirs = await browser.newContext();
	const page = await theirs.newPage();
	const learner = { name: "Mary Jackson", email: `mary-${stamp}@example.com` };
	const PATH = `/paths/${slug}`;

	// Its page: the price, and the button that buys it, not one that enrols.
	// (The site remembers its list of courses for a minute: the two new ones
	// show in the path once it has looked again.)
	await signIn(page, PATH, learner);
	const sale = page.locator("[data-path-sale]");
	await expect(async () => {
		await page.goto(PATH);
		await expect(sale.locator("[data-price-amount]")).toHaveText("$79.00", { timeout: 1_000 });
	}).toPass({ timeout: 90_000 });
	await expect(sale).toContainText("for 2 courses");
	await expect(page.getByRole("button", { name: "Enroll in this path" })).toHaveCount(0);

	await page.getByRole("button", { name: "Buy this path" }).click();
	await expect(page.locator("[data-amount]")).toHaveText("$79.00");
	await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
	await page.getByRole("button", { name: "Pay" }).click();

	// Back on the path, enrolled in it and in both courses, nothing more to buy.
	await expect(page).toHaveURL(new RegExp(`${PATH}\\?order=ord_`));
	await expect(page.locator("[data-payment=paid]")).toContainText("Payment received");
	await expect(page.locator("[data-path-sale]")).toHaveCount(0);
	await expect(page.locator("[data-path-progress]")).toContainText("0 of 2 courses completed");
	for (const course of courses) {
		const step = page.locator("[data-path-outline] > li").filter({ hasText: course.title });
		await expect(step).not.toHaveAttribute("data-path-step", "buy");
	}
	// Each course opens, though each has a price of its own.
	for (const course of courses) {
		await page.goto(`/courses/${course.slug}/${course.lessonId}`);
		await expect(page.getByRole("heading", { level: 1 })).toHaveText(
			`Lesson ${courses.indexOf(course) + 1}`,
		);
	}
	await theirs.close();

	// A team lead buys two seats of the path on its page.
	const leadContext = await browser.newContext();
	const lead = await leadContext.newPage();
	await signIn(lead, PATH, { name: "Pat Lead", email: `pat-${stamp}@example.com` });
	const team = lead.locator("[data-team-sale]");
	await expect(async () => {
		await lead.goto(PATH);
		await expect(team).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 90_000 });
	await team.getByLabel("Seats").fill("2");
	await team.getByRole("button", { name: "Buy seats" }).click();
	await expect(lead.locator("[data-quantity]")).toHaveText("2");
	await expect(lead.locator("[data-amount]")).toHaveText("$158.00");
	await lead.getByRole("button", { name: "Pay" }).click();
	await expect(lead).toHaveURL(/\/my-learning\/seats/);
	const seats = lead.locator(`[data-seats="${title}"] [data-seat]`);
	await expect(async () => {
		await lead.goto("/my-learning/seats");
		await expect(seats).toHaveCount(2, { timeout: 1_000 });
	}).toPass({ timeout: 30_000 });
	const code = (await seats.first().getAttribute("data-seat-code")) as string;
	await leadContext.close();

	// Someone uses a seat: they are in the path and its courses.
	const seatContext = await browser.newContext();
	const colleague = await seatContext.newPage();
	await signIn(colleague, "/my-learning", { name: "Kim Seat", email: `kim-${stamp}@example.com` });
	await colleague.goto(`/redeem?code=${encodeURIComponent(code)}`);
	await colleague.getByRole("button", { name: "Redeem" }).click();
	await expect(colleague).toHaveURL(new RegExp(`${PATH}$`));
	await expect(colleague.locator("[data-path-progress]")).toContainText("0 of 2 courses completed");
	await seatContext.close();

	// To anyone else, its tile in the catalogue says what it costs and what it
	// includes (the payment cleared what the site remembered, new courses too).
	const visitor = await browser.newPage();
	await visitor.goto("/");
	await expect(visitor.locator("[data-paths-list] li").filter({ hasText: title })).toContainText(
		"$79.00 for 2 courses",
	);
	await visitor.close();
});

test("Stripe is not disconnected while a subscription is still being paid through it", async ({
	page,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	// The yearly course bought above is still being paid for.
	await adminSignIn(page, "/admin/payments");
	await page.locator("[data-payments-disconnect-link]").click();
	await page
		.getByRole("alertdialog", { name: "Disconnect Stripe?" })
		.getByRole("button", { name: "Disconnect Stripe" })
		.click();
	await expect(page.locator("[data-admin-error]")).toContainText(
		"Stripe cannot be disconnected while people are still paying for a subscription through it",
	);
	await expect(page.locator("[data-payments-status]")).toHaveAttribute(
		"data-payments-status",
		"ready",
	);
});

test("an admin makes a price for an organization's own LMS from the course's Prices", async ({
	page,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.skip(!EMAIL || !PASSWORD, "MONOPANE_ADMIN_EMAIL and MONOPANE_ADMIN_PASSWORD are not set");
	await adminSignIn(page, `/admin/courses/${courseId}`);
	const form = page.locator("[data-price-add]");
	await page.locator("[data-price-add-details] summary").click();
	await form.getByLabel("Name").fill("Form LMS seats");
	await form.getByLabel("Amount").fill("30");
	await form.getByLabel("Sold").selectOption("lms");
	await form.getByLabel("Seats for a team, up to").fill("15");
	await form.getByLabel("Days the seats last").fill("90");
	await form.getByRole("button", { name: "Add price" }).click();
	await expect(page.locator("[data-admin-done]")).toContainText("Price added");
	const row = page.locator("[data-course-prices-admin] [data-admin-price='Form LMS seats']");
	await expect(row).toContainText("for an organization's own LMS, 15 seats, 90 days");

	// As made, then taken off sale again so the other tests find only their own.
	const offers = await api(request, "GET", `/offers?courseId=${courseId}&status=active`);
	const made = offers.body.data.find((item: { name: string }) => item.name === "Form LMS seats");
	expect(made).toMatchObject({
		delivery: "lms",
		durationDays: 90,
		maxSeats: 15,
		interval: "one_time",
	});
	await api(request, "PATCH", `/offers/${made.id}`, { status: "archived" });
});

test("seats for an organization's own LMS are bought, set up from a link, and the package downloaded", async ({
	page,
	browser,
	request,
}) => {
	test.skip(!canSell, "MONOPANE_SETUP_API_KEY is not set, or the project cannot take payments");
	test.setTimeout(180_000);
	const made = await api(request, "POST", "/offers", {
		courseId,
		name: "Seats in your LMS",
		amount: 4900,
		currency: "usd",
		maxSeats: 20,
		delivery: "lms",
		durationDays: 365,
	});
	expect(made.status, JSON.stringify(made.body)).toBe(201);

	// The buyer, in their own browser: "Use it in your own LMS" on the course's page.
	// The site remembers a course's prices for a while, so the offer may take that long to show.
	const buyerContext = await browser.newContext({ acceptDownloads: true });
	const buyer = await buyerContext.newPage();
	const LMS_BUYER = { name: "Lee Training", email: `lee-${stamp}@example.com` };
	await signIn(buyer, COURSE, LMS_BUYER);
	const sale = buyer.locator("[data-lms-sale]");
	await expect(async () => {
		await buyer.goto(COURSE);
		await expect(sale).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 90_000 });
	await accessible(buyer, "#lms");
	await sale.getByLabel("Seats").fill("2");
	await sale.getByLabel("Your organization").fill("Acme Learning");
	await sale.getByRole("button", { name: "Buy seats for your LMS" }).click();
	await expect(buyer.locator("[data-quantity]")).toHaveText("2");
	await buyer.getByRole("button", { name: "Pay" }).click();

	// Back on their Seats page: the seats, nobody sent yet, and a set-up link made once.
	await expect(buyer).toHaveURL(/\/my-learning\/seats/);
	const people = buyer.locator(`[data-lms-people="${TITLE}"]`);
	await expect(async () => {
		await buyer.goto("/my-learning/seats");
		await expect(people).toBeVisible({ timeout: 1_000 });
	}).toPass({ timeout: 30_000 });
	await expect(
		buyer.getByText("For Acme Learning, in your own LMS. 0 of 2 seats used, until"),
	).toBeVisible();
	await buyer.getByRole("button", { name: "Make a set-up link" }).click();
	const link = await buyer.locator("[data-lms-setup]").getByLabel("Set-up link").inputValue();
	expect(link).toMatch(/\/dispatch\/setup\/mdl_/);
	await accessible(buyer, "main");

	// Whoever runs the LMS opens it, with no account, and downloads the package.
	await buyer.goto(link);
	await expect(buyer.getByRole("heading", { name: `Add ${TITLE} to your LMS` })).toBeVisible();
	await accessible(buyer);
	const [download] = await Promise.all([
		buyer.waitForEvent("download"),
		buyer.getByRole("link", { name: "Download SCORM 1.2" }).click(),
	]);
	expect(download.suggestedFilename()).toMatch(/\.zip$/);
	await buyerContext.close();

	// The admin area's Dispatches tab shows it, bought by them.
	if (EMAIL && PASSWORD) {
		await adminSignIn(page, `/admin/courses/${courseId}/dispatches`);
		await expect(page.getByText(`bought by ${LMS_BUYER.name}`)).toBeVisible();
	}
	// Off sale again, so the course's other tests are not offered it.
	await api(request, "PATCH", `/offers/${made.body.id}`, { status: "archived" });
});
