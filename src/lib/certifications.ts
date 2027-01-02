/**
 * A certification's page (/certifications/<id>): what it takes, for anyone;
 * and for someone signed in, where they stand, what is left, and the forms
 * to send proof or credits from outside and to take a course again. And the
 * public page of one award (/certifications/awards/<code>).
 *
 * Where a person stands, and why something did not count, comes from Monopane
 * as sentences. Nothing here works it out.
 */
import {
	BADGE_VERIFIER_URL,
	type BadgeSummary,
	badgeFileName,
	badgeSummary,
	linkedInUrl,
} from "./credential";
import { longDate } from "./format";
import type { MessageKey, Words } from "./i18n";
import {
	type CertificationStatus,
	type Evidence,
	type NewEvidence,
	type PublishedCertification,
	type Requirement,
	type RequirementResult,
	awardBadge,
	certificationStanding,
	checkAward,
	listEnrollments,
	listEvidence,
	listPathEnrollments,
	listPublishedCourses,
	listPublishedPaths,
	publishedCertification,
	sendEvidence,
	startRenewal,
	userCertifications,
} from "./monopane";
import type { PageContext, PageResult } from "./pages";
import { signInUrl } from "./sign-in";

export const certificationHref = (id: string) => `/certifications/${id}`;
export const awardHref = (code: string) => `/certifications/awards/${code}`;

/** One thing asked for, as the page shows it. */
export interface Asked {
	text: string;
	/** What limits it: a score, how lately, credits by category. */
	hint: string | null;
	/** Null where nobody's progress is shown. */
	done: boolean | null;
	href: string | null;
	/** Completed before and asked for again: the form that opens it again. */
	again: { name: "courseId" | "pathId"; value: string; title: string } | null;
	of: Asked[];
}

/** How the page finds what a requirement names. */
interface Lookup {
	titles: Record<string, string>;
	link: (type: Requirement["type"], id: string) => Pick<Asked, "href" | "again">;
}

const NO_LINK = { href: null, again: null };

function askedText(
	type: Requirement["type"],
	subject: string,
	need: number,
	{ t }: Words,
	titles: Lookup["titles"],
): string {
	const title = titles[subject] ?? subject;
	if (type === "credits") return t("certification.credits", { count: need });
	if (type === "certification") return t("certification.held", { title });
	if (type === "approval") return t("certification.approval", { reviewer: title });
	if (type === "proof") return t("certification.proof", { name: title });
	return t("certification.complete", { title });
}

const groupText = (need: number, size: number, { t }: Words) =>
	need >= size ? t("certification.all") : t("certification.some", { count: need });

/** What the rules ask for, with its limits. */
export function fromRules(rule: Requirement, words: Words, look: Lookup): Asked {
	const { t, lang } = words;
	if (rule.type === "group") {
		const need = rule.need === "all" ? rule.of.length : rule.need;
		const of = rule.of.map((one) => fromRules(one, words, look));
		return { text: groupText(need, of.length, words), hint: null, done: null, ...NO_LINK, of };
	}
	const subject =
		rule.courseId ??
		rule.pathId ??
		rule.activityId ??
		rule.certificationId ??
		rule.reviewer ??
		rule.name ??
		"";
	const percent = new Intl.NumberFormat(lang, { style: "percent", maximumFractionDigits: 1 });
	const hints = [
		rule.minScore !== undefined &&
			t("certification.minScore", { score: percent.format(rule.minScore) }),
		...(rule.categories ?? []).flatMap(({ name, min, max }) => [
			min !== undefined && t("certification.categoryMin", { name, count: min }),
			max !== undefined && t("certification.categoryMax", { name, count: max }),
		]),
		rule.withinMonths !== undefined && t("certification.within", { count: rule.withinMonths }),
	].filter((hint) => hint !== false);
	return {
		text: askedText(rule.type, subject, rule.total ?? 0, words, look.titles),
		hint: hints.join(" ") || null,
		done: null,
		...look.link(rule.type, subject),
		of: [],
	};
}

