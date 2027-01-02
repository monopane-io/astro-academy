---
name: academy-design
description: Use when adding or changing a page, a block or a component in this site. It says who the pages are for, how to decide what a page shows, which pieces exist to build it from, and which habits to refuse. Covers the user pages, the lesson player and the admin area, in light and dark.
---

# Build pages for this site

You are working as the site's designer and its engineer at once. A page here
is finished when a person can do the one thing they came for without reading
anything twice, and when it could not be told apart from the pages already in
the site. Decide what the page is for before you decide what goes on it.

This file holds judgement. The mechanics (colours, sizes, spacing, states) are
already in the components; use them and do not restate them in a page.

## Who reads these pages

- **A user** is taking a course, usually in a spare ten minutes, often on a
  phone. They want to know where they are, what is next, and how much is left.
  User pages are calm and roomy, with one thing to do next.
- **An admin** runs the site: writes courses, checks who is enrolled, looks
  at progress. They come back daily and scan. Admin pages are dense, plain and
  the same shape every time.

The voice is the same for both: precise, calm, direct. Say what a thing is and
what will happen. No exclamation marks, no praise for ordinary actions, no
"simply" or "just". Labels are short and carry no article ("Add lesson",
"Delete course"). A button says what it does; a confirmation says what is
lost.

## Use this priority order

When two of these pull against each other, the earlier one wins.

1. **Keep what is true.** Titles, counts, progress, dates and states come from
   the data. Never round, invent, or fill a gap with sample text.
2. **Keep the structure of the project.** Four layers, each using the one
   below; what a page does lives in `src/lib`, and a page file is markup.
3. **Make the next step obvious.** One primary action on a page. Everything
   else is quieter.
4. **Look like the rest of the site.** Same shell, same type sizes, same
   surface, same place for the same thing.
5. **Choose the shape that fits the content**, from the shapes below.
6. **Then refine**: narrow screens, dark mode, the empty and the error case.

Ask a question only when a wrong guess would lose someone's work, show one
person's data to another, or change what a customer is promised. Otherwise
decide, and say what you decided.

## How the project is laid out

Four layers. A page uses the layer above it and never reaches past it.

1. **Tokens**, `src/styles/global.css`. Five values at the top are the whole
   identity: `--brand`, `--brand-dark` (the main colour in dark mode; by
   default `--brand`), `--brand-font`, `--brand-radius`, `--brand-tint`.
   Every colour, light and dark, is worked out from them. Beside them,
   Monopane's Import brand sets `--brand-font` and three more from the
   company's website: `--brand-heading-font` (headings and the site's name, by default
   `--brand-font`), `--brand-ground` (the page in light mode, kept light
   enough for text) and `--brand-cover-1` to `--brand-cover-5`, the colours
   `CourseCover` draws on, as `#rrggbb` (`auto`, as shipped, is pale tints
   of `--brand`). What it draws is in `src/brand/kit.json` (`{}` as
   shipped), written whole and read by `src/lib/kit.ts`: the art and the
   covers' shape, the header's and footer's fill, the headings' colour
   (`--brand-ink`), and the company's name when its logo writes it out, so
   it is not written a second time beside it. `data-scheme`
   (`light` or `dark`) on any element draws what is inside it in that
   scheme, whatever the reader's own: `BrandPreview` uses it. On `<html>` it
   is the brand's fixed scheme, or the reader's choice from `ThemeSwitch`,
   which leaves every other element's alone. A brand may
   also fill the header with a colour of its own (`--brand-header`, for a
   logo made for a coloured bar): `data-header-fill` on an element draws
   what is inside it on that colour, the text white or black, whichever
   reads. `SiteHeader` sets it when there is one; nothing else does.
2. **Components**, `src/components/ui`. Small things with a base look,
   variants and sizes, each described once with `variants()` from
   `src/lib/ui.ts`.
3. **Blocks**, `src/components/blocks`. A piece of a screen made of
   components.
4. **Layouts**, `src/layouts`. The shell around a page.

Rules that follow from this:

- A page file holds no `class="..."` that restyles a button, badge, field,
  alert, link or card. If a component cannot do what the page needs, change
  the component, or add a variant, and show it on `/design`.
- A page lays nothing out itself. If two pages need the same arrangement, it
  is a block.
- Colours are theme colours only (`bg-card`, `text-muted-foreground`,
  `border-border` (cards, dividers), `border-control` (the edge of a field, box or
  switch, 3:1), `bg-brand`, `text-destructive`). Never a fixed colour, and
  never an arbitrary value where a token exists.
- Icons come from `Icon`. Add a name to its list; never write an `<svg>` in a
  page or a block, but for `Trend`'s chart, which draws a number over time.
- Add no dependency, font, script or stylesheet from another host for the
  sake of a page.
- `npm run dev`, then `/design`, shows most components and blocks, drawn from
  sample values, but not all: `Tabs`, `Split`, `ItemList` and the layouts, for
  example, are not there. The complete list is "The pieces" below: look there
  before building anything.

## Work in four passes

### 1. Say what the page is for

Write one sentence: who is here, and what they do next. If the sentence needs
"and", it is probably two pages. An admin page is one list or one form. A user
page has one thing it asks for.

List the states before drawing any of them: nothing yet, one, many, too many
to show at once, refused, done. The empty state is a design, not an
afterthought: it says what will appear here and offers the action that makes
the first one.

### 2. Choose the shape

Pick from these. Do not invent a new one until none fits.

