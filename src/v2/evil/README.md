# EvilCharts bar chart, copied in

From https://github.com/legions-developer/evilcharts at commit 4c2dd7c (MIT, see LICENSE). It's meant to be copied and owned, so there's no package to update.
Pages use `../Bars.jsx`, never these files.

Changed, each marked `changed here:` in the code where it isn't a plain import path:
- `useContext` and `Context.Provider` in place of the newer forms (both work on React 19).
- Small bars and bars below zero are drawn. The original hid them.
- The tooltip can show dollars and its own title.
- The loading placeholder is flat, not random.
- The zoom strip's ends can be moved with the arrow keys, and their labels are 11px instead of 8px.
- Colors come from `../board/bridge.css`.
- The zoom strip starts with a size, so the chart library doesn't warn before it's measured.
