/**
 * Work someone watches and signs, for the browser tests: what its activity
 * needs, and the link out of the assessor's email. Monopane runs here under
 * `wrangler dev`, which keeps each email it would send and shows it at
 * /cdn-cgi/explorer (SITE_EMAIL_FROM must be set for it to send any).
 */
type Call = (method: string, path: string, body?: unknown) => Promise<unknown>;

/** The config of an `observation` activity: its guide published, one assessor from outside. */
export async function watched(api: Call, assessor: { name: string; email: string }) {
	// The assessor's link leads to the project's site; only its path is used here.
	await api("PUT", "/assignment-settings", { academyUrl: "https://academy.example.dev" });
	const guide = (await api("POST", "/scoring-guides", {
		title: "Handing a customer over",
		passMark: 50,
		criteria: [
			{
				id: "greets",
				label: "Introduces the customer",
				description: "Their name, and what they asked for.",
				graderNote: "Listen for what was tried already.",
			},
			{
				id: "explains",
				label: "Says what happens next",
				levels: [
					{ label: "Left out", description: "The customer has to ask." },
					{ label: "Partly", description: "A next step, but not when." },
					{ label: "Fully", description: "The step, who does it and when." },
				],
			},
		],
	})) as { id: string };
	await api("POST", `/scoring-guides/${guide.id}/publish`);
	return {
		instructions: "Hand a customer over to a colleague, **on a call**.",
		scoringGuideId: guide.id,
		assessors: { outside: [{ id: "assessor", ...assessor }] },
	};
}

/** The path of the link in the latest email to this address. */
export async function signOffLink(email: string): Promise<string> {
	const sent = `${process.env.MONOPANE_API_URL}/cdn-cgi/explorer/api/local/email/sending`;
	const list = (await (await fetch(`${sent}?per_page=100`)).json()) as {
		result: { to: string[]; messageId: string }[];
	};
	const mail = list.result.find(({ to }) => to.includes(email));
	if (!mail) throw new Error(`No email to ${email}`);
	const read = await fetch(`${sent}?email_id=${encodeURIComponent(mail.messageId)}`);
	const { result } = (await read.json()) as { result: { text: string } };
	const path = result.text.match(/\/sign-off\/\S+/)?.[0];
	if (!path) throw new Error("The email holds no link");
	return path;
}
