import type { APIRoute } from "astro";
import { cardReply } from "../../../lib/card";
import { getPublishedCourse } from "../../../lib/monopane";

/** A course's social card: its title on its cover (src/lib/card.ts). */
export const GET: APIRoute = async ({ params, locals }) => {
	const course = await getPublishedCourse(params.slug ?? "");
	if (!course) return new Response("Not found", { status: 404 });
	return cardReply(locals, course.title, course.id);
};
