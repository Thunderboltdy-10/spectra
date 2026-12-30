# The landing pages

What someone sees before they have an account: the front page, How it works, ChatGPT and Claude, Desktop app,
Connectors, and the pages to sign in and sign up. They live in `src/app/landing/` and `src/components/auth/`.

## The app is imported, not drawn

What is shown of Spectra is Spectra: its cards, editors, island, calendar, mail rows and icons, imported from
`src/features/spectra/` and given a sample account (`showcase/`, `world/`, `work/how-it-works/how-world.ts`). Change the
app and the pages change with it.

- When a page needs only part of a component, take that part out of the component and use it in both
  (`AgentFace`, `SchoolTaskHead`, `BlockFace`). Leave out or block what doesn't belong; never copy the markup.
- The front page's scenes move its pieces every frame, so its toolbars, its week and its island are the app's classes on
  light markup (`work/workbars.tsx`, `work/windows.tsx`). They are the exception, not the pattern.
- A page's sample account answers the app's requests itself. `ShowcaseProvider` catches every call to `/api/`, so it is
  never put around something that has to reach the server.
- Other companies' programs are drawn (`work/outside/`, `work/desktop/`, `work/chatgpt-and-claude/chat.tsx`). Compare
  them with the real ones when those change.

## How a page behaves

- **It never waits for the scroll.** A scene starts when it comes into view, plays by itself and goes round
  (`spectra/loop.ts`; on the front page `work/film/director.ts`). Out of view, it stops. Only a scene that comes to
  something that stays, such as the finished work at the end of the front page, plays once.
- **It never pins itself to the window.** Every scene, on the front page too, is a section that scrolls away like the rest.
- **It never holds the scroll.** Nothing inside a scene scrolls under the wheel.
- **It is theirs when they touch it.** From their first press in a scene the page stops playing it, until they have let
  it be for a while (`how-it-works/theirs.ts`).
- **Heavy parts are read as they are neared**, when the page is idle, and a scene waits for its editor before it shows it.
- **Less motion** gets every scene in its finished state.
- Headings are plain words; the hero is the only place with larger type.

## Staying smooth

These pages hold whole editors, so one careless line costs every frame. Check with the CPU slowed four times.

- **No `:has()` on the page root** (`html:has(…)`): any change anywhere then restyles everything. Set an attribute.
- **No changing variable above an editor.** A custom property is inherited, so writing it restyles all that is inside.
  Write the style on the element that moves, or register the variable with `@property … inherits: false`.
- **Nothing is measured while the story plays.** `score.ts` measures once in `compose`; what it writes per frame is
  mostly `transform` and `opacity`.
- **The hero is in the first HTML** (`ShowcaseProvider atOnce`), and what needs the sample account waits inside its own
  frame (`WhenReady`), so nothing below jumps.
- **The front page carries no editor.** What its scenes open (the document editor, its sample account, the layer that
  draws people) comes from `work/live/open.ts` as such a scene is neared, once the scroll rests; until then the scene
  shows the draft's picture. Import those only there: one import elsewhere puts a megabyte back in front of the hero.
- **A scene has only what it needs** (`parts` in `work/film/script.ts`), is built as it is neared, and isn't drawn out of
  view (`content-visibility`).
- **At the top, each piece of work is built once** and kept (`work/hero.tsx`, `data-away`): the next one is made while
  this one is shown, so changing between them builds nothing.
- **A listener on the scroll** looks a few times a second at most (`usePaper`), or is an `IntersectionObserver`.

## Things to know

- **The front page** is the top (`work/hero.tsx`) and a scene for each chapter (`work/scene.tsx`). One score
  (`work/film/score.ts`) says where everything is at each beat of the whole story, a chapter (`film/script.ts`) is the
  stretch of it one scene plays, and `film/use-film.ts` runs a stage. The scenes are about the piece of work that was at
  the top when the reader went on; that one stays while they read, and taking another at the end starts again at the top. Finishing the work uses the app's own ceremony
  ([WORK.md](../product/WORK.md#finishing-a-work)).
- **The letter to a school** is written on the page and sent by Resend through `/api/contact/school`. Each address can
  get only so many; what is kept is a keyed hash, for 90 days (`landingInvites`).
- **The computer shown** on the desktop page is a Mac on a Mac and Windows elsewhere. The one they pick is remembered
  only when they allowed preference cookies (`spectra-shown-on`).
- **Beside the sign-in form** is the real Home, at `/landing/home`, in a frame on its own. It is the one path that may be
  framed, and only by our own site (`next.config.ts`). It isn't loaded on narrow windows.