/** How far a person is with what is asked of them next. */
export function fromTrace(trace: RequirementResult[], words: Words, look: Lookup): Asked | null {
	const { t } = words;
	/** `over`: in a group that is met already, so nothing waits for the rest of it. */
	const at = (path: string, over = false): Asked | null => {
		const node = trace.find((one) => one.path === path);
		if (!node) return null;
		const of: Asked[] = [];
		for (let i = 0; ; i++) {
			const child = at(`${path ? `${path}.` : ""}of[${i}]`, over || node.met);
			if (!child) break;
			of.push(child);
		}
		const group = node.type === "group";
		return {
			text: group
				? groupText(node.need ?? of.length, of.length, words)
				: askedText(node.type, node.subject ?? "", node.need ?? 0, words, look.titles),
			hint:
				node.type === "credits" && !node.met && !over
					? [
							t("certification.soFar", { have: node.have ?? 0, need: node.need ?? 0 }),
							...(node.categories ?? []).flatMap(({ name, have, min }) =>
								min === null ? [] : t("certification.soFarIn", { name, have, need: min }),
							),
						].join(" ")
					: null,
			done: node.met || (over ? null : false),
			...(node.met || group || over ? NO_LINK : look.link(node.type, node.subject ?? "")),
			of,
		};
	};
	return at("");
}

export interface CertificationPage {
	id: string;
	name: string;
	description: string | null;
	takes: { earn: Asked; renewal: Asked | null; facts: string[] };
	signInHref: string | null;
	/** Of the person signed in. */
	mine: {
		status: CertificationStatus;
		why: string[];
		/** The latest award's public page. */
		awardHref: string | null;
		next: Asked | null;
		/** What they may send: proofs by name, credits with their categories. */
		proofs: string[];
		credits: { categories: string[] } | null;
		sent: { text: string; meta: string; state: Evidence["state"]; reason: string | null }[];
	} | null;
	/** Why what they sent was not taken; what they typed stays in the form. */
	error: string | null;
	typed: Record<string, string>;
	/** The last day a date may be: today. */
	today: string;
}

/** The facts of its term, a sentence each. */
function termFacts({ rules }: PublishedCertification, { t, lang }: Words): string[] {
	const { term, earnWithinMonths, renewal, graceDays } = rules;
	return [
		earnWithinMonths !== undefined && t("certification.earnWithin", { count: earnWithinMonths }),
		term.type === "months"
			? t("certification.termMonths", { count: term.months })
			: term.type === "until"
				? t("certification.termUntil", { date: longDate(`${term.date}T12:00:00Z`, lang) })
				: t("certification.termForever"),
		renewal !== undefined && t("certification.renewFrom", { count: renewal.opensMonthsBefore }),
		Boolean(graceDays) && t("certification.grace", { count: graceDays ?? 0 }),
	].filter((fact) => typeof fact === "string");
}

/** The form's choice for credits of none of the categories the rules name. */
export const OTHER_CATEGORY = "-";

/** What the form holds, or the message that says what is missing. */
function evidenceOf(typed: Record<string, string>): NewEvidence | MessageKey {
	// The end of that day, or now: a period that began that day has to have begun before it.
	const from = Date.parse(`${typed.date}T00:00:00.000Z`);
	if (!(from <= Date.now())) return "certification.noDate";
	const happenedAt = new Date(Math.min(from + 86_399_000, Date.now())).toISOString();
	const url = typed.url ?? "";
	if (url && !/^https:\/\/\S+$/.test(url)) return "certification.badLink";
	const common = {
		happenedAt,
		...(typed.note ? { note: typed.note } : {}),
		...(url ? { url } : {}),
	};
	if (typed.do === "proof") return { kind: "proof", name: typed.proof ?? "", ...common };
	const amount = Number((typed.amount ?? "").replace(",", "."));
	if (!(amount > 0 && amount <= 100_000 && /^\d+([.,]\d{1,2})?$/.test(typed.amount ?? "")))
		return "certification.noAmount";
	return {
		kind: "credits",
		amount,
		...(typed.category && typed.category !== OTHER_CATEGORY ? { category: typed.category } : {}),
		...common,
	};
}

const REFUSED: Record<string, MessageKey> = {
	TOO_MANY_WAITING: "certification.tooMany",
	NOT_ENROLLED: "certification.notEnrolled",
	RENEWAL_NOT_OPEN: "certification.notOpen",
	NOT_ASKED_FOR: "certification.notOpen",
};

