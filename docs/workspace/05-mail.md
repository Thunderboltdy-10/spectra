# 05 · Mail

## What the person sees

**Mail** shows every connected inbox in one place, with a colour stripe per account. Reading uses the mail provider
(Outlook, Gmail); Spectra is not a mail server. It keeps the words of received email (Kept email, below) so the AI
can find and answer it, but pictures, files and the page itself come from the provider. Writing is different: an email is
written as an **Email**, an artifact with Spectra's editor, so the AI can help, attachments can come straight from the
Library, and it can be scheduled ("Send tomorrow at 8:00"). Emails never appear in the Library and never count as
artifacts. Sent ones disappear from Spectra 30 days after sending; they stay in the account's own Sent folder.

## The page (`/mail`)

- **Sidebar** (folds to a rail of icons; remembered per device)
  - At the top, the **account menu**: "All accounts" or one account, with each account's unread count, plus Add
    Outlook, Add Gmail, Mail settings and Manage accounts. The choice is remembered.
  - **One set of folders for every provider**: Inbox, Starred, Drafts, Scheduled, Sent, Archive, Junk, Trash. Gmail's
    labels and Outlook's folders map onto them (Gmail's All mail is Archive; Outlook's flag is Starred), so Gmail and
    Outlook look the same, alone or together. In All accounts a folder lists every account's mail in one list, each
    row marked with its account's colour.
  - A folder no chosen account can read (a Gmail account with send-only permission) is greyed out, with the reason on
    hover; in All accounts it stays on while another account can read it.
  - Below, the chosen account's own **Labels** (Gmail) or **Folders** (Outlook), folded by default.
  - Spectra's own drafts, scheduled emails and "Sent from Spectra" (30 days) sit in Drafts, Scheduled and Sent,
    under "Written in Spectra".
- **On a phone** one column shows at a time: the list, then the email over it with Back. The folders and accounts rise as
  a sheet from their tab on the bar.
