# The artifacts pass: what Pablo asked for, and where it stood

Written by the session that started it, from its last report (December 24, 2026). It is not that session's own handoff.

## Pablo's request, word for word

> I don't know what it is yet, but I just have this feeling sometimes when I'm using Spectra and I'm in one of the artifacts, especially documents, which is probably going to be the most used one. And it's that it's just not as refined as it could be. It's just missing that tiny little dot. In particular in performance and speed and how smooth it is. And I know that an agent just now was working on it recently, so it probably all should be much better. But I just wanted to go through all the artifacts and see where there are room for improvements. I just don't mean to add a ton of implementation, but more like just to consolidate everything, make all the work bars make sense, and for the most common tools to be easily available, have everything you would need to work on your IAs, your extended essays, and to collaborate on presentations together, work on the choreography so that you can see the AI cursor and you can actually see what it's working on, and it all looks nice, because I know that in Claude artifacts, you can actually, like, the cursor ideas work much better, so it should work in that way. So yeah, I wanted to go through all of these surfaces and see where you can find improvements. And it's not always just about adding stuff, it's also about looking at what we already have and go beyond that by checking all of the connections and to see how the artifacts correspond and if they sync up properly and if they work, and all the edge cases of different things that might not be compatible somewhere, and just adding the compatibility if it is lacking. Because I just want the experience to be as smooth and as easy as possible, and sometimes I feel that it is not. It's just too much of a mental stress to get it all figured out. This is regarding the connections and where everything goes and how to sync everything. So I want it to be as simple and intuitive as possible, and maybe it's missing just that tiny bit more. So I don't want to see, as a user, any issues of imports not working or the syncs being weird or having duplicates and being able to merge them properly. It's essential that it all works nice. And then, of course, activate the front-end design skill as it's needed and go through all the UI. And as I was mentioning before, the choreography could be improved and made nicer to see what it's working on, but not sacrifice and make the speed be worse. And of course, at every single point, you have to consider UX. And I believe this is our biggest strength at the moment. So do not make it worse. And if something works, no need to change it. And many times the simplest is the best. I don't want huge redesigns, but for example, if you're working within ChatGPT or Claude and you have Spectra open at the side, I don't want to be startled or overwhelmed at all by what I see. If I just have a document open there in Spectra Artifact, then I do not want to see a ton of things out there, for example. I think that's an important part. So yeah, tiny things like that probably are almost all working properly, but I think you should just spin up the browser and go check these all out and actually test all the connections and try to do work there yourself to see how you can do it, etc, as if you were a user. At end, I need before/after screenshots to check that indeed experience improved. Do not just want to add stuff for the sake of it.

## Its last report

It stopped at a usage limit with nothing committed. Its notes are in `.spectra-local/pass-2026-12-23-artifacts-notes.md`
on Pablo's computer. 88 files were changed in his checkout at the time.

**Fixed, by its own account**
- Writing in Spectra, then touching up in Word: gave a false "Two versions" and could lose Word formatting. A Word-only edit
  now reaches the open document in about 2 seconds.
- Two files with the same name in one folder: the second gets its own file, "Name (2).docx".
- Renaming in the header reaches the file and the Library, and a Library rename is no longer undone by the next save.
- One failing page no longer takes down the whole app.
- Removing bold from a whole paragraph reaches the Word file (tested in code only).
- Adding a first header or footer to a Word file works again.

**Not checked**: the full type check, lint, full test run and build since those changes; "after" numbers for typing and
scrolling.

**Still to do**
1. Syncing: duplicates, the Connections settings page, skipped files. One edit took about 47 seconds to reach its file while
   the header said "Saved"; cause unknown.
2. Real work in each remaining artifact type, and presentations with two people (the second account's sign-in expired).
3. The outline of direction, then the work bars, the AI cursor, and Spectra beside a chat in ChatGPT or Claude.
4. Speed numbers, the checks before a commit, before/after screenshots, cleaning up its test files.

**To know**: CSV, text and Markdown files in a synced folder still don't come into Spectra (needs a Bridge change). The folder
picker is untested, because the test Bridge was given two folders through its own test database.
