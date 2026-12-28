# The demo course, as a prompt

Monopane has a connector for Claude at `https://mcp.monopane.io`. Add it as a custom connector, sign in to your project, and you can create content by describing it.

The prompt below creates the same demo courses and path as `npm run seed`. Paste it into Claude with the connector on, or change it to describe a course of your own.

```text
In my Monopane project, create a course with the slug "academy-tour", titled
"A tour of this academy". Description: "Ten minutes on how courses, lessons,
quizzes and credentials work here. Finish it to earn your first credential."

Level: beginner. Language: en. Audience: "Anyone new to this academy".
Objectives: "Find your way around a course and its lessons", "Take a quiz and
see how it is marked", "Earn a credential and check one".

If a course with that slug already exists, add only what is missing.

Lesson 1, directly under the course (no module): "Welcome"
- A reading, "How a course is put together", about 2 minutes: explain that the
  site holds courses, a course is a list of lessons, lessons can be grouped
  into modules, and a lesson is a list of activities of three kinds: readings,
  links and quizzes. Say that finishing every activity completes the course
  and earns a credential.
- An external link, "Where the content comes from", to https://monopane.io,
  opening in a new tab.

Then a module, "Proving what you know", with two lessons.

Lesson 2: "Quizzes"
- A reading, "Before you start", about 1 minute: quizzes are marked on
  submission, you see your score and which questions were right but not the
  answers, you pass at 75%, and you can retry.
- A quiz, "Check what you have learned", passing threshold 0.75, with one
  question of each type:
  1. multiple_choice: "What is a lesson made of?" Options: Activities,
     Modules, Courses. Correct: Activities.
  2. multi_select: "Which of these are kinds of activity?" Options: Reading,
     Quiz, Link, Webinar. Correct: Reading, Quiz, Link.
  3. fill_in_blank: "A course is complete when every ___ in it is done. (One
     word.)" Accept: activity, activities.
  4. short_answer: "In a few words: what do you get when you complete a
     course?" Accept answers containing: credential.
  5. matching: "Match each part of a course with what it holds." Pairs: A
     module, Lessons; A lesson, Activities; A quiz, Questions. Distractor:
     Certificates.
  6. ordering: "Put these in the order they happen when you take a course."
     Items, in order: Enroll in the course, Work through its lessons, Get your
     credential.
  7. numeric: "What score do you need to pass this quiz?" Correct: 75, unit %.
  8. fill_in_blank, with a picture: "The courses on this site are kept in the
     service this picture comes from. What is it called? (One word.)" Accept:
     Monopane. Picture: https://monopane.io/share.png, described as "The
     Monopane logo above the words: Educational Agentic Infrastructure. Build
     it yourself or with your agent and make it yours."

Lesson 3: "Your credential"
- A reading, "Credentials and how to check one", about 1 minute: a credential
  is issued when the last activity is done, it has a code, and anyone with the
  code can check it without signing in.

Publish every activity, every lesson, the module, and then the course.

Then translate "academy-tour" into French: the course, the module, and the
lessons "Welcome" and "Quizzes" with every activity in them (the quiz's
questions keep their IDs and their right answers at the same places; a
matching question's pairs and an ordering question's items stay in English).
Leave "Your credential" in English, and publish French.

Then create a second course with the slug "taking-a-path", titled "Taking a
path", with one lesson, "Paths", holding one reading, "Courses in order",
about 2 minutes: a path is a set of courses taken one after another, some
required and some optional; completing every required course completes the
path and earns a certificate; in a path taken in order a course opens when
the required ones before it are completed. Publish it.

Last, create a learning path with the slug "academy-basics", titled "Academy
basics", taken in order, with the courses "academy-tour" and then
"taking-a-path", both required. Publish the path.
```

Nothing appears on the site until it is published, and a lesson inside a module needs the module published too. If the course does not show up, ask Claude to list what is still a draft.