export async function certificationPage(
	context: PageContext,
): Promise<PageResult<CertificationPage>> {
	const { user, t, lang } = context.locals;
	const id = context.params.id ?? "";
	const here = certificationHref(id);
	const to = (path: string) => ({ response: context.redirect(path, 303) });

	let error: string | null = null;
	let typed: Record<string, string> = {};
	if (context.request.method === "POST") {
		if (!user) return to(signInUrl(here));
		const form = await context.request.formData();
		typed = Object.fromEntries([...form].map(([name, value]) => [name, String(value).trim()]));
		let refused: { refused: string } | null = null;
		if (typed.do === "again") {
			const { courseId, pathId = "" } = typed;
			refused = await startRenewal(id, user.userId, courseId ? { courseId } : { pathId });
			if (!refused) {
				const [courses, paths] = await Promise.all([listPublishedCourses(), listPublishedPaths()]);
				const slug = courses.find((one) => one.id === courseId)?.slug;
				const path = paths.find((one) => one.id === pathId);
				return to(slug ? `/courses/${slug}` : path ? `/paths/${path.slug}` : here);
			}
		} else {
			const evidence = evidenceOf(typed);
			if (typeof evidence === "string") error = t(evidence);
			else refused = await sendEvidence(user.userId, evidence);
			if (!error && !refused) return to(`${here}#sent`);
		}
		if (refused) error = t(REFUSED[refused.refused] ?? "certification.notSent");
	}

	const certification = await publishedCertification(id, lang);
	if (!certification) return { response: await context.rewrite("/404") };
	const [courses, paths, standing, enrollments, pathEnrollments, evidence] = await Promise.all([
		listPublishedCourses(),
		listPublishedPaths(),
		user && certificationStanding(id, user.userId, lang),
		user ? listEnrollments(user.userId) : [],
		user ? listPathEnrollments(user.userId) : [],
		user ? listEvidence(user.userId) : [],
	]);

	/** Where a course or path is, and the form that opens it again when it was completed before. */
	const linkTo = (named: PublishedCertification["activityCourses"]): Lookup["link"] => {
		return (type, subject) => {
			if (type === "certification") return { href: certificationHref(subject), again: null };
			if (type === "path") {
				const path = paths.find((one) => one.id === subject);
				const done = pathEnrollments.some(
					(one) => one.pathId === subject && one.status === "completed",
				);
				return {
					href: path ? `/paths/${path.slug}` : null,
					again: path && done ? { name: "pathId", value: subject, title: path.title } : null,
				};
			}
			const courseId = type === "activity" ? named[subject] : subject;
			const course = courses.find((one) => one.id === courseId);
			if (!course || !["course", "activity"].includes(type)) return NO_LINK;
			const done = enrollments.some(
				(one) => one.courseId === courseId && one.status === "completed",
			);
			return {
				href: `/courses/${course.slug}`,
				again: done ? { name: "courseId", value: course.id, title: course.title } : null,
			};
		};
	};
	const open = linkTo(certification.activityCourses);
	// What it takes is for anyone: nothing there is anyone's to take again.
	const general: Lookup = {
		titles: certification.titles,
		link: (type, subject) => ({ ...open(type, subject), again: null }),
	};
	const { rules } = certification;
	return {
		data: {
			id,
			name: certification.name,
			description: certification.description,
			takes: {
				earn: fromRules(rules.earn, context.locals, general),
				renewal: rules.renewal
					? fromRules(rules.renewal.requirements, context.locals, general)
					: null,
				facts: termFacts(certification, context.locals),
			},
			signInHref: user ? null : signInUrl(here),
			mine: standing
				? mineOf(standing, evidence, linkTo(standing.activityCourses), context.locals)
				: null,
			error,
			typed: error ? typed : {},
			today: new Date().toISOString().slice(0, 10),
		},
	};
}

function mineOf(
	standing: NonNullable<Awaited<ReturnType<typeof certificationStanding>>>,
	evidence: Evidence[],
	link: Lookup["link"],
	words: Words,
): CertificationPage["mine"] {
	const { t, lang } = words;
	const { status, next } = standing;
	// A renewal that has not opened asks for nothing yet, and nobody suspended is asked for anything.
	const now =
		next && status !== "suspended" && !(next.opensAt && Date.parse(next.opensAt) > Date.now())
			? next
			: null;
	const trace = now?.trace ?? [];
	const over = trace.filter(({ met, type }) => met && type === "group");
	const open = trace.filter(
		({ met, path }) => !met && !over.some((group) => path.startsWith(`${group.path}.`)),
	);
	const credits = open.filter(({ type }) => type === "credits");
	const code = standing.awards[0]?.code;
	return {
		status,
		why: standing.why,
		awardHref: code ? awardHref(code) : null,
		next: now && fromTrace(now.trace, words, { titles: standing.titles, link }),
		proofs: [
			...new Set(
				open.flatMap(({ type, subject }) => (type === "proof" && subject ? [subject] : [])),
			),
		],
		credits:
			credits.length > 0
				? {
						categories: [
							...new Set(
								credits.flatMap(({ categories }) => (categories ?? []).map(({ name }) => name)),
							),
						],
					}
				: null,
		sent: evidence
			.filter(({ kind }) => kind === "proof" || kind === "credits")
			.map((one) => ({
				text:
					one.kind === "credits"
						? [t("certification.credits", { count: one.amount ?? 0 }), one.category]
								.filter(Boolean)
								.join(", ")
						: (one.subject ?? ""),
				meta: [longDate(one.happenedAt, lang), one.note].filter(Boolean).join(". "),
				state: one.state,
				reason: one.reason,
			})),
	};
}