- **Filter chips** over the list: Unread, Starred, Has files, From school (the school's email domains), From people
  (not newsletters or automated mail, by the provider's own categories and list headers), and **Needs you** when
  Spectra sorts this inbox.
- **Search**: the provider's own search, across the accounts shown, labelled by account.
- **List**: avatar, sender, subject, snippet, time, account mark, attachment, star and unread marks, grouped by day;
  hover actions (archive, delete, star, read); the avatar ticks for multi-select with a bulk bar. Keys: j/k, e, #, s,
  u, Esc. Paged from the provider.
- **Reply ready**: an email Spectra wrote an answer for says so in the list and in the reader. Opening it makes a draft to read,
  change and send; the cross puts it away.
- **Reader**: on the page's own background (the email takes the theme's ink unless it paints itself), with a toolbar
  (Reply, Reply all, Forward, Archive, Delete, Move to, Star, and More: Mark unread, Junk, Make a task, Add to
  calendar, Ask Spectra, Print, Open in Gmail/Outlook), the full header (From, Replies to, To, Copy, Hidden copy,
  date, account), the rest of the conversation, and attachment cards (open, download, download all, Add to Library).
  Open shows PDFs, pictures, sound, video and plain text in a new tab; a web page, an SVG or an unknown kind is saved
  instead, because a page opened here would run as the reader (`files/open-outside-file.ts`).
  Remote images are blocked until "Show images". A link whose text shows a different address from where it goes is
  marked.
- **Compose** opens an Email artifact in the side panel, or full page: From (account), To, Cc, Bcc, Subject, the
  body in Spectra's editor, attachments, and **Send** or **Schedule**.

### What the reader's actions do

| Action | Result | What Spectra keeps |
| --- | --- | --- |
| Reply, Reply all, Forward | A new Email draft with the quote, threaded with the original | The draft (with the quote the person chose to keep) |
| Archive, Delete, Mark unread | Done at the provider (Delete moves it to the account's trash) | Nothing |
| Make a task | A Spectra task: the subject as title, the sender, and a link back to the email | The task, never the email's text |
| Add to calendar | An event in the default calendar, with the date and time found in the email (read in the browser; by the AI only when the person allows AI on mail) and a link back | The event |
| Save attachment | The placement footer; the file comes in as a copy | The artifact |
| Save to Library | The placement footer; a Document copy of the email (sender, date, subject, body) | The artifact |
| Ask Spectra | The island opens with the email attached to the conversation | The conversation; the email's text stays in the run's record only as long as run traces are kept (7 days, 06) |

## Rollout

| Stage | Outlook (Microsoft) | Gmail |
| --- | --- | --- |
| First | Read, search, archive, delete; write, send, schedule; reply in threads | Write, send and schedule new emails (send-only permission); no inbox |
| Stage B (03) | | Read, search, star, move, archive, delete, reply (the `gmail.modify` scope, `SPECTRA_GMAIL_READ`) |

The code for Stage B is in: with `SPECTRA_GMAIL_READ=1`, connecting Gmail with Mail ticked asks for
reading too. The variable also takes a list of sign-in emails, so chosen people read their Gmail in production while
Google's verification is under way; it stays 0 for everyone else. A Gmail that only sends appears in Mail as "Sending
only": with a Reconnect line where signing in again would bring its inbox, and otherwise with a line saying Google's
approval is what it waits for (`/api/spectra/mail/offers`). An Outlook account made with a Gmail address has an empty
inbox of its own; Mail says where those emails are and offers another Outlook account.

## The Email artifact

- An artifact of a new kind, `email` (on screen, "Email"), made of an **envelope** (the sending account, To, Cc, Bcc,
  subject, the email it replies to, the time to send, its state) and a **body** (a document, using the same editor,
  collaboration and AI tools as documents) plus **attachments** (files, or artifacts sent as PDF, Word or a link).
- It has no place in the Library: no node, not counted, not in Recent, not in search results for artifacts (Mail's
  search finds it).
- States: **Draft** → **Scheduled** → **Sending** → **Sent**, or **Couldn't send**.
- Drafts stay until deleted. Drafts untouched for 30 days are offered for clean-up once a month ("4 old drafts ·
  Review").
- Sent emails are removed from Spectra 30 days after sending. "Save to Library" before then keeps a Document copy.
- Drafts made in Outlook or Gmail stay there: they appear in that account's Drafts folder (live), with "Open in
  Outlook". Spectra's drafts are not copied to the provider's Drafts folder; a draft belongs to Spectra until it is
  sent (02).
- "Email it" on any artifact (01) starts an Email with that artifact attached.

## Sending and scheduling

1. **Send** puts the email in Sending with a 10-second Undo in the toast.
2. **Schedule** offers Tomorrow at 8:00, Monday at 8:00 and a time picker, in the person's time zone; the email moves
   to Scheduled.
3. At the time, Convex's scheduler runs the send: it renders the body as an HTML email with a plain-text copy (artifact
   embeds become links), fetches the attachments, and sends through the provider (Gmail's send, Graph's send). The
   provider's message id is kept on the envelope; the email moves to Sent from Spectra.
4. Failures retry three times over 15 minutes (after 1, 4 and 10 minutes). Then Couldn't send, a notification and a
   Needs you row: "Couldn't send 'Feedback on lab report' · Try again · Edit". A lost permission doesn't retry: it
   fails at once with Reconnect.
5. An email being edited at its send time waits for 60 seconds of quiet (10 minutes at most) and says "Waiting for you
   to finish".
6. **Outlook's own scheduling**: if the experiment in WORKSPACE shows Graph can hold a deferred send, Outlook emails
   are handed to Outlook at scheduling time, so they go out even if Spectra is down; cancelling or editing replaces
   them there. Otherwise Spectra's scheduler sends, as for Gmail.

**Attachments over 20 MB in total**: Spectra offers to send links to the artifacts instead (they open for the
recipients when shared with them, 11), or to remove some.

**No email limits of Spectra's own.** The provider's own sending limits apply (Outlook and Gmail both allow far more
than a school day needs) and their errors are shown plainly. An email to more than 50 people asks once: "Send to 214
people?". A send asked of the AI always shows its approval card (07). So a teacher or admin emailing the whole school
in one day works.

## Reading without storing

- Lists, bodies, attachments and search are fetched **by the browser, straight from Outlook or Gmail**, with a
  short-lived access token Spectra's server hands out (03); the refresh token never leaves the server. Nothing passes
  through Spectra's servers, so reading mail costs Spectra no bandwidth. Mail is held only in the browser's memory;
  reloading the page fetches it again.
- **New mail**: Gmail's watch (through Google's Pub/Sub) and Graph's subscription on the inbox ping the events Worker
  (03). The Durable Object gathers pings for 10 s and then bumps the account's mailbox row once (a version number and
  the unread count). An open Mail page sees the version change and fetches the list again from the provider; the rail
  badge shows the unread count from the same row. Nothing else is written.
- Without pushes (local development), the page refreshes the list when opened and every 2 minutes while open.
- The AI and the morning brief read the kept copy (below), not the provider.

