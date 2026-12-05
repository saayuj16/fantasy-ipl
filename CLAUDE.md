# Fantasy IPL

React 19 (Create React App) + Firebase. Pages in `src/pages`, shared UI in `src/components`,
all styling in `src/fantasy-ipl.css`.

## Design rules (UI work)

The design system is already decided. Do not invent a new look per page.

**Look:** ESPN-fantasy-style. Light grey page (`--bg`), white cards (`--bg3`) with `--bg2` table headers
and sub-rows, a dark site header (`--chrome`), dense tables with small grey uppercase column headers.
`MatchupPage` is the reference for layout and density.

**Tokens:** use only the CSS variables in `:root` of `src/fantasy-ipl.css`.
- Colours: `--bg`/`--bg2`/`--bg3` surfaces, `--border`/`--border2`, `--text`/`--text-dim`/`--text-muted`,
  `--chrome`/`--chrome-text` for the top bar, and one accent, `--accent` (leaf green from the logo,
  `public/spinach_logo_filled.png`), with `--accent-bright` for hover. Text on any solid fill uses `--ink`.
- Semantic only: `--green`/`--red` for win/loss, gain/drop, success/error; `--warn` (amber) for warnings
  and deadlines. Roles: `--purple` WK, `--blue` BAT (and vice-captain), `--green` BOWL, `--warn` AR.
- Never write a hex/rgb literal in JSX or CSS. For a tint use
  `color-mix(in srgb, var(--accent) 10%, transparent)` or `--accent-glow`.
- Team colours (IPL teams in `src/players.js`, user-picked fantasy team colours) are too light to read as
  text on white. Use them only as an edge or tint: `.team-chip` takes `style={{ "--team": color }}`, and
  `TeamLogo` tints with it. Team names are always `--text`.
- No new gradients, glows, glassmorphism, or drop shadows beyond `--shadow`/`--shadow-lg`.
- Font: DM Sans only, bold/black weights for headings and scores. No serif, no other fonts.
- Font sizes: `--fs-*` only. Spacing: `--sp-*` only. Radius: `--radius` (default), `--radius-sm`
  for chips/inputs, `--radius-lg` for cards, `999px` for pills.
- No emoji as icons.

**Components:** before writing markup, look for an existing class in `fantasy-ipl.css` or a component in
`src/components` (e.g. `MatchupCard`, `TeamHeaderCard`, `TeamLogo`) and reuse it.

**Inline styles:** don't add new `style={{...}}` for anything reusable. Add or reuse a class instead.
Inline styles are fine only for genuinely dynamic values (a team colour from data, a computed width).
When you touch a component that has inline styles, move them to classes using the tokens above.

**Layout:** match the density and structure of the existing pages (Standings, Matchup) or of a
reference screenshot if one is given. A reference beats an adjective: if asked to "make it look
better" with no reference, ask for one or follow the closest existing page.
