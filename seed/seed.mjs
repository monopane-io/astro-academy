#!/usr/bin/env node
/**
 * Creates the demo courses and learning path in your Monopane project, through the SDK.
 *
 *   npm run seed
 *
 * Safe to run twice: it finds what already exists by slug and title and only
 * adds what is missing, then makes sure the right things are published.
 *
 * It needs a key that can write content, which the site's own key cannot:
 *   MONOPANE_SETUP_API_KEY  the key you created in the console
 *   MONOPANE_PROJECT_ID      the project to seed
 *   MONOPANE_API_URL       optional, defaults to https://api.monopane.io
 *   MONOPANE_ENVIRONMENT   optional, defaults to production
 * Values in .dev.vars are picked up automatically.
 */
import {
	client,
	createActivity,
	createCourse,
	createLesson,
	createModule,
	listActivities,
	listCourses,
	listLessons,
	listModules,
	updateActivity,
	updateCourse,
	updateLesson,
	updateModule,
} from "@monopane/sdk";
import { courses, paths } from "./demo-course.mjs";

const apiKey = process.env.MONOPANE_SETUP_API_KEY;
const projectId = process.env.MONOPANE_PROJECT_ID || process.env.MONOPANE_TENANT_ID; // the second is its older name
const baseUrl = (process.env.MONOPANE_API_URL || "https://api.monopane.io").replace(/\/+$/, "");
const environment = process.env.MONOPANE_ENVIRONMENT || "production";

if (!apiKey || !projectId) {
	console.error("Set MONOPANE_SETUP_API_KEY and MONOPANE_PROJECT_ID (for example in .dev.vars).");
	process.exit(1);
}

client.setConfig({ baseUrl, auth: () => apiKey, headers: { "X-Environment": environment } });

let created = 0;

/** Read a paginated list to the end. */
async function all(list, path) {
	const items = [];
	let cursor;
	do {
		const { data } = await list({ throwOnError: true, path, query: { limit: 100, cursor } });
		items.push(...data.data);
		cursor = data.hasMore ? data.nextCursor : undefined;
	} while (cursor);
	return items;
}

/** Explain a failed call in words, then stop. */
function fail(what, error) {
	const message = error?.error?.message ?? error?.message ?? String(error);
	console.error(`Could not ${what}: ${message}`);
	if (/scope/i.test(message)) {
		console.error("The seed needs a key that can write content. Set MONOPANE_SETUP_API_KEY.");
	}
	process.exit(1);
}

/** Whether any of these fields of an item is not what is wanted. */
function differs(item, fields) {
	return Object.entries(fields).some(
		([name, value]) => JSON.stringify(item[name] ?? null) !== JSON.stringify(value),
	);
}

async function ensureStatus(item, draft, update, path) {
	const wanted = draft ? "draft" : "published";
	if (item.status === wanted) return;
	await update({ throwOnError: true, path, body: { status: wanted } });
}

/**
 * An item's words in other languages, as the demo gives them
 * (`translations`), through the SDK's client: the SDK this was written
 * against has no functions for translations yet. A PUT replaces them, so
 * running it twice changes nothing. `published` publishes a course's language.
 */
async function translate(url, path, translations = {}, extra = {}) {
	for (const [language, words] of Object.entries(translations)) {
		await client.put({
			security: [{ scheme: "bearer", type: "http" }],
			throwOnError: true,
			url: `${url}/translations/{language}`,
			path: { ...path, language },
			body: { ...words, ...extra },
			headers: { "Content-Type": "application/json" },
		});
	}
}

const COURSE = "/projects/{projectId}/courses/{courseId}";
const LESSON = `${COURSE}/lessons/{lessonId}`;

async function seedLessons(courseId, moduleId, lessons, existingLessons, startAt) {
	let position = startAt;
	for (const spec of lessons) {
		const path = { projectId, courseId };
		let lesson = existingLessons.find((l) => l.title === spec.title && l.moduleId === moduleId);
		if (!lesson) {
			({ data: lesson } = await createLesson({
				throwOnError: true,
				path,
				body: { title: spec.title, description: spec.description, moduleId, position },
			}));
			created++;
		}
		position++;
		// What the lesson teaches and how long it takes, as the demo describes them.
		const fields = {
			objectives: spec.objectives ?? [],
			estimatedMinutes: spec.estimatedMinutes ?? null,
		};
		if (differs(lesson, fields)) {
			({ data: lesson } = await updateLesson({
				throwOnError: true,
				path: { ...path, lessonId: lesson.id },
				body: fields,
			}));
		}
		await ensureStatus(lesson, spec.draft, updateLesson, { ...path, lessonId: lesson.id });
		await translate(LESSON, { ...path, lessonId: lesson.id }, spec.translations);

		const activityPath = { ...path, lessonId: lesson.id };
		const existing = await all(listActivities, activityPath);
		for (const [index, activitySpec] of spec.activities.entries()) {
			let activity = existing.find((a) => a.title === activitySpec.title);
			if (!activity) {
				({ data: activity } = await createActivity({
					throwOnError: true,
					path: activityPath,
					body: {
						title: activitySpec.title,
						type: activitySpec.type,
						config: activitySpec.config,
						position: index,
					},
				}));
				created++;
			}
			// An activity added to the demo later goes where the demo puts it.
			if (activity.position !== index) {
				await updateActivity({
					throwOnError: true,
					path: { ...activityPath, activityId: activity.id },
					body: { position: index },
				});
			}
			await ensureStatus(activity, spec.draft || activitySpec.draft, updateActivity, {
				...activityPath,
				activityId: activity.id,
			});
			await translate(
				`${LESSON}/activities/{activityId}`,
				{ ...activityPath, activityId: activity.id },
				activitySpec.translations,
			);
			if (activitySpec.session)
				await ensureSession({ ...activityPath, activityId: activity.id }, activitySpec.session);
		}
	}
	return position;
}

