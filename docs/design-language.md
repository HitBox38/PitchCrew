# Design language

Irreducible visual, material, and interaction principles for Pitchcrew's app UI and public landing page. Exact token values live in `packages/design-system/src/styles/theme.css` and are enforced by `@shadcn/lint` and `scripts/check-components.ts`.

## Materials & depth

- **Paper ground:** The window, sidebar, and page ground are one flat warm paper surface (`--paper`). Sheets, documents, and recessed wells use hairline edges or sunken fills — never decorative cards wrapping whole pages.
- **Clay only on pressables:** Raised clay volume (`--clay`, `--clay-fill`) belongs strictly to things the user can press (buttons, job cards, active tab pebbles, actionable attachments). Non-interactive containers stay flat paper or recessed trays.
- **Two levels maximum:** Never stack raised clay inside raised clay. Recessed trays hold clay items; paper holds recessed trays or hairline sheets.
- **One glaze per surface:** Use glazed indigo (`--primary` / `--glaze`) for at most one primary CTA per surface or decision row (placed first on the left). Secondary actions use neutral clay; tertiary actions use ghost/text controls.

## Bead Law (semantic color discipline)

Every chromatic tone carries a fixed domain meaning — never use dye colors decoratively:

- **Rose (`--rose`):** Strictly for **failed work**, errors, and destructive outcomes. Never use rose for ordinary waiting items or neutral badges.
- **Ochre (`--ochre`):** Strictly for **user decisions, waiting/on-hold items, and Needs you counts** (pending approvals, questions, blocked/interrupted lanes, profile reviews).
- **Teal (`--teal`):** Quoted profile evidence, source citations, and verified source paths.
- **Moss (`--moss`):** Positive/agreed/ready/completed progress states.
- **Plum (`--plum`):** Crew updates, role/skill proposals, and agent-configuration state.

## Typography & hierarchy

- **Fraunces serif stays at display/title scale** (page titles, hero headlines). Never use Fraunces on buttons, labels, table cells, or dense operational controls — keep those in `Source Sans 3`.
- **Single scale & honest counts:** Home's badge, title fact, and Needs you count always derive from the single `attentionItems` list (`@/lib/attention.ts`). Never fabricate AI-elements widgets for unavailable data (context-window meters, fake terminal logs, fabricated plans).

## Motion & landing restraint

- **Clay that morphs:** Pressing clay compresses into the surface; frequent navigation and command palette feel instant. Respect `prefers-reduced-motion` and server-render finished state on the landing page.
- **Landing copy boundary:** Plain, warm, honest prose (no hype, exclamation marks, or "10x" claims). Never fabricate testimonials, download/user counts, ratings, press logos, or hiring guarantees. Always mark fictional example data explicitly and stay upfront about local CLI requirements, provider costs, and unsigned installers.