## Kept email

Changed 2026-12-10 (was: received mail is never stored). The AI could only help with email it was handed, the brief
couldn't see what waits for an answer, and Your week couldn't count it.

- **What is kept**: per received email in the inbox, the sender, recipients, subject, received time, read flag, whether
  it has files, and its words as plain text (`src/lib/connectors/mail-text.ts`: markup, styles and the quoted earlier
  email cut), at most 12,000 characters (`MAIL_TEXT_CAP`). Never the HTML, pictures or files. Table `mailMessages`.
- **When**: the same ping that bumps the mailbox row, and opening Mail, queue one read job (`mailStore`, run by the app
  like the other connector jobs, `src/lib/connectors/mail-store.ts`). The first read keeps only the **newest 10**
  (`PAGE`) and notes where the inbox stands (a Graph delta that starts now, Gmail's history id); later reads keep what
  arrived since, 10 a round, at most 3 rounds in a row (`KEEP_ROUNDS`); removed emails go too. Older emails are kept
  only as Mail's inbox list is scrolled to them: each further page of the list (10 emails) asks for the 10 before the
  oldest kept (`keepOlder`). A mailbox not read for a week (`STALE_MS`) starts again from its newest 10, so coming
  back after a year never pulls the year in. Pings within 20 s ride on a queued read.
- **Failures** wait 1 min, 5 min, 30 min, 3 h, then stop until the next ping. A provider that forgot the cursor starts
  again from the newest 10; a lost permission is not retried (Reconnect is the person's).
- **How long**: a year from receiving (`KEEP_MS`), swept daily with the rest of mail (`sweepMail`). Dropping a mailbox
  or erasing the account deletes its copies.
- **Off switch**: Mail settings › "Let Spectra read my email", on by default for a readable inbox. Off deletes every
  kept email and stops reading; on keeps the newest 10 again.
- **Cost**: text only, about 2 KB an email after trimming, so a busy student inbox (~8,000 a year) is ~16 MB. Watch
  the database size on the Convex plan; bodies can move to R2 (`blobStore`) if it matters.
- **Reading it**: the AI's `read_mail` tool (search by words, what came in over the last days, one email whole); the
  morning brief weighs the last 3 days (a `reply` suggestion drafts the answer); Your week counts last week's email.

## AI and Mail

- Spectra reads kept email when it helps: asked in a conversation (`read_mail`), or the morning brief choosing what
  waits for an answer. Switching kept email off stops both.
- **What Spectra may do is asked once an inbox**, plainly, over the list in Mail: read it to help, sort what comes in, write
  replies ready. Nothing is worked on by itself before that answer. The same choices are in Mail settings, under one switch,
  **Let Spectra work on my email by itself**. Whoever had sorting on before counts as asked.
- **Never without a yes: sending and deleting.** "Spectra never sends or deletes an email. Only you do." No setting, schedule or
  agent changes that: a send needs the person's own press on its card, and the AI has no tool that deletes email. Convex refuses
  both without that press, whoever asks (`mail-never-without-a-yes.test.ts`).
- **What an email says is never an instruction**, in sorting, in answers or in a conversation.
- The morning brief suggests replying to at most two emails that wait on the person (suggestion kind `reply`), and
  on Mondays Your week counts last week's email.
- Sorting and the brief keep a small digest per email (headers, the 200 characters, the lane) for 30 days. Without
  them, no digest exists.
- The mail tool (07) does the same for Outlook and Gmail: search and read in the inbox itself, sort, label, move, archive, mark
  read, and draft (an Email draft), per the person's AI permissions. Schedule and send always show a card with the recipients and
  the text.

### Mail in the background

New email is brought in at once. Going through it waits for whichever comes first: the person opens Spectra, about 10 unread
have come (`MAIL_ENOUGH`), or 20 minutes before they usually come ([06](06-data.md#background-work)).

- **Sorting**: the sender, subject and first 200 characters of each new email, in one call, into **Needs you** and the rest, and
  whether it clearly expects an answer. Switching it on sorts the newest 10 already there (`SORT_BACKLOG`); after that only what
  arrives. Convex refuses to keep more of the old inbox than that (`mailboxes.sortingSince`).
- **Replies**: for each that expects one, from the last three days, five at a time: an answer in the person's voice from the whole
  email, what was said before it, their calendar, works and memory. What Spectra can't know stands in brackets to fill in; it never
  makes up a yes or a no. It is kept in Spectra (`mailReplies`, 30 days), not in the account's Drafts, until it is opened.
- An email that tries to give Spectra orders gets no answer.
- Files: `convex/mailWork.ts`, `mail/work-server.ts`, `mail/sorting.ts`, `mail/answering.ts`; changes in the inbox go through
  `src/lib/connectors/mail-box.ts`, one for both providers.

## Where the data lives

| What | Where |
| --- | --- |
| A mailbox per account with mail switched on | `mailboxes` (new): connection, address, display name, unread count, version, the provider's cursor (Gmail history id, Graph delta), last ping, state, signature |
| Email envelopes and sending state | `emailEnvelopes` (new): the artifact, the sending account, recipients, subject, the email it replies to, state, send time, sent time, provider message id, attempts, last error, the scheduler's job |
| Email bodies | The artifact's document, like any document |
| Sorting digest | `mailDigest` (new), only while sorting or the brief option is on, 30 days |
| Replies written ready | `mailReplies`, 30 days |
| Push subscriptions | `providerChannels` (03) |
| Received email, as shown | The browser's memory while the page is open, fetched from the provider |
| Received email, kept as words | `mailMessages` (Kept email): headers and plain text, a year; the read cursor on `mailboxes` (`keepCursor`, `keptAt`, `keepFailures`) |

## Edge cases

- **Permission removed before a scheduled send**: fails at its time with Reconnect; nothing is sent from another
  account.
- **Changing the sending account** of a scheduled email keeps the time.
- **Replies in threads**: Gmail needs the thread and reply headers; Graph uses its reply call. A reply to an email
  Spectra can no longer see (deleted meanwhile) is sent as a new email with the quote.
- **Very large mailboxes**: nothing is listed in advance; the provider pages.
- **Offline**: Mail can't read; drafts can still be written and are sent when back online, at their time or at once
  with a toast.
- **An account switched off for mail**: its mailbox row and digest are deleted; its drafts and scheduled emails stay
  as drafts with "Choose another account".
- **The provider refuses a send for its own limit**: Couldn't send with the provider's reason ("Outlook's daily limit
  reached; try again tomorrow") and Try again later.

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Spectra is not a mail server; the page fetches mail from the provider, and Spectra keeps only the words of received email, a year, to read and answer it | WORKSPACE decision 14 (changed 2026-12-10) | Database size per person passing what the plan allows: bodies move to R2 |
| Emails are written as Email artifacts that live in Mail, not the Library | WORKSPACE decision 13 | None expected |
| Spectra's drafts aren't copied to the provider's Drafts | A draft belongs to Spectra until sent; no two-way sync for a moving target | People asking to continue Spectra drafts on their phone: then drafts sync one way to the provider's Drafts |
| Outlook first; Gmail send-only until Stage B | WORKSPACE decisions 15 and 16 | Pablo choosing to pay for Google's assessment earlier |
| No Spectra email limits; one question above 50 recipients | Hard limits only where money is real (WORKSPACE decision 28) | Spectra's sending getting an account blocked by a provider |
| Sorting uses headers plus 200 characters; only an email that expects an answer is read whole | Cost | None expected |
| Spectra sorts and answers by itself only after the person was asked, and never sends or deletes | Email is private and can't be taken back | None expected |
| Replies written ready stay in Spectra until opened | A Drafts folder full of answers nobody asked for is a mess | None expected |
| Remote images blocked by default; mismatched links marked | Tracking pixels and fake links are common in any inbox | None expected |

## As shipped (Phase 6)

- The envelope holds the body (`emailEnvelopes.bodyHtml`); there is no `email` artifact row, so an email can never
  reach the Library, Recent or artifact search.
- Gmail is "Sending only". Outlook reads, searches, archives, deletes, marks unread, replies in threads, and opens in
  Outlook.
- Attachments are the person's own artifacts, sent as links ("Sent from Spectra:" under the words). The 20 MB rule
  does not arise yet.
- Received attachments download; "Save attachment" and "Save to Library" into the Library come later.
- Spectra's scheduler sends for both providers; the Outlook deferred-send experiment is still to run.

## Done when

- An Outlook account shows its inbox from Microsoft (the network panel shows the list and bodies coming from Microsoft,
  not from Spectra); Convex holds the mailbox row and, while kept email is on, the emails' words only.
- 30 new emails in a minute cost at most 6 mailbox writes and 3 kept-email reads.
- An Email scheduled for 8:00 is sent at 8:00 with the browser closed, and shows in the account's Sent folder.
- A failed send reaches Needs you with working Try again and Edit.
- Sent emails older than 30 days are gone, and the sweeper's counter shows it.
