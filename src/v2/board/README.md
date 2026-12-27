# BoardUI pieces, copied in

From https://github.com/BoardUI/boardui at commit 8190cb4 (MIT, see LICENSE). Only the pieces /v2 uses, plus the files they need. It's meant to be copied and owned, so there's no package to update. They need React 19.

`bridge.css` is ours: it hands every color, corner and shadow over from the theme file. BoardUI's own colors aren't here.

Changed, marked `changed here:` in the code where it isn't obvious:
- Imports start with `@board/` instead of `@/`, which is this app's own `src/`.
- Checkbox tick and picked days use the theme's "on accent" color, so they read on a light brand color too.
- The calendar's weeks start on Monday, and the month has no shadow of its own.
- The drawer has an `xl` width.
- The switch's thumb is plain.
- `typography.css` keeps only the text styles in use.
