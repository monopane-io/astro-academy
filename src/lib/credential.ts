/**
 * A credential as something to share: the link that adds it to a LinkedIn
 * profile, and what its signed Open Badge says about it.
 *
 * Monopane signs each credential as an Open Badges 3.0 file that any Open
 * Badges verifier can check without asking Monopane or this site.
 */

/** Where a person checks an Open Badge themselves: 1EdTech's public verifier. */
export const BADGE_VERIFIER_URL = "https://verifybadge.org/upload?validatorId=OB30Inspector";

export interface LinkedInCertification {
	/** The certification's name: the course or path. */
	name: string;
	/** Who issued it: the academy. */
	organization: string;
	issuedAt: string;
	expiresAt?: string | null;
	/** The public page of the credential on this site. */
	url: string;
	code: string;
}

/**
 * LinkedIn's "Add to profile" link for a certification. LinkedIn opens its
 * own form with these values filled in where it still fills them in; the
 * person saves it there, signed in as themselves. Months count from 1.
 */
export function linkedInUrl(certification: LinkedInCertification): string {
	const issued = new Date(certification.issuedAt);
	const params = new URLSearchParams({
		startTask: "CERTIFICATION_NAME",
		name: certification.name,
		organizationName: certification.organization,
		issueYear: String(issued.getUTCFullYear()),
		issueMonth: String(issued.getUTCMonth() + 1),
	});
	if (certification.expiresAt) {
		const expires = new Date(certification.expiresAt);
		params.set("expirationYear", String(expires.getUTCFullYear()));
		params.set("expirationMonth", String(expires.getUTCMonth() + 1));
	}
	params.set("certUrl", certification.url);
	params.set("certId", certification.code);
	return `https://www.linkedin.com/profile/add?${params}`;
}

export interface BadgeSummary {
	/** What earning it means, as the badge says. */
	description: string | null;
	/** The badge's picture, an https address. */
	image: string | null;
}

/**
 * What a signed badge says about its achievement. The badge is a compact
 * JWS: its middle part is the credential. Read here only to describe the
 * page; checking the signature is the verifier's job, and the badge came
 * straight from Monopane.
 */
export function badgeSummary(jws: string): BadgeSummary {
	const empty = { description: null, image: null };
	const part = jws.split(".")[1];
	if (!part) return empty;
	try {
		const binary = atob(part.replace(/-/g, "+").replace(/_/g, "/"));
		const json = new TextDecoder().decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)));
		const achievement = JSON.parse(json)?.credentialSubject?.achievement;
		const image = achievement?.image?.id;
		return {
			description: typeof achievement?.description === "string" ? achievement.description : null,
			image: typeof image === "string" && image.startsWith("https://") ? image : null,
		};
	} catch {
		return empty;
	}
}

/** A name for the downloaded file: `fire-safety-basics-ABCD-EFGH-JKLM-NPQR.jwt`. */
export function badgeFileName(title: string, code: string): string {
	const slug = title
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "")
		.slice(0, 60);
	return `${slug || "credential"}-${code}.jwt`;
}
