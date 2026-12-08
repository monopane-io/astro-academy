/**
 * A practice task's grader: the part of YOUR backend that marks an attempt at
 * a `practice` activity and reports the result to Monopane, which completes
 * the activity when it passed and shows the feedback on the lesson.
 *
 * The lesson's "Start the task" link opens the activity's `url` with three
 * query parameters added:
 *
 *   monopane_enrollment   the enrollment (enr_...) the attempt is for
 *   monopane_activity     the practice activity (act_...)
 *   monopane_return       the lesson's address, to send the person back to
 *
 * Your task page keeps them, the person does the task, and your backend
 * grades it (with your own model, a person or fixed rules). Before reporting,
 * check that the enrollment is the signed-in person's: read it
 * (GET /projects/{projectId}/enrollments/{enrollmentId}) and compare its
 * `userId` with the person's Monopane user, or their `externalId`. Then post
 * the result with an API key that has `assessments:write` (never the key the
 * academy itself uses, and never in the browser):
 *
 *   POST /projects/{projectId}/enrollments/{enrollmentId}/activities/{activityId}/assessments
 *   { "passed": true, "score": 0.8, "headline": "...", "fields": [...],
 *     "didWell": [...], "revisit": [...], "dimensions": [...], "generatedBy": "ai" }
 *
 * and send the person back to `monopane_return`. Every piece of text is shown
 * as plain text. Reporting the same attempt again with the same result is
 * harmless (200); `attempt` left out is the next one.
 *
 * This sample grades one fixed task ("who is on call, and when do we meet?")
 * by rules. Run it from your backend's code: `gradeTriage(answers)` makes the
 * result and `reportResult(...)` sends it (Node 20 or later, no dependencies).
 */

/** The answers this sample task expects, and what to say about each. */
const EXPECTED = [
	{
		id: "owner",
		label: "Who owns the follow-up?",
		answer: "priya",
		note: "The roster says Priya is on call this week.",
	},
	{
		id: "date",
		label: "Which day did you propose?",
		answer: "tuesday",
		note: "Tuesday is the first day everyone is free.",
	},
];

/** Marks the answers: a verdict per answer, a score, and feedback in words. */
export function gradeTriage(answers) {
	const fields = EXPECTED.map((expected) => {
		const given = String(answers[expected.id] ?? "").trim();
		const state = !given
			? "blank"
			: given.toLowerCase().includes(expected.answer)
				? "right"
				: "wrong";
		return {
			id: expected.id,
			label: expected.label,
			state,
			...(given ? { given } : {}),
			...(state === "right" ? {} : { note: expected.note }),
		};
	});
	const right = fields.filter((field) => field.state === "right").length;
	const passed = right === fields.length;
	return {
		passed,
		score: right / fields.length,
		headline: passed ? "You found the owner and the day." : "Some answers need another look.",
		fields,
		didWell:
			right > 0
				? [
						{
							text: "You checked the roster before answering.",
							quote: answers.message || undefined,
						},
					]
				: [],
		revisit: passed
			? []
			: [
					{
						topic: "Read the roster first",
						note: "Who is on call and who is free are both in it.",
						dimensionId: "research",
					},
				],
		dimensions: [{ id: "research", label: "Finding the facts", level: 1 + right * 2, maxLevel: 5 }],
		generatedBy: "rules",
	};
}

/** Posts a result to Monopane. Throws unless it was recorded (201) or was there already (200). */
export async function reportResult({
	apiUrl,
	apiKey,
	projectId,
	enrollmentId,
	activityId,
	result,
}) {
	const response = await fetch(
		`${apiUrl}/projects/${projectId}/enrollments/${enrollmentId}/activities/${activityId}/assessments`,
		{
			method: "POST",
			headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
			body: JSON.stringify(result),
		},
	);
	const body = await response.json().catch(() => null);
	if (response.status !== 201 && response.status !== 200) {
		throw new Error(`Reporting the result failed: ${response.status} ${JSON.stringify(body)}`);
	}
	return body;
}
