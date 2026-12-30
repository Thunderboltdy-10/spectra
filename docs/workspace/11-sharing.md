# 11 · Sharing, spaces and assignments

## What the person sees

Anyone can share anything with anyone at their school: a classmate, a teacher, a class, a club. Sharing
asks one question, like Add does: **Send a copy** (the default) or **Edit together**. A copy is theirs to keep and
change; editing together means one artifact, the owner's, that everyone invited works in. Things people send arrive
in **Shared with me**, and things sent to a class or group arrive in that space's overview under **Shared in
this class**. Nothing is filed into anyone's folders by itself.

Nobody watches anyone. A teacher sees a student's work only when the student sends it or hands it in. **Assignments**
are how a teacher (or a club's leader) asks for work: a task with an artifact attached, a document with answer boxes
or a quiz, that each member opens, does, and hands in.

## Sharing an artifact

**Share** (the artifact's header, its menu, or the selection bar for many) opens one sheet:

- **To**: people at the person's school (by name, or by school email for someone who hasn't joined Spectra yet),
  classes and groups the person belongs to. Suggestions come from the person's classes and recent shares. Someone
  at another school isn't offered; sharing stays inside one school.
- **How**: **Send a copy** · **Edit together**. With Edit together, each person gets **Can edit**, **Can comment** or
  **Can view**.
- An optional message.
- **Copy link**: a link that opens for the people it was shared with; "Anyone with the link" is a third choice under
  it.
- **A space's public link** shows the works of whoever made the link. What somebody else put into the space was shared
  with its people, so it shows only while its own owner has a public link for it too (`shownBySpaceLink`, `convex/authority.ts`).
- **What is embedded** in an artifact isn't part of its public link: its place says "Embedded artifact", without its name.
- **Send**.

Sharing is Outward (07): when the AI shares, it shows an approval card naming who receives what.

### Send a copy

- A copy is a frozen snapshot of the artifact at the moment it was sent, stored once in R2 for the whole send (one
  snapshot for a class of 30, not 30), and counted toward the sender's storage.
- Recipients find it in Shared with me (or the class overview), with "From Ana · Tuesday". Opening it reads the
  snapshot; it costs them nothing.
- **The first edit makes it theirs**: a copy is created in their Library (in the class it was sent to, or in their
  Unfiled place), with "Copied from Ana's 'Lab notes'". **Add to my Library** does the same without editing.
- The sender can **Send the new version** later: one new snapshot; recipients see "Ana sent a newer version · Open".
  Copies already made stay as they are.
- **Unsend** removes it from Shared with me for people who haven't made it theirs. Copies already made stay.

### Edit together

- There is one artifact, the owner's, and it is the truth. Invited people open it from Shared with me and work in it
  live (the gateway room, as today). Their access is a grant on the artifact (`accessGrants`, as today).
- **If the owner's artifact is synced** (02), everyone's content edits reach the owner's source, through the owner's
  connection. Structure changes by others (deletes, moves out of a synced folder) never reach the owner's source by
  themselves: they wait in the owner's Needs you (02).
- **Only the owner deletes.** Others have **Remove from Shared with me**. When the owner deletes it, everyone invited
  gets one notification: "Ana deleted 'Group essay'. Make your own copy? · Make a copy" for the 30 days it sits in the
  owner's Trash. No work is lost to someone else's delete.
- The owner can change anyone's access, stop sharing with them, or **Give a copy and stop sharing** (each person gets
  their own copy, the sharing ends).

### Folders and works

A folder or a work is shared with people the way an artifact is: Share…, a name, *Can view* or *Can edit*. Nothing appears for them until they accept.

- **A folder** shares everything in it, and in its folders, now and later. **A work** shares its page and its artifacts; every person
  has their own chat about it, and nobody sees anyone else's.
- **Keep private** keeps a single thing in it to its owner; **Share it here** gives it back. What an AI adds to a shared work, or
  moves into a shared folder or space, is private until its person shares it: only a person's own hand shares.
- **Someone who can edit** may put their own things in. They stay theirs: taking them out, leaving, or being removed takes them along.
- **Only the owner** shares, stops sharing, finishes or deletes it. The others have **Leave**.
- **What the others did** on a work's page lists changes since they last looked: the change, never the reason or the conversation.
- **Kept on a computer.** Others can't reach it there, so what is shared goes online: at the first invitation, and
  later as soon as it lands there, whoever or whatever put it there. It is noticed in one place (`convex/placeOnlineShared.ts`), and the
  computer that holds it sends it by itself with no page open, or once it is on again. One made inside a shared folder starts online.
  One that is open goes 15 seconds after the last touch. Until then the place says which things are waiting. What is kept private there
  stays on the computer.
