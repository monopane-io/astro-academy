/**
 * The demo content, as plain data: courses, and a learning path made of two of them. seed.mjs creates it through the Monopane
 * SDK; connector-prompt.md describes the same content for the MCP connector.
 *
 * The tour is translated into French (`translations`), all but its last
 * lesson: a visitor reading in French sees it in French, and that lesson in
 * English with a line saying it is not translated yet. A translation holds
 * words only; a quiz's keeps its questions and its right answers at the same
 * places.
 *
 * Everything is published except what is marked `draft: true`. The drafts are
 * here on purpose: they show that unpublished content never appears on the
 * site, and the end-to-end test checks exactly that.
 */

export const courses = [
	{
		slug: "academy-tour",
		title: "A tour of this academy",
		description:
			"Ten minutes on how courses, lessons, quizzes and credentials work here. Finish it to earn your first credential.",
		tags: ["Getting started"],
		estimatedMinutes: 10,
		level: "beginner",
		language: "en",
		audience: "Anyone new to this academy",
		objectives: [
			"Find your way around a course and its lessons",
			"Take a quiz and see how it is marked",
			"Earn a credential and check one",
		],
		translations: {
			fr: {
				title: "Visite de cette académie",
				description:
					"Dix minutes pour voir comment fonctionnent ici les cours, les leçons, les quiz et les attestations. Terminez-le pour obtenir votre première attestation.",
				audience: "Toute personne qui découvre cette académie",
				objectives: [
					"Vous repérer dans un cours et ses leçons",
					"Répondre à un quiz et voir comment il est corrigé",
					"Obtenir une attestation et en vérifier une",
				],
			},
		},
		lessons: [
			{
				title: "Welcome",
				description: "What you are looking at, and how to get around.",
				objectives: ["Tell readings, videos, links and quizzes apart"],
				estimatedMinutes: 4,
				translations: {
					fr: {
						title: "Bienvenue",
						description: "Ce que vous avez sous les yeux, et comment vous y retrouver.",
						objectives: ["Distinguer les lectures, les vidéos, les liens et les quiz"],
					},
				},
				activities: [
					{
						title: "How a course is put together",
						translations: {
							fr: {
								title: "Comment un cours est construit",
								config: {
									content: [
										"Ce site est une académie. Il contient des **cours**, et vous êtes dans le premier.",
										"Un cours est une suite de leçons. Certaines leçons sont regroupées en modules, comme les chapitres d’un livre ; d’autres, comme celle-ci, sont seules.",
										"Une leçon est une suite d’activités. Il en existe quatre sortes :",
										"- une lecture, comme cette page\n- une vidéo\n- un lien vers autre chose\n- un quiz",
										"Quand vous terminez une activité, le parcours de la page du cours se remplit. Quand toutes les activités sont faites, le cours est terminé et vous recevez une attestation.",
										"Appuyez sur *Marquer comme lue* ci-dessous pour terminer cette lecture.",
									].join("\n\n"),
								},
							},
						},
						type: "reading",
						config: {
							estimatedMinutes: 2,
							content: [
								"This site is an academy. It holds **courses**, and you are in the first one.",
								"A course is a list of lessons. Some lessons are grouped into modules, like chapters in a book; others, like this one, stand on their own.",
								"A lesson is a list of activities. There are four kinds:",
								"- a reading, like this page\n- a video\n- a link to something elsewhere\n- a quiz",
								"When you finish an activity, the track on the course page fills in. When every activity is done, the course is complete and you get a credential.",
								"Press *Mark as read* below to finish this reading.",
							].join("\n\n"),
						},
					},
					{
						title: "A video, to show how one looks",
						translations: {
							fr: {
								title: "Une vidéo, pour voir à quoi elle ressemble",
								config: {
									description:
										"Les vidéos sont hébergées où vous voulez : YouTube, Vimeo, Loom, Wistia ou un fichier à vous. Celle-ci en tient lieu. Appuyez sur Marquer comme regardée quand vous avez terminé.",
									transcript:
										"Ce film n’a pas de dialogue : il est raconté en images et en musique.\n\nUne transcription accueille les mots d’une vidéo, pour que quiconque ne peut pas l’entendre, ou préfère lire, puisse la suivre, et pour qu’on puisse y faire des recherches.",
								},
							},
						},
						type: "video",
						config: {
							// Big Buck Bunny, from the Blender Foundation's own channel.
							url: "https://www.youtube.com/watch?v=aqz-KE-bpKQ",
							durationSeconds: 635,
							description:
								"Videos live wherever you host them: YouTube, Vimeo, Loom, Wistia or a file of your own. This one is a stand-in. Press Mark as watched when you are done.",
							chapters: [
								{ startSeconds: 0, title: "Opening" },
								{ startSeconds: 120, title: "The meadow" },
								{ startSeconds: 400, title: "The chase" },
							],
							transcript:
								"This film has no dialogue: it is told in pictures and music.\n\nA transcript is where a video's words go, so that anyone who cannot hear it, or would rather read, can follow it, and so that it can be searched.",
						},
					},
					{
						title: "Where the content comes from",
						translations: {
							fr: {
								title: "D’où vient le contenu",
								config: {
									description:
										"Les cours de ce site sont conservés dans Monopane. Le site les lit par l’API Monopane et y enregistre votre progression.",
								},
							},
						},
						type: "external_link",
						config: {
							url: "https://monopane.io",
							openInNewTab: true,
							description:
								"The courses on this site live in Monopane. The site reads them through the Monopane API and writes your progress back.",
						},
					},
				],
			},
		],
		modules: [
			{
				title: "Proving what you know",
				description: "Quizzes, completion and credentials.",
				translations: {
					fr: {
						title: "Prouver ce que vous savez",
						description: "Les quiz, la fin d’un cours et les attestations.",
					},
				},
				lessons: [
					{
						title: "Quizzes",
						description: "One quiz, with one question of each kind.",
						translations: {
							fr: { title: "Les quiz", description: "Un quiz, avec une question de chaque sorte." },
						},
						activities: [
							{
								title: "Before you start",
								translations: {
									fr: {
										title: "Avant de commencer",
										config: {
											content: [
												"## Comment les quiz sont corrigés",
												"Un quiz est corrigé dès que vous l’envoyez. Vous voyez votre score, les questions réussies et un mot d’explication, mais pas les réponses attendues.",
												"Vous réussissez à partir de 75 %. Sinon, changez vos réponses et renvoyez-le ; vous pouvez essayer autant de fois que vous voulez.",
											].join("\n\n"),
										},
									},
								},
								type: "reading",
								config: {
									estimatedMinutes: 1,
									content: [
										"## How quizzes are marked",
										"A quiz is marked as soon as you submit it. You see your score, which questions you got right and a word on why, but not the answer keys.",
										"You pass at 75% or more. If you do not pass, change your answers and submit again; you can try as often as you like.",
									].join("\n\n"),
								},
							},
							{
								title: "Check what you have learned",
								// In French, each question's words: a matching question's pairs and
								// an ordering question's items stay as they are written.
								translations: {
									fr: {
										title: "Vérifiez ce que vous avez appris",
										config: {
											questions: [
												{
													id: "lesson-parts",
													text: "De quoi une leçon est-elle faite ?",
													options: ["D’activités", "De modules", "De cours"],
													correctAnswer: "D’activités",
													explanation:
														"Une leçon est une suite d’activités : lectures, vidéos, liens et quiz. Les modules regroupent des leçons, et un cours contient le tout.",
												},
												{
													id: "activity-kinds",
													text: "Lesquelles de ces propositions sont des sortes d’activités ?",
													options: ["Lecture", "Quiz", "Lien", "Webinaire"],
													correctAnswers: ["Lecture", "Quiz", "Lien"],
												},
												{
													id: "completion",
													text: "Un cours est terminé quand chaque ___ qu’il contient est faite. (Un mot.)",
													acceptedAnswers: ["activité", "activités"],
												},
												{
													id: "reward",
													text: "En quelques mots : qu’obtenez-vous quand vous terminez un cours ?",
													acceptedPatterns: ["attestation", "certificat"],
													explanation:
														"Terminer un cours délivre une **attestation** à votre nom, avec un code que tout le monde peut vérifier.",
												},
												{
													id: "what-holds-what",
													text: "Associez chaque partie d’un cours à ce qu’elle contient.",
												},
												{
													id: "course-steps",
													text: "Mettez ces étapes dans l’ordre où elles arrivent quand vous suivez un cours.",
												},
												{
													id: "pass-mark",
													text: "Quel score faut-il pour réussir ce quiz ?",
												},
												{
													id: "where-courses-live",
													text: "Les cours de ce site sont conservés dans le service d’où vient cette image. Comment s’appelle-t-il ? (Un mot.)",
												},
											],
										},
									},
								},
								type: "quiz",
								config: {
									passingThreshold: 0.75,
									questions: [
										{
											id: "lesson-parts",
											type: "multiple_choice",
											text: "What is a lesson made of?",
											options: ["Activities", "Modules", "Courses"],
											correctAnswer: "Activities",
											explanation:
												"A lesson is a list of activities: readings, videos, links and quizzes. Modules group lessons, and a course holds them all.",
										},
										{
											id: "activity-kinds",
											type: "multi_select",
											text: "Which of these are kinds of activity?",
											options: ["Reading", "Quiz", "Link", "Webinar"],
											correctAnswers: ["Reading", "Quiz", "Link"],
										},
										{
											id: "completion",
											type: "fill_in_blank",
											text: "A course is complete when every ___ in it is done. (One word.)",
											acceptedAnswers: ["activity", "activities"],
										},
										{
											id: "reward",
											type: "short_answer",
											text: "In a few words: what do you get when you complete a course?",
											acceptedPatterns: ["credential"],
											explanation:
												"Completing a course issues a **credential** in your name, with a code anyone can check.",
										},
										{
											id: "what-holds-what",
											type: "matching",
											text: "Match each part of a course with what it holds.",
											pairs: [
												{ prompt: "A module", match: "Lessons" },
												{ prompt: "A lesson", match: "Activities" },
												{ prompt: "A quiz", match: "Questions" },
											],
											distractors: ["Certificates"],
										},
										{
											id: "course-steps",
											type: "ordering",
											text: "Put these in the order they happen when you take a course.",
											items: [
												"Enroll in the course",
												"Work through its lessons",
												"Get your credential",
											],
										},
										{
											id: "pass-mark",
											type: "numeric",
											text: "What score do you need to pass this quiz?",
											correctValue: 75,
											unit: "%",
										},
										{
											id: "where-courses-live",
											type: "fill_in_blank",
											text: "The courses on this site are kept in the service this picture comes from. What is it called? (One word.)",
											imageUrl: "https://monopane.io/share.png",
											imageAlt:
												"The Monopane logo above the words: Educational Agentic Infrastructure. Build it yourself or with your agent and make it yours.",
											acceptedAnswers: ["Monopane"],
										},
									],
								},
							},
						],
					},
					{
						title: "Your credential",
						description: "What happens when you finish.",
						activities: [
							{
								title: "Credentials and how to check one",
								type: "reading",
								config: {
									estimatedMinutes: 1,
									content: [
										"When the last activity is done, the course is complete and a credential is issued in your name.",
										"A credential has a code. Anyone you give the code to can check it on this site, without signing in. They see the course, your name and the date, and nothing else about you.",
										"This is the last activity. Mark it as read to complete the course.",
									].join("\n\n"),
								},
							},
						],
					},
					{
						title: "Unpublished lesson (you should never see this)",
						draft: true,
						activities: [
							{
								title: "Unpublished reading",
								type: "reading",
								config: { content: "This lesson is a draft, so the site leaves it out." },
							},
						],
					},
				],
			},
		],
	},
	{
		slug: "taking-a-path",
		title: "Taking a path",
		description:
			"Two minutes on learning paths: courses taken one after another, with a certificate at the end.",
		tags: ["Paths"],
		estimatedMinutes: 2,
		lessons: [
			{
				title: "Paths",
				description: "What a path is, and how you finish one.",
				activities: [
					{
						title: "Courses in order",
						type: "reading",
						config: {
							estimatedMinutes: 2,
							content: [
								"A **path** is a set of courses taken one after another. This course is the second of the path *Academy basics*; the tour is the first.",
								"Some courses in a path are required and some are optional. When every required course is completed, the path is complete and you get a certificate for it, as you do for a course.",
								"In a path taken in order, a course opens when the required courses before it are completed. Enrolling in the path enrolls you in each course as it opens.",
								"Mark this as read to complete the course, and with it the path.",
							].join("\n\n"),
						},
					},
				],
			},
		],
		modules: [],
	},
	{
		slug: "live-workshop",
		title: "A live workshop",
		description:
			"A session held at a set time, in the academy's own meeting tool. Register for a time; the course is done once the academy marks you as having attended.",
		tags: ["Live"],
		estimatedMinutes: 60,
		lessons: [
			{
				title: "Onboarding workshop",
				description: "An hour with the team, online.",
				activities: [
					{
						title: "Onboarding workshop",
						type: "live_session",
						config: {
							description:
								"An hour with the team: a walk through the academy, then your questions. Bring one thing you want to do with it.",
							emails: true,
						},
						// The seed keeps one time ahead of it.
						session: {
							timeZone: "Europe/London",
							durationMinutes: 60,
							capacity: 20,
							joinUrl: "https://example.com/onboarding-workshop",
							location: null,
							host: "The academy team",
						},
					},
				],
			},
		],
		modules: [],
	},
	{
		slug: "hand-in-work",
		title: "Handing in work",
		description:
			"Work someone at the academy reads and grades: hand in a short plan, read the feedback, and hand in again until it passes.",
		tags: ["Hand-ins"],
		estimatedMinutes: 15,
		lessons: [
			{
				title: "Your learning plan",
				description: "A few lines, and a file if you like, graded with written feedback.",
				activities: [
					{
						title: "Your learning plan",
						type: "hand_in",
						config: {
							instructions: [
								"Write what you want to learn here in the next month, and **one thing** you will do each week to get there.",
								"Add a file if it helps: a picture of a sketch, or a PDF. Someone at the academy reads it and writes back. Seven points out of ten passes; until then, change it and hand it in again.",
							].join("\n\n"),
							maxScore: 10,
							passMark: 7,
						},
					},
				],
			},
		],
		modules: [],
	},
	{
		slug: "unpublished-course",
		title: "Unpublished course (you should never see this)",
		description: "A draft. It is not in the catalogue and its address returns Not found.",
		draft: true,
		lessons: [],
		modules: [],
	},
];

/** Learning paths: courses taken in order, with a certificate at the end. */
export const paths = [
	{
		slug: "academy-basics",
		title: "Academy basics",
		description: "The tour, then how paths work. Complete both for the path's certificate.",
		sequential: true,
		courses: ["academy-tour", "taking-a-path"],
	},
];