/**
 * A live session activity keeps one time ahead of it: when none is coming,
 * one is scheduled a month from now, at 15:00 UTC.
 * Through the SDK's client: the SDK this was written against has no
 * functions for live sessions yet.
 */
async function ensureSession(path, session) {
	const url =
		"/projects/{projectId}/courses/{courseId}/lessons/{lessonId}/activities/{activityId}/live-sessions";
	const request = { security: [{ scheme: "bearer", type: "http" }], throwOnError: true, url, path };
	const { data } = await client.get({ ...request, query: { status: "scheduled" } });
	if (data.data.length > 0) return;
	const day = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
	await client.post({
		...request,
		body: { ...session, startsAt: `${day}T15:00:00Z` },
		headers: { "Content-Type": "application/json" },
	});
	created++;
}

async function seedCourse(spec) {
	const found = await listCourses({
		throwOnError: true,
		path: { projectId },
		query: { slug: spec.slug, limit: 1 },
	});
	let course = found.data.data[0];
	if (!course) {
		({ data: course } = await createCourse({
			throwOnError: true,
			path: { projectId },
			body: { title: spec.title, slug: spec.slug, description: spec.description },
		}));
		created++;
	}
	// Tags, duration, picture, level, language, audience and objectives are
	// kept as the demo describes them.
	const fields = {
		tags: spec.tags ?? [],
		estimatedMinutes: spec.estimatedMinutes ?? null,
		imageUrl: spec.imageUrl ?? null,
		level: spec.level ?? null,
		language: spec.language ?? null,
		audience: spec.audience ?? null,
		objectives: spec.objectives ?? [],
	};
	if (differs(course, fields)) {
		({ data: course } = await updateCourse({
			throwOnError: true,
			path: { projectId, courseId: course.id },
			body: fields,
		}));
	}
	const path = { projectId, courseId: course.id };
	const existingLessons = await all(listLessons, path);
	const existingModules = await all(listModules, path);

	// Lessons are numbered across the whole course: loose lessons first.
	let position = await seedLessons(course.id, null, spec.lessons, existingLessons, 0);
	for (const [index, moduleSpec] of spec.modules.entries()) {
		let module = existingModules.find((m) => m.title === moduleSpec.title);
		if (!module) {
			({ data: module } = await createModule({
				throwOnError: true,
				path,
				body: { title: moduleSpec.title, description: moduleSpec.description, position: index },
			}));
			created++;
		}
		await ensureStatus(module, moduleSpec.draft, updateModule, { ...path, moduleId: module.id });
		await translate(
			`${COURSE}/modules/{moduleId}`,
			{ ...path, moduleId: module.id },
			moduleSpec.translations,
		);
		position = await seedLessons(
			course.id,
			module.id,
			moduleSpec.lessons,
			existingLessons,
			position,
		);
	}

	// Published last, so a half-seeded course is never on the site; its
	// languages too, once every item has its words.
	await translate(COURSE, path, spec.translations, { published: true });
	await ensureStatus(course, spec.draft, updateCourse, path);
	console.log(`  ${spec.draft ? "draft    " : "published"}  /courses/${spec.slug}  ${spec.title}`);
}

/**
 * A learning path, through the SDK's client: the SDK this was written
 * against has no functions for paths yet. Its courses are set every time, so
 * the path always holds the ones the demo describes, in that order.
 */
async function seedPath(spec) {
	const request = { security: [{ scheme: "bearer", type: "http" }], throwOnError: true };
	const found = await client.get({
		...request,
		url: "/projects/{projectId}/paths",
		path: { projectId },
		query: { slug: spec.slug, limit: 1 },
	});
	let path = found.data.data[0];
	if (!path) {
		({ data: path } = await client.post({
			...request,
			url: "/projects/{projectId}/paths",
			path: { projectId },
			body: {
				title: spec.title,
				slug: spec.slug,
				description: spec.description,
				sequential: spec.sequential,
			},
			headers: { "Content-Type": "application/json" },
		}));
		created++;
	}
	const ids = [];
	for (const slug of spec.courses) {
		const { data } = await listCourses({
			throwOnError: true,
			path: { projectId },
			query: { slug, limit: 1 },
		});
		if (data.data[0]) ids.push(data.data[0].id);
	}
	const pathRoute = { projectId, pathId: path.id };
	await client.put({
		...request,
		url: "/projects/{projectId}/paths/{pathId}/courses",
		path: pathRoute,
		body: { courses: ids.map((courseId) => ({ courseId, required: true })) },
		headers: { "Content-Type": "application/json" },
	});
	if (path.status !== "published") {
		await client.patch({
			...request,
			url: "/projects/{projectId}/paths/{pathId}",
			path: pathRoute,
			body: { status: "published" },
			headers: { "Content-Type": "application/json" },
		});
	}
	console.log(`  published  /paths/${spec.slug}  ${spec.title}`);
}

console.log(`Seeding project ${projectId} (${environment}) at ${baseUrl}`);
try {
	for (const spec of courses) await seedCourse(spec);
} catch (error) {
	fail("seed the demo course", error);
}
try {
	for (const spec of paths) await seedPath(spec);
} catch (error) {
	fail("seed the demo path", error);
}
console.log(
	created === 0
		? "Nothing to add: the demo content was already there."
		: `Done: ${created} item${created === 1 ? "" : "s"} created.`,
);