- **Access is worked out when it is asked for** (`convex/placeAccess.ts`), never written on each item. A thing moved out is no longer
  shared, and removing someone ends what they have open at once.
- Public links are for single artifacts, not for folders or works.

### Adding something shared to your Library

A shared artifact is a source like any other, so adding it follows the same rule as Add (02): **Sync** (edit together,
or view-only sync when they may only view; it stays the owner's) or **Copy** (a separate copy in their Library). The
row in the Library shows the owner's avatar instead of a provider glyph.

## What is saved, and what is only shown

| Thing | Where it lives | Counted to |
| --- | --- | --- |
| Something the person made or edited | Their Library, saved automatically | Them |
| A copy someone sent, not yet edited | Shared with me (a view of the snapshot) | The sender |
| A copy they edited or added | Their Library | Them |
| An artifact they edit together | The owner's Library; Shared with me for them | The owner |
| A class or group share | "Shared in this class" in the space's overview | The sender |
| Their assignment copy | Their Library, in the class, created when first opened | Them |
| A handed-in assignment | A frozen snapshot, read by the leaders | Them |

Shared with me groups by person and by class, newest first, with filters for kind and "Not opened yet". Things in it
are never counted as the person's artifacts.

## Spaces, classes and groups

Every class and group is a space (as today). People in a space are **leaders** or **members**.

| Space | Leaders | Members |
| --- | --- | --- |
| A ManageBac class | Its teachers, by themselves | Its students, by themselves |
| A group the school admin makes (a club, a team, a year group) | Whoever the admin names, students included | Whoever the admin adds |
| A space anyone makes and invites people to | Its creator, and anyone they make a leader | Whoever they invite |

- **Members** can share to the space (Send a copy or Edit together), see what is shared in it, and leave groups
  that aren't ManageBac classes.
- **Leaders** can also create assignments, send things to everyone (with a notification), pin things to the top of
  the overview, and add or remove members in groups that aren't ManageBac classes.
- A teacher's own class space still shows inside each student's class space, as today (`workspaceLinks`), so
  a student has one Biology, not two.
- Today's group role `manager` (`schoolGroupMembers`) becomes `leader`. Space grants carry the same role.

## Assignments

### Creating one (leaders)

From an artifact's menu, **Assign to…**, or from a class overview, **New assignment**:

- **Title** and **instructions** (short text).
- **The artifact**: any kind. A document with **answer boxes**, a quiz, a sheet, flashcards, a presentation to fill.
  It becomes the assignment's template; the leader's original stays theirs.
- **Due**: a date and time, or none.
- **Classes or groups**: one or several.
- For documents: **Only the answer boxes can be edited** (off by default).
- **Assign**. Members get one notification; it appears in their Tasks (04) and in the class overview under Due soon.

**Answer boxes** are a new document block: a framed area with a prompt, where the member writes. The leader inserts
them from the editor's insert menu ("Answer box"). With "Only the answer boxes can be edited", everything outside
them is read-only in members' copies.

### Doing one (members)

- Opening the assignment creates the member's own copy of the template in their Library (in the class), the first
  time only. Until then nothing is stored for them.
- They work on it like any artifact: the AI helps as usual; their copy is theirs.
- **Hand in** in the artifact's header freezes a snapshot of it at that moment. A quiz's hand-in is its attempt: the
  answers and, where the quiz has correct answers, the score.
- **Take back** is available until the leader returns it, to change and hand in again.
- Handed in after the due time shows "Late" to both sides. Nothing stops a late hand-in.
- When handing in, **Include AI changes** (off by default) attaches the list of what the AI wrote or changed (the AI
  changes record, 01), for schools that ask students to show their AI use. It is the member's choice.

States the member sees: **Not started**, **Started**, **Handed in**, **Returned**.

### Reviewing (leaders)

The assignment page lists every member with **Handed in** (with the time, and Late when it is) or **Not handed in
yet**. Leaders never see whether a member has started or what is in an unhanded copy; there is nothing to watch.

- Opening a hand-in shows the frozen snapshot, read-only, with comments in the margin.
- **Return** sends it back with the comments and an optional score or short feedback. The member sees Returned and
  the feedback in their copy.
- **Remind** sends one notification to everyone not handed in yet.
- Notifications to the leader are gathered: "12 people handed in 'Lab report' · Open".
- **Export** downloads scores and hand-in times as CSV.

### Changing or deleting an assignment

- Editing the instructions or due date updates it for everyone at once.
- Editing the template after members have opened it doesn't reach their copies; members see "The assignment was
  changed · See what changed", which opens a comparison.
- Deleting an assignment removes it from Tasks; members' copies stay in their Libraries, and hand-ins stay with the
  members.

## Where the data lives

| What | Where |
| --- | --- |
| Edit together | `accessGrants` (as today) with `comment` and `read` capabilities for Can comment and Can view |
| Invitations | `shareInvitations` (as today), always inside the sharer's school |
| A sent copy | `sentCopies` (new): the artifact, the sender, the R2 snapshot, the version, the message, the time, and either a space or a list of people |
| Who received a copy | `sentCopyRecipients` (new): one row per named person, so Shared with me reads by recipient; a send to a space has no rows, members read it through their membership |
| Copies made from a sent copy | The new artifact's "copied from" field |
| Space leaders and members | Space grants and `schoolGroupMembers`, role `leader` or `member` |
| Assignments | `assignments` (new): the space, creator, title, instructions, template artifact, due, lock setting, state |
| Each member's progress | `handIns` (new): assignment, person, their copy, state, handed-in time, the frozen snapshot, score, feedback, returned time. Created on first open, never fanned out in advance |
| Answer boxes | A block kind in the document schema |

A share to a class of 30 is one `sentCopies` row and one snapshot. An assignment to three classes of 30 is one
`assignments` row; `handIns` grows only as members open it.

## Edge cases

- **Sharing with someone at the school who isn't on Spectra yet**: they get an email with the link; signing up opens
  it. A copy waits for them for 30 days. An address outside the school's domains is refused with "Sharing stays inside
  your school."
- **A member leaves a class**: their copies and hand-ins stay theirs; they leave the assignment's list with "Left the
  class".
- **A leader leaves**: the space keeps its other leaders; a group with none goes to the school admin's Needs you.
- **The owner of an edit-together artifact leaves the school**: the artifact stays theirs, and the people at the
  school keep a copy of where it stood, made theirs (no work is ever lost); editing together ends.
- **A sent copy's original is deleted**: the snapshot stays for 30 days; recipients can still open it and make it
  theirs.
- **Storage full**: the sender's sends still go out (the snapshot is counted when it fits; when it doesn't, recipients
  open the live artifact read-only until they make it theirs).