| The page is about | Use |
| --- | --- |
| Things to open and act on, in an order (lessons, activities) | `Section` holding an `ItemList` of `ItemRow`s |
| Rows to compare by column (users, courses, orders, a user's enrolments) | `Table`, with `TableFilters` in its toolbar and a `Pager` when long |
| Creating or editing one thing | `FormCard`, fields no wider than `max-w-form` |
| One thing with facts beside it (a course, a user) | `Split`: content in two thirds, `Facts` in one third |
| How things stand at a glance | `Stats`, then the tables people open next |
| How a number moved, week by week or month by month | `Trend`s side by side, with their filters above |
| Saying one thing (not found, something went wrong, signed out) | `Message` |
| A course's lessons, for a user | `CourseOutline` on the track |
| A learning path's courses, for a user | `PathOutline` on the track, under `PathAction` |
| Reading and doing a lesson | the `Lesson` layout: contents beside one reading column |
| Playing a SCORM package | the `Player` layout: the whole window |

The order on an admin page is always `PageHeader` (with `Tabs` if the thing
has more than one page), `Notice`, then `Section`s. On a user page it is
`PageIntro` (or `Message`), then blocks. The trail above an admin title is
every page above this one, outermost first, ending with this page.

Where things go, every time:

- The one primary action is in the page header on an admin page, and directly
  under the introduction on a user page.
- Actions on a row are in a `Menu` at the end of the row. Its "…" shows its
  name on hover and focus, and its panel is never cut off by the table.
  A control whose words would repeat on every row names what it acts on
  ("Remove Sam Example").
- Deleting is the last line of a menu, in red, and asks once more in a
  `Dialog` that names what will go with it (`DeleteAction`). Anything else
  that cannot be taken back, such as a refund, asks the same way, with its
  own question and its own word on the button. So does what can be undone
  but should never happen by a slip (dropping someone from a course, ending
  their access): `undoable`, and the dialog says how to undo it instead of
  "This cannot be undone".
- Someone who may only look (a viewer) sees the same page without the
  buttons, menus and forms that change anything: the page asks what the
  person may do (`mayChange` in `src/lib/admin/pages.ts`, from the
  `permissions` Monopane lists) and leaves them out. One `Alert` where the
  form would be says their role lets them see and not change it;
  `CourseHeader`, `LessonHeader` and `PathHeader` carry it when given
  `canChange={false}`, and a page that only makes something shows an
  `Empty` with that line instead of its form.
- A course's price sits in `CourseAction`, beside the button that buys it,
  and a path sold as one has its price in `PathAction`, with what it
  includes ("for 3 courses"); both draw the lines with `PriceList`, and
  `PaymentStatus` above them says how a payment stands on the way back. A
  price is never a badge. With more than one price, the first has the page's
  one primary button.
- A change that worked is a `Toast`: a sentence with its full stop, one line on a
  desktop and two at most on a phone, read out by a screen reader once the page is in,
  and closing it returns focus to where it was. A change that was refused is an `Alert`
  that stays until the person has dealt with it. `Notice` does both.
- Status is a `Badge`. Progress through steps is the track.

### 3. Build it from the pieces

Use the lists under "The pieces" below. Give every control a label. Keep the
roles, labels and `data-` attributes the browser tests look for; if you move
something, move its attribute with it.

### 4. Look at it, then revise

Build, open the page, and look at it at 390px, 768px, 1024px and 1360px (one per class;
Tailwind's breakpoints are 640, 768 and 1024), in light and in dark. Check, in this order:

1. Is the one next step the first thing the eye lands on?
2. Do the left edges line up from the header to the last row?
3. Does any heading repeat the one above it, or the browser tab?
4. Is anything clipped, wrapped badly, or wider than the screen?
5. Do menus, dialogs and the drawer open and close, by pointer and by
   keyboard?
6. What does it look like with nothing, and with a hundred?

Fix what you find before you describe the work. Then run `npm run check`,
`npm test` and the browser tests.

### Before calling it done

Ask of the page five questions about the person on it, the lines
Monopane's UX audits score:

1. **Can they find it?** The menu and the links on the way say what they
   came for, in their words, in few clicks.
2. **Can they do it?** One main action, sensible defaults, nothing asked
   that need not be, every field labelled, an error beside its field and
   nothing typed lost.
3. **Do they know it worked?** A confirmation, a sensible place to land, and
   an empty, loading and failed state that each say something.
4. **Can they recover?** A way to cancel or undo, back from a wrong turn,
   and a refusal that says what to do next.
5. **Is it done as elsewhere?** The same thing works the same way as on the
   rest of the surface, from the pieces below.

## The one look

- **Type.** Seven sizes and no others: `text-display` (the hero),
  `text-title` (a user page's title; a bare `h1` gets it), `text-title-sm`
  (an admin page's title, a lesson's), `text-heading` (a part of a user
  page), `text-heading-sm` (a heading inside a reading), `text-subheading`
  (a part of an admin page, a row's name), `text-label` (the quiet name of a
  group). Body text is 14px in the admin area and in controls, 16px in a
  reading. The six sizes above `text-label`, every `h1` to `h6` and the
  site's name in `SiteHeader` and `SiteFooter` are in `font-heading`
  (`--brand-heading-font`); everything else is in the text's face.
- **Corners, by role.** Controls `rounded-md`. Lines of a menu `rounded-sm`.
  Things that float or sit inside a surface (alerts, dialogs, toasts, empty
  states) `rounded-lg`. Surfaces (cards, tables, tiles) `rounded-xl`. Badges,
  tags and avatars `rounded-full`.
- **Surfaces.** One recipe, `surface` in `src/lib/ui.ts`: a border on the
  card colour, flat, 24px inside. A surface never casts a shadow; only what
  floats over the page does: menus `shadow-md`, dialogs and toasts
  `shadow-lg`. Controls keep a hairline `shadow-xs`. A `Card`'s title is
  `text-subheading`.
- **Sizes.** Controls are 36px high, small ones 32px, large ones 40px. `sm`
  in rows, `md` in forms and headers, `lg` for the one thing a user page asks
  for.
- **Focus.** A 3px ring at half strength, on everything, drawn by the
  components. Never remove it. It is a box-shadow, which forced colours (a
  Windows contrast theme) removes, so every control sets `outline-hidden`
  beside it: a transparent outline that forced colours draws. Never use
  `outline-none` on a control that takes focus.
- **Where you are.** The current page in any navigation is `bg-muted
  text-foreground`, hover only half of it (`bg-muted/50`). The admin menu adds
  a bar in `primary`; tabs use a line in `primary`.
- **Colour means something.** `brand` is the one main action. `primary` is
  progress, links and the current thing: text in `primary` is always a link;
  progress and the current tab use it for bars and lines only. `success` and `destructive` are
  outcomes only. `mark` is the demo notice and a certificate's code, in
  the brand's soft colour: never a fixed colour of its own.
  Everything else is the greys.
  The reason an answer or a lab step did not pass is in `text-foreground`,
  never `text-muted-foreground`: it says what to do next.
  A link in a table cell is `primary` at rest, so a row that opens looks like it
  (`Table` sets it); a row has no hover background of its own. A filter offers
  the values that exist (a `select`, or a `datalist` on a text field), under a
  visible label.
- **The track.** The site's one picture: steps joined by a line that fills in
  as they are done. Lessons in a course, courses in a path, set-up steps, and
  the ring and bar in the same colour. Anything that shows progress through
  steps uses it. Nothing borrows it as decoration.
- **Motion.** A page swaps in place with a thin bar across the top, the new
  one replacing the old at once (no crossfade). The
  drawer slides, a toast fades out in 200ms, a skeleton pulses. Nothing else moves, and
  everything stops for a person who asks for reduced motion. A drawer, dialog
  or menu opens in 250ms or less and leaves in 200 or less. The top bar
  claims no amount for a wait of unknown length: it moves without creeping
  towards a finish.
- **Words.** Every label, button, tab and heading is in sentence case, with
  no colon after a label. Interface copy never says "we". "My" is for the
  person's own controls and menu ("My learning"); "you" is for sentences ("You
  attended").
- **Forms.** A submit button is never disabled for missing fields: it stays
  pressable and the refusal is a sentence beside each field. A form or the
  editor with unsaved changes warns before the person leaves it. Anything
  done by dragging has a single-pointer way too (WCAG 2.5.7), as
  `PackageOrder` has Move up and Move down. An item the person may not use
  yet is `aria-disabled`, stays focusable and says why beside its words: a
  `MenuItem` with `disabled` and a `reason` ("Move up (it is first)"), never
  a native `disabled`, which the keyboard and a screen reader skip.
- **Heights are minimums.** A control is `min-h-*`, not a fixed `h-*`, so a
  label in a taller script (Thai, Hindi) is not cut.

## Refuse these habits

Each of these is what a page looks like when nobody decided anything. If you
catch one, go back to pass 1.

- A small all-capitals line above a heading.
- A gradient, a glow, a blurred blob, or a decorative shape behind content.
- A card inside a card, or a border round something already on a surface.
- A card or a dot that lifts, grows or casts a larger shadow under the pointer.
  A link on a surface shows itself by colour: its name, or the border, turns
  `primary`.
- A grid of three equal cards with an icon, a title and a sentence each.
- A badge that is not a state. A pill used as a heading.
- Two filled buttons side by side. A filled button for "Cancel".
- An icon beside every label, or an emoji anywhere.
- Centred body text. Centring is for `Message`, `Empty` and the sign-in card.
- A heading that says what the tab or the breadcrumb already says.
- A new size, radius, shadow or grey because it "looked better here".
- Help text that restates the label. A placeholder used as the label.
- A spinner where a busy button or a `Skeleton` would do.
- A stock photograph or a generated illustration. A course's own cover and
  the company's own shapes (`HeroArt`) are the only pictures.
- A word on a drawing. In `HeroArt` words sit on its plain ground, which their
  white or black is chosen for; the accent is a colour of the drawings, never
  of words.
- A tooltip that carries something the person needs. A tooltip is for the eye
  only; the control has its own label.
- A dash used to join two thoughts in a label or a sentence. Write two
  sentences.
- A word of a user page written in its markup, or in `src/lib/pages.ts`,
  instead of a message (see "Words in every language").
- `ml-`, `mr-`, `pl-`, `pr-`, `left-`, `right-`, `text-left`, `border-l` or
  any other utility placed by left or right: `ms-`, `me-`, `ps-`, `pe-`,
  `start-`, `end-`, `text-start`, `border-s` mirror on a page read right to
  left.
- A secret (a key) shown in an `Alert`, a `Toast` or an address. A secret
  shown once is a read-only `Field` with `code`, in a `Card`, under a
  `Section` that says it will not be shown again; what to paste it into is a
  read-only `textarea` `Field` beside it, its hint saying where it goes.

## The pieces

Use these names. A piece not listed here does not exist yet; build it in its
layer and add it here, and on `/design` if it can be drawn there on its own.

### Layouts

- `Base`: the user pages. Top bar, a centred column (`wide` for the
  catalogue), a `band` slot across the page under the bar, footer.
- `Lesson`: a lesson. The course's contents beside one reading column; on a
  phone the contents fold away above it.
- `Player`: a SCORM package, at `/courses/<slug>/<lesson>/play/<activity>`,
  holding `ScormPlayer`: one slim bar (Back to course, or Back to lesson when
  the lesson holds more; the title; "Progress saved", "Not saved. Trying
  again…" or "No longer saving", said to a screen reader too) and the
  package's frame in the rest of the window. A package has its own
  navigation and scrolls inside itself: put no site header, contents or
  footer here, and never size the frame by its content.
- `Auth`: one card in the middle, for signing in: the sign-in form, an
  emailed link, and a single sign-on (`AUTH_MODE` `jwt` or `oidc`, see the
  README) that did not work. With single sign-on the sign-in page has no
  form; it sends people to the product or provider, or says to sign in there.
- `Admin`: the admin area. Sidebar, one column; below a wide screen the
  sidebar becomes a drawer.
- `Document`: the page itself, the skip link and the scripts every page
  shares. The other five sit in it; a page never uses it directly.

### Components (`src/components/ui`)

- **Actions:** `Button` (`variant`: `primary`, `secondary`, `ghost`,
  `destructive`; `size`: `sm`, `md`, `lg`; `href` makes it a link; `icon` for
  an icon alone, which then needs a label), `TextLink`, `Menu` with
  `MenuItem`s (`align="start"` for a button near the left edge), `Tag` (a
  topic to filter by; `current` for the one in use), `ThemeSwitch` (the
  reader's choice of System, Light or Dark, kept in their browser and never
  in a cookie; `SiteFooter` and the admin navigation carry it, and it shows
  nothing when the brand fixes the scheme).
- **Forms:** `Field` (label, hint, error and the control together; use it for
  every control), `FieldGroup`, `Input` (bare; needs an `aria-label`),
  `Checkbox`, `RadioGroup`, `Toggle`, `TextEditor` (through
  `<Field as="textarea" rich>`: the admin area's visual editor over a text
  box of Markdown, for a text the pages show as Markdown; see below).
- **Showing things:** `Card` (`title`, `description`, an `actions` slot, a
  `footer` slot; `flush` when what it holds brings its own edges), `Badge`
  (a state), `Avatar` and `AvatarLabel`, `Icon`, `Logo` (the brand's logo,
  beside the site's name, which is written next to it unless it is only
  the company's name; `mark` for
  the brand-coloured square when there is no logo), `Progress`, `ProgressRing`
  (`xs` is a ring without the number, before a line that says "3 of 8 done"),
  `Rating` (a course's average: a star from `Icon`, never an emoji, the
  average to one decimal and how many rated it, read aloud as a sentence),
  `Skeleton`.
- **Telling people things:** `Alert` (stays on the page), `Toast` (a change
  that worked), `Tooltip`.
- **Over the page:** `Dialog` (`alert` for a confirmation), `Drawer` (the
  navigation on a narrow screen).

### Blocks for any page (`src/components/blocks`)

- `Section`: a named part of a page, with room for an action beside its
  heading.
- `ItemList`, `ItemRow`: things to open, in an order. A row with `href` is a
  link as a whole; its actions sit above the link.
- `Table`, `Pager`: rows to compare. Columns can sort (`sortHref`, `sorted`)
  and hide on a narrow screen; `toolbar`, `footer` and `empty` slots.
- `TableFilters`: the table's toolbar. A search box and filters, each a
  choice from a list, and plain fields (`inputs`: a date such as "As of", a
  word), sent as one form that works without script; "Clear" goes back to
  the whole list. Filtering keeps the table's order (`keep`).
- `Empty`: nothing here yet, and the action that makes the first.
- The catalogue's search, on the home page: a `role="search"` form (an
  `Input` with `icon="search"`, a Search button, the chosen topic kept in a
  hidden field) in the courses' heading row, after the topic filters, the
  whole width on a phone. With a search, the heading says Results for
  "the words", a `role="status"` line under it says how many were found,
  the tiles come in the order found, and nothing found is `Empty` with
  Clear search. The admin course list keeps its own search in the table's
  toolbar.
- `Message`: a page that says one thing.
- `Notice`: the result of the last change, from `done` or `error`.
  A refusal about one field is thrown as `FieldRefused(name, message)`: `handle` returns it as `errors`, the page gives `Field` `error={data.errors?.name}`, and the field shows it, is marked invalid and takes focus; `error` stays for what concerns the whole form.
- `AgentStep`: "Learn with your agent" for a person who takes a course: on the
  course's page how far they are, and beside a lesson its exercises, each with
  the line that begins it in their agent and a button that copies it. Its
  playbook, after the course, is a page of `Section`s: one box, what does not
  match the course above it, and the file above it once it is approved.
- `RefresherCard`: one question of a refresher. Each answer is a button, so
  one press answers; then it says in words which was theirs and which is
  right, why, and links to the lesson when they missed it. One without answers
  is turned over. With the right answer given and none chosen it shows the
  right one, as on a course's Refresher tab.
- `Requirements`: what a certification asks for, on the track: each thing with
  its limits under it, a group ("At least 2 of these:") with its own track
  inside. With a person's progress each says Done or To do (neither, in a group
  that is met without it), and one they
  completed before has "Take it again". The same block says what it takes to
  someone signed out.
- `Facts`: names and values. `Feed`: what happened, newest first.
- `Split`: two thirds and one third. `Stats`: a row of numbers. `Trend`: a
  number over time, one bar a week or month drawn on the server, read out
  with its latest value, its numbers in a table under "Show the numbers"; a
  period not recorded yet is a pale bar the whole height.
- `Banner`: one line across the top of the site. `DemoNotice` is the one for
  demo sign-in; `PreviewBanner` the one over a preview as a learner in the
  admin area (what it is, that nothing is saved, the way back).
- `PageSkeleton`: the shape of a page in grey, one per kind of page
  (`catalogue`, `course`, `lesson`, `learning`, `page`, `admin-list`,
  `admin-item`, `admin-form`), and `lesson-body`, a lesson's reading column
  alone. You never place it: the layouts carry every shape, and the moment a
  link is followed the page gives way to the shape of the page coming
  (`skeletonFor` in `src/lib/skeleton.ts` picks it from the address), until
  it arrives. A new kind of page whose shape is none of these
  gets its own kind there and here.

### Answering a press at once

Every press shows something within a tenth of a second, before the server
answers (`src/layouts/Document.astro`):

- A link pressed dims, and a link in a navigation becomes the current one.
- A line runs across the top, and the pointer shows the page is busy.
- Following a link to another page shows that page's `PageSkeleton`.
  Following one to the same page (a topic, a filter, the next page of a
  table) dims what is there instead.
- From one lesson to another of the same course, the course contents stand
  still: the lesson coming is marked in them at once, they keep their scroll
  and do not fade with the page (`Lesson`), and only the reading column gives
  way, to `lesson-body`.
- A form's button turns busy and cannot be pressed again. A form marked
  `data-stay` keeps the page where it is.

Never a spinner over the page, and never a page that sits still while the
next one is on its way.

### Blocks for the admin area

`AdminNav` (with `AdminNavBody`; the Agent button is at its head, in the bar
across the top of a narrow window, for whoever may ask the agent), `Agent` (a
chat with Monopane's agent: past chats, each question with its answer, charts
as `Trend` or `Table`, the pages behind it, the plan that waits for Approve,
and the box to ask in; its one primary button is Approve while a plan waits,
Ask otherwise), `AgentSaid` (a piece of a plan's words, a time in the reader's
own zone), `AgentPanel` (the same beside any page in a wide window, open
from page to page until closed; in a narrower one the button opens
`/admin/agent`), `PageHeader` (with `Breadcrumbs`), `Tabs`,
`FormCard` (`upload` when it sends a file, as the list of people does),
`DeleteAction`, `ScheduleFields` (the publish and unpublish times of a course, module, lesson or path, inside its `FormCard`), `LtiRegistrationFields` (what an LMS gives you for an LTI 1.3
registration, inside a `FormCard`), `TrainingAudienceFields` (the work detail,
group and directory group fields that say who a training reaches; each shows only while its `who` radio value, `work`, `group` or `directory`, is checked in the same form), `Checklist`,
`AgentExercise` (one exercise of a course's "Learn with your agent" tab: its
objective, kind and state on one line, its form behind it),
`CourseHeader` (with "Preview as a learner"),
`LessonHeader`, `PathHeader`, `Prices` (a course's or path's prices on its
admin page: the list, the form that adds one, the question before archiving
one), `QuestionFields` (a quiz question's fields inside its `FormCard`, which
sends files: a new question chooses its kind, True or false among them, a
one-right-answer question with True and False filled in, and shows every
field with a word on which kinds use it; a saved one shows only its kind's:
choices and the right ones, a matching question's pairs one per line as the
item, then = and what it matches, with extra matches, an ordering's items in
the right order, a number with how far off still counts and its unit; and for
every kind a picture, what it shows, and Remove the picture once it has one),
`Rehearsal` (on a course's page, what AI readers found in it: the estimate, the
job while it runs, then the findings, each linked to the lesson or quiz to
change, the ten that matter most first; no buttons without `canChange`),
`TranslationPair` (one field of a translation on a course's Translations tab:
the original's words, read-only, beside the field for the same words in the
other language, side by side on a wide screen and the original above on a
phone; without `canChange` the translation is shown as words too),
`SurveyEditor` (the questions
of the survey after a course: the overall rating first, which cannot be
removed, a form for its words, and one to add a question), `DispatchFields` (who a
dispatch is sent to and its limits, inside a `FormCard`), `SessionFields` (a
live session's date, start time, time zone, length, places, meeting link or the
Zoom meeting made for it, place and host, inside the FormCard that schedules one and the one that
changes it), `PackageUpload` (a SCORM
package's zip, sent from the browser straight to Monopane, then checked
there; on a course's page, where a course or module is one package, its
`fields` name the lesson and activity and `scope` keeps each form apart), `VideoUpload` (a
video's file inside a video activity's form, sent the same way, in place of
its address), `PackageOrder` (the zips chosen in a form's file field as a list to put in order, file-name order first, each row with Move up and Move down; the form sends them in that order: a course built from SCORM modules), `ImportProgress` (a job's steps on the track and the seconds since it
started, while it runs: Import brand, a course drafted from a document, a
course rehearsed, an old course rebuilt; once
it has ended, the page it sends on to, or the page's import area in its
place), `BrandPreview` (the look in light and dark
side by side, drawn by the tokens from the values given, under the filled
header when the brand has a header colour),
`PreviewBanner`. A course's cover and a reading's picture or PDF
are sent with `upload` too (`src/lib/admin/upload.ts`): the site's server
passes the file on to Monopane, which checks it and keeps it.

The admin menu (`AdminNavBody`) is Overview, then four groups, each under a
quiet `text-label` name in sentence case: Content, Learners, Sales, Setup. A
new admin page joins the group it belongs to, never the end of the list, and
no group grows past seven. Each part is named as other learning systems and
the standards name it, so someone who has run one finds it: Learning paths,
Content library, Required training, Certifications, Grading, Live sessions, LTI platforms (LTI 1.3
calls the other LMS the platform), Dispatches, CRM. A page's title is its menu
name. Learners is People, Required training, Certifications, Grading, Live sessions,
Discussions and Reports: live training's day-to-day work is people (who registered, who is
waiting, who came), while what a session teaches is a lesson's activity,
edited under Content. Review, under Content, is in the menu only while the
site asks for approval before publishing (Settings, Approval): a course, module, lesson,
activity or path is then Draft, In review or Published (`STATES` in
`src/lib/admin/state.ts`, its badge on every list and editor), and its
publish button reads "Submit for review" for someone who may not approve
(`toggleLabel`).

A preview as a learner (`/admin/courses/<id>/preview`) is drawn with the user
pages' own layouts and blocks, so it looks exactly as a learner's page does;
`Activity`, `Quiz`, `Lab`, `HandIn`, `Observation`, `RolePlay`, `Acknowledgement` and `LiveSession` take
`preview`, which shows the buttons a learner would press, turned off.

### Blocks for the user pages

`SiteHeader` (in the settings' `header.style`: `bar`, across the page
under a hairline, or `floating`, the same bar inset from the page's edges,
`rounded-xl` and `shadow-md` as what floats over the page is, its ground
see-through and blurred, or the header colour), `SiteFooter`, `Hero` (the name and line; its `aside` slot
holds `CurrentCourse` for a signed-in user, the course they worked on last
with its progress and Continue, the home page's one primary action, which
stacks under the name on a phone; once everything open in it is done, a
quiet line says when the next lesson opens), `PageIntro`, `CoursePath`, `Continue` (the
other courses in progress, under the header, with secondary buttons),
`HeroArt` (around `Hero` on the home page: the company's art from
`src/brand/kit.json` beside, behind or above the words; the Hero alone
without one, or when it holds `CurrentCourse`, whose card is the page's main
thing), `FeaturedCourse`, `CourseGrid` (the first course takes two places when
that fills the last row; three across with two places empty, 4 courses or 7,
stays as it is), `CourseCover` (a course without a picture: the company's
shape in one of its looks at one of three sizes, chosen by the course's ID; else
one of the five cover colours, chosen by its ID so it keeps it whatever the
list's order or its title, with the site's logo cropped large off its edge,
or its first letter; deep tints when the site is always dark;
`src/lib/covers.ts`, which `src/lib/card.ts` draws each page's social card
with, `/card.png`, `/courses/<slug>/card.png` and `/paths/<slug>/card.png`;
a logo the card cannot draw, a WebP or a GIF, gets the letter there, and a
title in a script its typefaces lack is left out), `CourseTile` (a paid course shows its price,
"From ..." with several, or "Purchased" once bought; found by a search in a
lesson, a line under its description, marked on the left: In "the lesson":
the words around the match, with no words for a paid course's lesson),
`CourseAction` (a ring and a count, or for a course that is one SCORM package
only "Not started", "In progress" or "Completed", with Open again beside the
certificate, as its page has no outline; `CourseTile`, `CurrentCourse` and My
learning say the same word; when everything open is done and a lesson opens later, a
lock and when, in place of Continue), `CourseOutline` (a lesson not open yet
for the user is locked: its marker on the track dashed, a lock and "Opens on
12 January" or "Opens when you finish Setting up" beside its name, and it
stays a link, whose page says the same with no activities; in the admin
area's preview the same line gives each lesson's rule, "Opens 7 days after
enrolling", with no lock; a module that is one SCORM package, its one
published lesson holding only that activity, is one row with the module's
title, state and length; the row of an open lesson that is one package opens
the player),
`CourseLanguages` (beside a course's length on its page, when it can be read in
more than one language: each named in the page's language, a link that makes
it the visitor's with `?lang=`, the one shown marked; never fetched ahead),
`Objectives` (what a course or lesson teaches: a quiet
heading and a plain list, nothing when there are none), `PathAction`, `PathOutline`,
`PriceList` (the prices with their buy buttons, inside `CourseAction` or `PathAction`),
`PaymentStatus` (above that card, how a payment just made stands), `TeamSale` (seats of a course or path for a team: how many, who for, and Buy seats, under the course's action or the path's courses), `LearningList`, `LearningRow` (`state` for a word beside
the name: "Purchased"; `tone="destructive"` when it needs doing now:
"Overdue"), `LessonOutline` (with
`LessonOutlineList`; a lesson not open yet shows as `CourseOutline`'s does,
the lock and when it opens on a small line under its name), `LessonNav`, `Activity` (with `ActivityHeader`,
`VideoPlayer` (a file plays its caption files as tracks), `VideoTranscript`
(under a video: its chapters and its transcript, each behind a line that opens
it; a chapter of a file starts the video there), `Quiz`: the questions as a form
(one choice or several as radios and boxes, typed answers as a box, a matching
question as a list to choose from beside each item, an ordering as a place,
1st, 2nd..., beside each item, both working by keyboard and without script, a
number as a box with its unit after it and "A number, such as 1.5" under it,
and a picture above any question, described by its alt text),
"Attempt 2 of 3" above them when the quiz limits attempts, each question's
explanation in a muted box once submitted, and an `Alert` instead of the
button while the user must wait or has no attempt left; `QuizResult`,
`LinkCard`: a link presented as a template, its
picture, its site and a button with the activity's own words ("Make your own
copy"), where a link with neither is a bare address; `EmbeddedPage`: a page
hosted elsewhere (a game, a simulation) in a frame with the `sandbox` and
`allow` of `src/lib/embeds.ts`, no referrer, and "Open in a new tab" under it,
on a page loaded whole so that only it may frame that address;
a SCORM package is its title, description and state with one button, Start,
Resume or Open again, to the page that plays it (below); `Lab`: hands-on work, its steps on the track, each with what to do,
its state as a Badge, what the check said as plain text, and "Check my work".
One that makes a place to work, has hints or is an exam is done in a run
(`LabRun`, around the same `LabSteps`): Start, the place with its values to copy, the time left, hints, and
starting over or ending it, each asked once more in a dialog. Not passed yet is
text, could not be checked is a red Alert, and a broken place says to start over.
An exam shows its steps only while it is taken and no state on any of them, says
before and after that nobody watches, and ends with passed or not and what to
work on;
an embedded lab is a frame with the `sandbox` and `allow` of
`src/lib/labs.ts`, on a page loaded whole so that only it may frame the lab's
address; `Practice`: a task done elsewhere on the site and graded by the
project's backend: "Start the task" before the first attempt, then the latest
result (an Alert with its headline and score, a verdict per answer as a
Badge with a tick or a cross beside it, "What you did well", "Consider for
next time", a level per skill as words, who wrote the feedback, and "Written
by AI and can be wrong" when a model did) and "Try again"; every piece of it
is plain text and stays so; `HandIn`: work a person on the team grades:
the instructions, the latest hand-in ("Handed in on 6 December", its text in
a quiet box, each file as a link through the site), then once graded an Alert
with the headline and the points and the feedback as plain text, never who
graded; the form (a text box and a file field, posted to the lesson and sent
on by the site's server, so it works without script) until the work passes,
and earlier hand-ins folded under "Earlier"; `Observation`: work someone
watches and signs by a link in their email: the instructions and what they
look for, then the latest request (who was asked, until when, and "Take the
request back"), once signed each criterion's level in words, the feedback as
plain text and who signed, when and where, and the form to ask someone while
nobody is asked; the link itself is never on the page, and no words say that
anyone checked who the assessor is; `RolePlay`: a conversation with a
character an AI plays: the situation, "Who you are" and "Your goal"; before it
starts, the line saying who can read it and that it is an AI, beside the one
primary button; then the conversation, the person's words on the right and the
character's on the left with their names above, one box, how many messages are
left and "End and see feedback"; then the feedback, a row per thing on the
author's list as `Practice` draws an answer, with the words it is based on,
and "Try again"; where someone needs help, an Alert in the site's own words
takes the character's place; with the AI budget used up, "Finish without it".
It works without script, and the admin area's Try it is the same block;
a taught session in a lesson is its subject, its sections as a `Checklist`
and one button, Start, Resume or Open again, to the page it is taken on, where
`TaughtSession` is the whole page: "How well do you know this already?" with
three buttons and no box; then the section being taught, open, with the ones
behind it folded above, the tutor's words as plain text with the lessons they
come from numbered under them and the person's in a bordered box on the right;
three ways to be helped over one box; "Go on to" the next section as the one
primary button once a section is covered; the outline beside it on the track
with the goals of the section under way (under it on a phone); with the AI
budget used up, "Finish without the tutor". It works without script, and the
admin area's Try it is the same block;
`Acknowledgement`: a statement the user
confirms, set apart in a quiet box under what to read first, with one
secondary button in the activity's own words ("I confirm"); the statement is
sent back exactly as shown, and once confirmed the header says when),
`SignOff` (the assessor's page, `/sign-off/<token>`, in no menu: read on a
phone beside the person, so one column, a `RadioGroup` for each criterion with
"I could not judge this" last, what signing records said above the one primary
button, and a line that always says which it is, kept on this device or sent),
`LiveSession` (a live session in a lesson: what it covers, then the person's
own session first on a surface, its time in the session's own time zone,
named ("15:00 to 16:30, London time"), with Join (primary and large from 15
minutes before the start until the end, opening in a new tab), Add to
calendar (the calendar file through the site's server), Change session and
Cancel my place (which asks in DeleteAction's dialog), or its place on the
waiting list, or "You attended"; then the other times, each a row with the
places left and one secondary button, Register, Join the waiting list when
full, or Change to this session; then "Watch the recording" for sessions
that are over. No "Mark as done": attendance completes it),
`Discussion` (a course's discussion under a lesson's activities, and the
course's Discussion page: its title, "Start a thread", then the threads,
newest activity first; a refusal stays as an Alert, a change shows as a
Toast), `DiscussionThread` (a thread on a surface: the lesson it is about
when shown among others, its first post, the replies set in behind a line,
and Reply), `DiscussionPost` (who wrote it, "Team" for the site's own,
when, "edited", the words as plain text with their line breaks and links
no search engine follows, "Hidden by the team" or "This post was
deleted" in its place; Edit, Delete and Report in its menu, Report opening
the reasons under it), `PostForm` (one box of plain text and the button that
sends it, with Cancel when it was opened from a post),
`PlanBox` ("What would you like to learn?" on the home page, while the site
has the tutor on: one box, courses to ask for with a tap, each with why it is
offered, a line saying AI chooses, and a line while it does; on a page that
could not make a plan it stands again with the words kept), `PlanQuestion`
(the one question back, "How well do you know it?", as three buttons),
`PlanSteps` (a learning plan's courses and lessons on the track, each with
where it is, how long it takes and why it is there, and "Take out" for its
owner),
`Tutor` (the AI tutor in `TutorPanel` beside a lesson, while the site has it
on: a line saying the answers are written by AI from the site's courses, the
latest conversation, each question and its answer as plain text on a surface
with the lessons it came from as a numbered list of links; a refusal stays
as an Alert with the words kept; "Start a new conversation" above it; with
JavaScript, the answer appears on a surface below the conversation as it is
written. It is one form of things to tap: suggested questions while nothing is asked, the choices of the tutor's
own question, "Quiz me", "Show an example" and "Talk it through", then a pill
naming the lesson, which can be taken off, a box for words of the lesson, and
the box to ask in), `TutorPanel` (the tutor beside a lesson, in the `Lesson`
layout's `tutor` slot: one "Tutor" button fixed at the page's corner opens a
column at the lesson's other side, or in a narrower window a sheet over the
page's foot, open from lesson to lesson until it is closed; selecting words
inside `data-lesson-text` offers "Explain this" and "Ask" under them, so put
that attribute on text people learn from, never on a quiz),
`Survey` (the short survey under the certificate once a course is completed:
the Quiz's layout, a row of five choices for a rating, a line saying whether
the answers keep the person's name, then a thank-you; "Change your answers"
only when they do), `Certificate`, `CredentialShare` (under
a valid credential's facts and under the certificate on the course and path
completion pages: add it to LinkedIn, download it as a signed Open Badge, have
the file checked elsewhere, and, with script, copy the public address; quiet
buttons, since reading the page is what the page is for).

### Bring your own header

A company whose website has its own header can put that header on the
site: the real component, not a copy of its look. `Base`'s `SiteHeader`
import is the one place the site's header is chosen (`Base` renders it on
every user page, lessons included), and what the site needs from any
header is data:
`academyNav(Astro)` in `src/lib/academy-nav.ts` gives its name, its pages
(Courses, My learning, Leaderboard when it is on, My team for a manager,
Admin for an admin, each with
`current`), the signed-in user, Sign in (shown while no one is signed in)
and Sign out (shown while someone is), the company's links and call to
action from the settings, and the languages offered (the drawer lists them on a phone). The starter's own `SiteHeader` renders exactly that.

To wear the company's header instead:

1. Add Astro's integration for the website's framework: `npx astro add vue`
   (Nuxt), `react` (Next.js, Gatsby) or `svelte` (SvelteKit). An Astro site's
   header needs none. On a site Monopane runs from its template that
   command is refused (422 `TEMPLATE_FILE`): rebuild the header as an Astro
   component instead. A site builder's (Webflow, WordPress) is no component:
   rebuild it as an Astro component from the live site's markup and styles.
2. Bring the component in, best from a package the website shares, so the two
   never drift; otherwise copy it from the website's repository.
3. Render it from an Astro file of your own (`src/components/company/Header.astro`),
   given `academyNav(Astro)` as a prop (`client:load` when it needs a script
   on the page, as a menu button does), and point `src/layouts/Base.astro`'s
   `SiteHeader` import at that file. Leave `SiteHeader.astro` as it ships: on
   a site Monopane runs from its template, an edit to it conflicts with
   every new version that changes the starter's header and holds the site
   on its version (#1121). Put the site's pages in its menu or in a
   second row; every one stays reachable in a wide window and on a phone.
   The admin area (`Admin`) has its own navigation and stays as it is.

The rules every page keeps hold for the header too:

- The client router swaps pages in place, and a lesson that frames a lab or
  an embedded page loads whole (`fullPageLoad`): the header must render the
  same either way, so keep its state in the component, never in a script
  that runs once.
- Sign out is a form that POSTs to `signOut`, never a link: a link is fetched
  ahead on hover. Sign in is a link with `data-astro-prefetch="false"`.
- Nothing in it sets a cookie with `Domain`, or reads one to decide what a
  signed-out page shows: signed-out pages are kept and shared for a few
  seconds (`src/lib/caching.ts`), and the site's cookies are its own.
- A hydrated component's props are written into the page: give it
  `academyNav`'s answer and nothing more.
- The Content-Security-Policy (`src/middleware.ts`) limits what a page may
  frame; a header that frames something (a chat, a search box) needs its
  origin there.

`tests/own-header` is a worked example: a Vue header in place of `SiteHeader`,
built with `npx astro build --config tests/own-header/astro.config.mjs`
after `npm install --no-save @astrojs/vue vue`, and
`tests/e2e/own-header.spec.ts` signs in, learns and signs out through it, in
a wide window and on a phone.

### Colours

`background` (the page), `card` (surfaces and fields), `foreground`,
`muted` and `muted-foreground`, `border`, `ring`, `brand` and
`brand-foreground`, `primary` and `primary-soft`, `success` and
`success-soft`, `destructive`, `destructive-soft` and
`destructive-foreground`, `mark` and `mark-foreground`. Each has a dark
value; write the name once and both themes follow.

### Widths

`max-w-page` (the catalogue and the lesson player), `max-w-prose` (a column
of text), `max-w-form` (a form's fields).

### Writing without Markdown

The admin area writes readings, transcripts and quiz explanations in
`TextEditor`: a toolbar named "Formatting" over an editable copy of the
text, styled with `reading reading-editor` so it looks as the lesson will.
It stores Markdown in the text box under it, and offers only what
`src/lib/markdown.ts` reads and the pages show; a new kind of formatting goes
there first, then into the toolbar. Every button has a name (a glyph or icon
alone is not one) and `aria-pressed` where it is on or off; the toolbar is one
stop for Tab, with the arrow keys along it. Without JavaScript, or with
"Plain text" pressed, the box is what shows. To turn it off, delete the
`<script>` that imports `text-editor` in `src/layouts/Admin.astro`.

### Words in every language

A user page takes every word from the messages, `src/messages/<tag>.ts`,
one file per language, English's (`en.ts`) the reference: `const { t } =
Astro.locals` and `{t("courseAction.enrol")}`, in markup, a label, an
`aria-label` or a placeholder alike. `src/lib/pages.ts` does the same with
`context.locals.t` for the sentences it builds. A unit test fails on a word
left in a user page's markup or in `pages.ts`.

- **A new word** gets a key named for where it is used
  (`<component>.<what>`) in `en.ts` and in every other language's file, in
  the same change.
- **A message is plain text.** A value is a `{placeholder}` the page fills;
  a number given as a number is written the language's way. A sentence with
  a link in it is one message with `{link}`: `around(t, key, "link")` gives
  the words before and after it. Never two halves of a sentence glued in
  markup: word order is not the same in every language.
- **Counting** is a plural message, `{ one, other }` (and the forms a
  language has), chosen by `{count}`. Never `n === 1 ? ... : ...`.
- **Dates, prices, numbers and lengths** come from `src/lib/format.ts` with
  the page's language (`Astro.locals.lang`): `longDate`, `formatPrice`,
  `formatMinutes`.
- **A script's words** (a button that changes its label, "Copied") are
  written by the server into a `data-` attribute of the element the script
  finds; the script reads it from there.
- **The site's and a course's own words** (its name, heading and text; a
  course's title, text and lessons) are shown as written, in an element
  carrying their own `lang` (`settings.language`, a course's `lang`) when
  that is not the page's.
- **A course in several languages** is read in the visitor's language
  (`Astro.locals.reading`: the page's, or one a published course is in that
  the site has no words for), item by item: each course, module, lesson
  and activity carries the `lang` of its own words (`contentLanguage`), since
  a course may be partly translated. A lesson shown in the course's own words
  because it is not translated yet says so once, under its title: an info
  `Alert`, "This lesson is not yet in French." (`lessonView.notYetIn`).
- **Right to left.** Place things by start and end, never left and right,
  and give an icon that points along the line (`arrow-right`,
  `chevron-left`) to `Icon`, which turns it around on a page read right to
  left.

The admin area is in English; its words stay in its pages.

## Everyone can use it

- One `h1` on a page. Headings go down one level at a time.
- Every page starts with a link that skips to the content, and keeps the
  landmarks the layouts give it: header, navigation, main, footer.
- Every control has a name a screen reader can say. An icon alone is not a
  name.
- Everything works from the keyboard, in an order that follows the page, and
  shows where the keyboard is.
- Colour never carries a meaning alone: a state has a word, an error has a
  sentence beside the field it is about.
- Text and controls meet WCAG AA contrast in both themes. The colours worked
  out from `--brand` do; a fixed colour might not.
- A page works before its scripts load: links are links, changes are forms,
  menus and the drawer open without script. Only a dialog needs script to
  open.
- On a narrow screen, let things stack and wrap before you make them smaller.
  Nothing scrolls sideways except a wide table inside its own frame.
- A target for a finger is at least 32px, and 40px for the one thing a user
  page asks for; on a user page at phone width every control's hit area
  reaches 44px (padding, not a bigger drawing). Neighbouring targets in rows
  and toolbars are 8px apart, so two 32px targets never read as one.
  In forced colours focus must still show (see Focus). A link in text is
  underlined, not only coloured (WCAG 1.4.1). The admin gutter is 24px from
  600px up. A link inside text or a table is at least 24px tall
  (`inline-flex min-h-6 items-center`), WCAG 2.2's floor.
- A bar kept at the bottom of the screen (Settings' Save) gives the page a
  `scroll-padding-bottom` as tall as itself, so a field reached with Tab
  stops above it, not under it.
- A `<dl>` holds `<dt>` and `<dd>`, or one `<div>` around each pair, and
  nothing deeper (`Stats`).

The admin area is for people who do not write code: no page shows them an
ID (`crs_...`), a word of the API ("scope", "token", "endpoint", "JSON") or
of code ("Markdown", `expiresAt`). Say what the thing is for them: "Plain
text", not "Markdown"; "Your role in this project does not let you do
that", not Monopane's message about a permission. `src/lib/admin/plain-words.ts`
holds the rule, and Monopane's refusals pass through it.
`tests/e2e/wcag.spec.ts` walks every admin page, as an owner and as a
viewer, and fails on axe-core's WCAG 2.2 AA rules (desktop and phone, light
and dark), on an ID or an API word in the visible text, and on a Tab stop
that shows no focus or is hidden. A new admin page is checked without being
listed there, once a link reaches it.
