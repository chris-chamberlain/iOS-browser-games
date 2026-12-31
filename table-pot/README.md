# Table Pot

A simple, offline-first **5-Card Draw pot & chip tracker** built to sit flat in the middle of the table on an iPhone or iPad, where the dealer runs bets and phases from one upright dock and every player can clearly see how much they have **in the pot**.

## Features

- **Uncluttered `IN POT` Seat Cards**:
  - Each seat displays the player's avatar, name, big **IN POT** total (tinted with their color once chips go in), remaining stack, and wins.
  - Shows a `+X to call` badge during betting when behind the high bet, and `Folded` when folded. Tap any seat to select it in the Dealer Dock.
- **Middle-of-the-Table Views**:
  - **Across (`⇅`, default):** Top two seats rotate `180°` to face across the table, bottom two seats stay upright, with a mirrored pot/phase strip facing across the table. Fits cleanly on iPhone (`375×667` / `390×740`), iPad, and desktop.
  - **4-Sides (`✥`):** Seats face North (`180°`), East (`-90°`), South (`0°`), and West (`+90°`) on tablets/desktops (automatically falls back to `Across` on narrow phones).
  - **Flat (`▤`):** All four seats upright below the center table.
- **Simple 6-Phase 5-Card Draw Flow** (no swap or turn-order bookkeeping):
  1. **Ante** — One-tap `Collect Ante (+5) →` (or `Skip Ante →`).
  2. **Deal** — Calm reminder to deal 5 secret cards each.
  3. **Bet 1** — Upright Dealer Dock with quick chip buttons (`+1`, `+5`, `+10`, `+25` or preset stakes), `Check →` / `Next →` / `Call +X`, `All-In`, `Fold`, and `+ Refill`.
  4. **Draw** — Simple reminder step while players swap physical cards with the dealer (no app swap tracking).
  5. **Bet 2** — Final betting round with phase bets reset and hand pot totals intact.
  6. **Show** — One-tap `<Player> Wins` or `Split Pot` award flow.
- **Extras Kept Lightweight**: Built-in **Hand Rankings (`🃏 Hands`)** visual cheat sheet (`#1`–`#10`), **Scores & Hand History (`🏆 Scores`)**, multi-step **Undo**, **Play Chips / Dollars ($)** toggle, optional **Sound effects** in Setup, confetti win celebration, and offline `localStorage` persistence.