- **A synced artifact shared to edit together while the owner's computer is off**: edits are saved in Spectra and
  reach the computer when it is on (02).

## Decisions

| Decision | Rule | What would change it |
| --- | --- | --- |
| Send a copy is the default; Edit together is the other choice | WORKSPACE decision 31; the same question as Add | None expected |
| Anyone can share with anyone at their school; never across schools | No rules for people inside a school (principle 13); a school is the boundary its admin answers for | None expected |
| The owner's artifact is the truth; only the owner deletes; others are offered a copy | No work is ever lost | None expected |
| Received things are shown, not filed; editing makes them yours | Nothing appears in your folders that you didn't put there | None expected |
| Leaders see only "Handed in" and "Not handed in yet" | Nobody watches anyone | None expected |
| One snapshot per send; hand-ins created on first open | Cost: no fan-out | None expected |
| Including AI changes in a hand-in is the member's choice | No rules for people | None expected |

## As shipped (Phase 7)

| Decision | Rule used |
| --- | --- |
| A space's leader is its owner; a group's leaders are its `leader` members | The smallest set that already answers "who teaches this class" |
| One `sentCopies` row per class or group, sharing a `batchKey` when sent together | One row per place keeps "Shared in this class" a single index read |
| A quiz assignment uses the template, shared with the space; no copies | Answers stay hidden from readers, and attempts are already per person |
| A member's copy is made the first time they open it | No fan-out at send or assign time |
| Remind reaches those who haven't handed in, at most once an hour | Nobody is nagged twice by one impatient press |
| Sharing notices are derived from the rows and never unread | Nothing new to store or clear; the bell shows them as "needs you" |
| No opened receipts | Nobody watches anyone |
| Shared with me is a band in the Library's Shared view, not a page | Received things are shown, not filed |
| The answer-box lock is a transaction filter in the copy's editor | Sync and undo pass; only edits outside the boxes stop |
| Assignments appear in Tasks, ticked only by handing in | One list of what is due |

Left for later: the AI sending or assigning, email invitations, "Can comment", more than one leader per space,
a provenance line on copies, comparing a hand-in with the original, and a collaborator's delete waiting in the owner's
Needs you.

## Done when

- A copy sent to a class of 30 writes one row and one snapshot, appears in the class overview for all 30, and becomes a
  member's own artifact on their first edit.
- Two people edit a synced document together and both edits reach the owner's Google Doc; a collaborator's delete
  waits in the owner's Needs you.
- An assignment with answer boxes and the lock on is opened, filled, handed in, returned with feedback and taken back,
  in a test with a leader and two members.
- No leader query returns anything about a member's copy before it is handed in.
