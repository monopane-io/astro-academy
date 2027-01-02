/**
 * What changed in the site, in plain words, for the people who run it.
 *
 * When Monopane runs the academy from a template, it moves it to each new
 * version by itself, and the admin area's Overview shows these notes, so
 * whoever runs the academy knows what changed without reading code. The
 * notes are part of the version: the ones here are the ones it carries.
 *
 * Newest first. Add an entry (or a line to today's) with any change the
 * people running an academy would notice: a new page, a setting, something
 * that now works differently. Plain words, no code or API terms; a test
 * (tests/unit/release-notes.test.ts) checks the order and the words.
 */
export interface ReleaseNote {
	/** The day the change was made, as YYYY-MM-DD. */
	date: string;
	/** Each change, one sentence or two. */
	changes: string[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
	{
		date: "2027-01-01",
		changes: [
			"Each certification has a page that says what it takes. Signed in, people see what is done, what is left and by when, and can send proof or credits from elsewhere.",
			"Under Learners, Certifications, your team accepts what people sent, with a reason they can read, and approves those who wait for it.",
			"People get an email when they earn a certification, when they can renew it, before it ends and when it has ended. Turn each off on the Reminders tab of Required training.",
			"A lesson can hold work that someone watches and signs. The person picks an assessor you allow, who gets a link by email, scores what they saw on a phone and signs, with no account.",
			"What an assessor enters stays on their device, and is sent when the connection is back if there was none when they signed.",
			"Watched work is set up by your developers or your agent for now. Here you see it in a lesson and change its title.",
			"On a course's Learn with your agent tab, Draft them again now asks first, because it replaces the exercises with every change made to them.",
		],
	},
	{
		date: "2026-12-31",
		changes: [
			"A course can send a refresher: a few questions from it, some weeks after someone completes it. AI drafts them or you write them, on the course's new Refresher tab, and nobody is sent one you have not approved.",
			"A refresher takes about two minutes and is never graded. It changes no completion, certificate or due date. What someone misses links back to its lesson, and each person can turn refreshers off.",
			"The Refresher tab counts how many were opened and which question is missed most, never by whom. When the course changes, refreshers wait until you have looked at the questions again.",
			"A lesson can hold a role-play: a conversation by text with a character an AI plays, such as a customer who wants to cancel. You describe the situation, the character and what good looks like, and try it yourself before you publish it.",
			"After a role-play a person reads feedback against your list, with the words it is based on, and can try again. Ending the conversation completes it, whatever the feedback says.",
			"Only the person can read their role-play and its feedback, which are deleted after 30 days. You see how often it was done.",
			"A lesson can hold a taught session: the AI tutor teaches a subject section by section, from the courses and PDFs you choose, and names where each thing comes from.",
			"For a taught session you say what to teach, and AI writes an outline. You change it and try it before you publish it.",
			"A taught session asks what a person knows already, shows how far they are, and can be left and carried on later. Covering every section completes it, and nothing is graded.",
			"Only the person can read their taught session, which is deleted after 30 days. You see which sections people stop at, and what changed in the lessons it teaches from.",
			"Role-plays and taught sessions use the same monthly budget as the tutor, in Settings, AI budget.",
			"The home page asks signed-in people what they would like to learn, while the tutor is on. AI answers with a short plan of your courses and lessons, each with why it is there and how long it takes.",
			"A plan holds only courses the person may open. When none fits, it says so and shows the closest.",
			"People can save a plan to My learning, take steps out of it and share it with a link. A plan enrolls nobody and buys nothing.",
			"The plans take the place of the tutor's box on the home page. The tutor itself is beside every lesson, where it can still be asked about your other courses.",
			"Settings, Tutor, counts the plans asked for, made, saved and finished, and their topics, never who asked or what.",
			"Each course has a new tab, Learn with your agent. Switched on, people do short exercises beside the lessons with the AI agent they already use. AI drafts them from the course, and people get only what you approve.",
			"While a course has Learn with your agent on, its quizzes are taken on your site alone, never through someone's agent. Required training cannot be learned this way.",
			"After such a course, people can write a playbook: how they will do the work, in their own words. AI compares it with the course, they approve it, and they download it for their agent. Turn it off, or say what to leave out, on the same tab.",
			"Dispatches, for sending a course to another learning platform, now shows in the admin menu and on each course. Making one needs the Pro plan or higher. If you do not see it, turn it on under Settings.",
			"The tutor now sits beside each lesson, behind one button that stays in view, and stays open from lesson to lesson. It suggests three questions from the lesson, so nobody starts with an empty box.",
			"People can select words in a lesson and have the tutor explain them, ask for an example, talk the lesson through, or be quizzed. Its questions are for practice only: they count as no result, and are never taken from your own quizzes.",
			"Settings, Tutor, counts how often the tutor is opened and asked beside lessons, never by whom.",
			"The pages and the admin area no longer say academy, in any language. They say site, or our team where a person does something. Your site's own name stays as you wrote it.",
			"Beside a logo that already writes your company's name, the header shows the logo alone, unless you named your site your company's name and Academy.",
		],
	},
	{
		date: "2026-12-30",
		changes: [
			"Settings, AI budget, lists what the included AI paid for by feature, beside what your budget paid.",
			"The AI tutor has a monthly budget of its own in Settings, AI budget, so what people ask it no longer takes from what your team drafts and translates with. A tutor that is already on keeps using the team's budget until you set one.",
			"Settings, AI tutor, says whether a tutor that is on is answering, and from which budget, or why it answers nobody.",
			"Once Monopane opens its agent to your academy, the menu has an Agent button for people with a Monopane account. Ask it about your courses, people and training. It uses the team's AI budget.",
			"What the agent would change waits for you as a plan, step by step, and nothing changes until you approve it.",
			"A lab from a lab company such as Skillable or Instruqt can open from its lesson in a new window, with the person signed in already, and their score comes back by itself. Your developer connects the lab company in Monopane's console.",
			"With approval off, Settings, Approval now says how many parts still wait for review, so nothing is left unseen.",
			"The line on AI agents under Required training counts only the courses that have a quiz, and says how many have none.",
		],
	},
	{
		date: "2026-12-29",
		changes: [
			"Settings has an AI budget tab: what the academy's AI may spend each month, and what each feature has spent in this one. Owners and admins with a Monopane account change it here instead of in Monopane's console.",
			"Settings has an Approval tab, where an owner or admin with a Monopane account turns approval before publishing on or off.",
			"Required training says, under the report, how many of your company's AI agents have passed every course marked for agents.",
			"A course's page has a Rehearsal: AI readers take the course before people do and say what does not work, each finding linked to the lesson or quiz to change. It says about what it costs first.",
			"When AI is included for your organization, drafting, rebuilding, translating and rehearsing courses use it before the monthly AI budget. Settings, AI budget, says how much is left.",
		],
	},
	{
		date: "2026-12-28",
		changes: [
			"Import brand draws the top of the home page and the covers of courses without a picture from your website's own shapes, in your colours. A course keeps its cover when the list changes.",
			"The header, the footer and the headings take your website's colours where your logo and the words can be seen on them. Beside a logo that already writes your company's name, the header says Academy.",
			"The first course on the home page takes two places when that fills the last row.",
			"A course someone has opened says In progress and Continue, even before anything in it is finished.",
			"A course that is one SCORM package says Not started, In progress or Completed instead of counting to one, and its page no longer lists its own name again.",
			"A SCORM package plays in the whole window, on a page of its own, instead of in a frame in the lesson. Start and Continue open it directly when it is all a lesson holds; a lesson with more in it shows a Start or Resume button.",
			"On a phone, the Download buttons on Dispatches stay on the screen.",
			"A Recipient without a company now sees only Dispatches, where they download their packages, instead of everything a Viewer sees. Make someone who should see the rest a Viewer.",
			"A course without a picture has a cover in the academy's own colours, with its logo or first letter. A course with a picture keeps it.",
			"A link to the academy, a course or a learning path shows a picture with its title when it is shared, if everyone can see the academy.",
			"Import brand reads three pages of your website instead of one, and brings its supporting colours and both its typefaces.",
			"The logo is in the footer too, and the demo notice and a certificate's code are in your own colour instead of yellow.",
			"Making someone a Recipient, a client's person who collects their own packages, takes Monopane's Business plan. The recipients you have keep their access.",
		],
	},
	{
		date: "2026-12-19",
		changes: [
			"Disconnecting Stripe and removing a domain ask in a dialog too, like every other removal.",
			"Removing asks in a dialog everywhere: disconnecting the CRM, removing a company's single sign-on and turning its directory sync off. A published lesson's Move back to draft is in its menu now, and asks first.",
			"On a company's single sign-on page, each Save says what it saves.",
		],
	},
	{
		date: "2026-12-18",
		changes: [
			"A course's Publish everything lists what it will publish and asks first, and Before you publish names each part still a draft, with a link to it.",
			"Saving a part learners already see says so: the change shows on the site straight away. Moving a published course back to draft is in the course's menu now, and asks first.",
		],
	},
	{
		date: "2026-12-17",
		changes: [
			"Settings, Signing in: choose who can see the academy. Everyone, as before, or only people signed in: every page asks them to sign in first, then takes them where they were going.",
			"Settings, Signing in: or only people invited. Only people added under People, or who sign in through their company's sign-in, get in; anyone else is sent no email.",
		],
	},
	{
		date: "2026-12-16",
		changes: [
			"A course's Versions tab: what learners saw after each change to the course, and what changed. Restore one and it is published at once; what learners saw just before is kept, so you can undo it the same way.",
			"A course's Translations tab can translate the rest with AI: each part not translated yet into a language is written for you as a draft, quizzes with their right answers in place. Read it through, change what it needs, then publish it.",
		],
	},
	{
		date: "2026-12-09",
		changes: [
			"Hand-ins: on a lesson, people hand in a written answer, pictures or PDFs, and someone at the academy grades it under Learners, Grading, with points or passed and written feedback.",
			"Settings has a Sanity tab: connect your company's Sanity, and the header's links, button and logo follow your website's menu within five minutes. If Sanity cannot be reached, the header keeps what it read last.",
			"A course's Translations tab: add a language, translate the course part by part beside the original, see what changed since, preview it and publish it. A part not translated is shown in the course's own words.",
			"Sign-in links, invitations and training reminders are emailed in each person's language: the one they choose on the academy, else the academy's. A person's work details show it, and you can change it there.",
			"The CRM page connects Salesforce too, a production org or a sandbox, by a Salesforce administrator: learning is kept on each Contact or Lead, with a record per enrollment for reports and a summary on the Account.",
			"Quizzes have three more kinds of question: matching, putting items in order, and a number, with how far off still counts as right. True or false is a kind in the question editor, and any question can have a picture.",
			"Setup has a CRM page: connect your HubSpot account, and each person's courses and completions are kept on their contact there, with a summary on their company, within minutes of each change.",
			"The academy's pages now come in English, French, German, Spanish and Brazilian Portuguese. Choose its language and the ones it offers in Settings, Languages; the admin area stays in English.",
			"Each person sees the language they choose at the foot of a page, else their browser's. Your academy's name and home page text, and each course, are shown as you wrote them.",
			"A course translated into other languages is shown in each person's language, lesson by lesson, with a line where a lesson is not translated yet. Its page lists its languages, and people keep their progress when they switch.",
			"Reports has a Quizzes and packages tab: each quiz's results by question, with the options people pick, the wrong answers given most and a note on a question most people get wrong.",
			"A SCORM package's results show who completed it and the time the package itself recorded, the only time the academy shows. A lesson's quizzes and packages have a Results button.",
			"Reports has a Trends tab: how many people enrolled, completed, did something and earned a certificate each week or month, for a course or path, with the numbers and a spreadsheet. Active learners are counted from today.",
			"Reports, its spreadsheet and the people list narrow to a client company, a department, a location or a manager's team. A manager's page links to their team's reports, and a client company's page under Single sign-on to its own.",
			"Live sessions: add a live session to a lesson, then schedule its times under Learners, Live sessions. People register from the lesson or join a waiting list, add it to their calendar and join from the page.",
			"A session's page lists who registered and who is waiting. Mark who came one by one, everyone at once or from your meeting tool's attendance file, checked first; attending completes the activity. Add the recording once it is over.",
			"After Import brand, Settings offers Bring your own header: a prompt for your coding agent, which puts your website's own header on the academy and shows it first at a preview address. Promote it in the Monopane console to make it live.",
		],
	},
	{
		date: "2026-12-08",
		changes: [
			"Settings has an AI tutor tab: people ask on the catalogue and each lesson, and it answers from your own courses with links to the lessons it used. It needs a monthly AI budget, and never answers an open quiz.",
			"Import brand now writes your website's look into the academy itself: colours, typeface, buttons and header, shown first at a preview address with what changed. Promote it in the Monopane console to make it live.",
			"Settings keeps the name, logo, icon, light or dark, the header's links and style, what is on and sign-in. Its colour, typeface, corner and grey fields are gone: Import brand puts those in the academy's own look.",
			"Settings, Header, has a Style: a bar across the page, or a header that floats over it with rounded corners, as some websites' headers do. Import brand chooses it from your website's header, and an academy turned into your own code keeps it.",
			"Settings has a Points tab: points for finishing activities, courses and paths, a streak on My learning, and a leaderboard for signed-in people that anyone can leave. Off until turned on; it then counts what people finished before.",
			"Discussions: turn one on for a course on its Details page, and the people taking it ask and answer beside each lesson and on the course's Discussion page.",
			"Learners, Discussions shows reported posts first: reply as the team, hide or delete posts, and block someone from posting. People get one email a day at most of new replies, and can turn it off.",
			"A short survey after a course: a rating from 1 to 5 and a few questions of your own, asked once a person completes it. Turn it on in Settings, Course survey; a course can ask its own on its Survey tab.",
			"Survey answers are kept without names unless you choose otherwise. Reports has a Course feedback tab with the averages, what people wrote and a spreadsheet, and ratings can show on course tiles.",
			"Settings has a Dark mode colour: the main colour in dark mode, when your brand's dark look has its own, with a picture of the academy in light and in dark beside it. Import brand fills it from a dark website.",
			"Removing an admin, under People, Admins, now asks first. A person's page, Assign training, a new rule and an empty learning path now say when there is nothing to choose or show.",
			"Settings has a Header colour: the header is filled with it, its words in white or black, whichever reads, so a logo made for a coloured bar shows as it does on your website. Import brand fills it when your website's logo sits on one.",
			"Prices in Bahraini, Jordanian, Kuwaiti, Omani and Tunisian money now show at their right value, with three decimal places. They showed ten times too high.",
			"Lessons can open later: When it opens, on a lesson's or module's details, sets a number of days after enrolling or a date.",
			"Lessons in order, on a course's details, opens each lesson once the one before is finished. Learners see when a locked lesson opens.",
			"Fixed: moving quickly from page to page, in the admin area or the academy, no longer brings up an error page now and then.",
		],
	},
	{
		date: "2026-12-07",
		changes: [
			"The catalogue has a search box: it finds courses and learning paths by words in their titles, topics and descriptions and in their lessons and readings, and says under each course which lesson matched.",
			"Courses, in the admin area: a search also finds courses by a word in one of their lessons, drafts included, and says which lesson.",
			"Access codes, under Sales: give a company's people a course or path without a payment, one code for a group or one each. They redeem it on the new Redeem page.",
			"Each access code's page shows who used it and how far they are, and Take back access ends their access when the deal does.",
			"Import brand, in Settings: give your company's website and the academy takes its look, logo, name and header links. You see what was found first, then apply it to a draft or edit it.",
			"Settings has Light or dark, to keep the academy light or dark for everyone, and Header links: up to six links to your website and one button, shown after the academy's own.",
			"Two more typefaces: Plus Jakarta Sans and Outfit.",
			"Import brand shows what it is doing while it reads your website, and for how many seconds, and waits longer for a slow website.",
			"Import brand carries on when you leave the page or close the browser: Settings shows it running, then what it found, when you come back.",
			"Fixed: a button that sends a form shows it is working until the answer comes, as it was meant to.",
			"Fixed: a price in Ugandan shillings now shows what is actually charged, not a hundred times it.",
		],
	},
	{
		date: "2026-12-06",
		changes: [
			"The admin menu is now in groups: Content, Learners, Sales and Setup. Some parts take the names other learning systems use: Learning paths, Content library, Required training and LTI platforms.",
			"Content library: add courses your company licenses from Go1 in a click. They play in Go1's player in a new window, and completion comes back here. An owner or admin first connects Go1 in the Monopane console.",
			"Prices, on a course's page: owners and admins put a price on a published course, paid once or every month or year, and archive one to take it off sale, once Stripe is connected under Payments.",
			"Fixed: a practice task's title saves again, Publish everything leaves archived parts archived, a module with lessons in it is never deleted, and text typed after switching to Plain text is kept.",
			"Fixed: a price typed as .50 is refused instead of read as 50, training goes only to the person whose address was typed, and a failed suggestion no longer empties the Settings form.",
		],
	},
	{
		date: "2026-12-05",
		changes: [
			"Payments, beside Orders: connect your own Stripe account to sell courses, see whether it can take payments, or disconnect it. Owners and admins do this here now, instead of in the Monopane console.",
			"Single sign-on is now under People: let a client company's people sign in with their work account, send their IT administrator a set-up link, and let their directory add people and enroll its groups.",
			"Reminder emails about required training are now set under Training, Reminders: turn them off or on, choose when they go, the name they come from and the address they link to.",
			"Removing a domain that your Open Badges name now says how many badges stop verifying, and lets you remove it anyway if you mean to.",
			"Someone whose role lets them only look sees every admin page without buttons and forms they cannot use, and a line saying so.",
			"The admin area speaks plainly everywhere: the editor's switch is now called Plain text, and a change that cannot be made says why. It works better from the keyboard too.",
		],
	},
	{
		date: "2026-12-04",
		changes: [
			"Readings, video transcripts and quiz explanations are now written as they will look, with buttons for headings, bold, links, lists, pictures and videos. Plain text with marks (# for a heading) still works for those who prefer it.",
			"Each quiz question can have an explanation, shown under it once the quiz is sent.",
			"Your academy now stays up to date by itself: each new version goes to your preview address first, then live, and goes back on its own if anything does not work.",
			"What changed in each version is listed here, on the Overview.",
			"Required training: assign courses to people, set rules for who must take them, and see who has finished, under Training.",
		],
	},
];

/** The changes the Overview shows, newest first, each with its date. */
export function recentChanges(
	notes: readonly ReleaseNote[] = RELEASE_NOTES,
	limit = 6,
): { text: string; date: string }[] {
	return notes
		.flatMap((note) => note.changes.map((text) => ({ text, date: note.date })))
		.slice(0, limit);
}