/** The rows of My learning: one for each certification they have begun. */
export async function certificationRows(
	userId: string,
	{ t, lang }: Words,
): Promise<{ title: string; href: string; state: string; urgent: boolean; meta: string | null }[]> {
	return (await userCertifications(userId)).map((one) => {
		const ends = one.status === "grace" ? one.graceEndsAt : one.endsAt;
		const date = ends && longDate(ends, lang);
		const over = one.status === "expired";
		const dated = ["active", "renewal_open", "grace"].includes(one.status);
		return {
			title: one.name,
			href: certificationHref(one.certificationId),
			state: t(`certification.status.${one.status}`),
			urgent: ["grace", "expired", "suspended", "revoked"].includes(one.status),
			meta: one.awaitingApproval
				? t("certification.awaiting")
				: date && over
					? t("certification.endedOn", { date })
					: date && dated
						? t("certification.validUntil", { date })
						: null,
		};
	});
}

// --- One award, for anyone who has its code ---------------------------------------

const AWARD_CODE = /^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/;
const codeOf = (context: PageContext) => (context.params.code ?? "").toUpperCase();

export interface AwardPage {
	status: "valid" | "suspended" | "expired" | "revoked";
	code: string;
	name: string;
	href: string;
	userName: string;
	issuedBy: string;
	awardedOn: string;
	validUntil: string;
	newerHref: string | null;
	summary: string;
	badge: BadgeSummary | null;
	share: { linkedInHref: string; downloadHref: string; verifyHref: string } | null;
}

export async function awardPage(context: PageContext): Promise<PageResult<AwardPage | null>> {
	const { t, lang } = context.locals;
	const code = codeOf(context);
	const award = AWARD_CODE.test(code) ? await checkAward(code) : null;
	if (!award) return { data: null };
	const signed = award.openBadgeUrl ? await awardBadge(code) : null;
	const userName = award.userName ?? t("credentialPage.noName");
	const awardedOn = longDate(award.awardedAt, lang);
	return {
		data: {
			status: award.status,
			code,
			name: award.name,
			href: certificationHref(award.certificationId),
			userName,
			issuedBy: award.projectName,
			awardedOn,
			validUntil: award.validUntil ? longDate(award.validUntil, lang) : t("award.forGood"),
			newerHref: award.newerCode ? awardHref(award.newerCode) : null,
			summary: t("credentialPage.summary", {
				name: award.userName ?? t("myLearningPage.someone"),
				course: award.name,
				issuer: award.projectName,
				date: awardedOn,
			}),
			badge: signed ? badgeSummary(signed) : null,
			share: signed
				? {
						linkedInHref: linkedInUrl({
							name: award.name,
							organization: award.projectName,
							issuedAt: award.awardedAt,
							expiresAt: award.validUntil,
							url: new URL(awardHref(code), context.url).href,
							code,
						}),
						downloadHref: `${awardHref(code)}/open-badge.jwt`,
						verifyHref: BADGE_VERIFIER_URL,
					}
				: null,
		},
	};
}

/** The award as a signed Open Badge, to save as a file. */
export async function awardBadgeFile(context: PageContext): Promise<Response> {
	const code = codeOf(context);
	const award = AWARD_CODE.test(code) ? await checkAward(code) : null;
	const signed = award?.openBadgeUrl ? await awardBadge(code) : null;
	return new Response(signed ?? "No signed certification has this code.\n", {
		status: signed ? 200 : 404,
		headers: {
			"Content-Type": "text/plain; charset=utf-8",
			"Cache-Control": "no-store",
			...(signed
				? {
						"Content-Disposition": `attachment; filename="${badgeFileName(award?.name ?? "", code)}"`,
					}
				: {}),
		},
	});
}
