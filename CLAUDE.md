# Fantasy IPL

React 19 (Create React App) + Firebase. Pages in `src/pages`, shared UI in `src/components`,
all styling in `src/fantasy-ipl.css`.

## Design rules (UI work)

The design system is already decided. Do not invent a new look per page.

**Tokens:** use only the CSS variables in `:root` of `src/fantasy-ipl.css`.
- Colours: `--bg`/`--bg2`/`--bg3` surfaces, `--border`/`--border2`, `--text`/`--text-dim`/`--text-muted`,
  and one accent, `--gold`. `--green` and `--red` are semantic only (win/loss, gain/drop, success/error).
  `--blue` and `--purple` are legacy: don't add new uses.
- Never write a hex/rgb literal in JSX or CSS. For a tint, reuse `--gold-glow` or an existing class.
- No new gradients, glows, glassmorphism, or drop shadows beyond `--shadow`/`--shadow-lg`.
- Fonts: DM Sans for everything; Playfair Display only for `h1`–`h3`/`.display`. No other fonts.
- Font sizes: `--fs-*` only. Spacing: `--sp-*` only. Radius: `--radius` (default), `--radius-sm`
  for chips/inputs, `--radius-lg` for page-level cards, `999px` for pills.
- No emoji as icons.

**Components:** before writing markup, look for an existing class in `fantasy-ipl.css` or a component in
`src/components` (e.g. `MatchupCard`, `TeamHeaderCard`, `TeamLogo`) and reuse it.

**Inline styles:** don't add new `style={{...}}` for anything reusable. Add or reuse a class instead.
Inline styles are fine only for genuinely dynamic values (a team colour from data, a computed width).
When you touch a component that has inline styles, move them to classes using the tokens above.

**Layout:** match the density and structure of the existing pages (Standings, Matchup) or of a
reference screenshot if one is given. A reference beats an adjective: if asked to "make it look
better" with no reference, ask for one or follow the closest existing page.
