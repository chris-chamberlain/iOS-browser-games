# Table Pot

A lightweight, offline-first **tabletop poker pot & chip tracker** built to sit flat in the middle of the table on an iPhone or iPad, where the dealer runs all bets and phase transitions from one upright control dock and every player can clearly see how much they have **in the pot**.

## Tabletop & Dealer-Driven Features

- **Display-First `IN POT` Seat Cards**:
  - Every seat card puts **IN POT** front and center in large tabular type, tinted with that player's color once chips go in, alongside a clear `+X to call` badge during betting and remaining stack/dots/wins below.
  - Zero cluttered or upside-down bet buttons on the seat cards — tap any seat to select it in the Dealer Dock.
- **Fits on One iPhone or iPad Screen (Zero Horizontal Scroll)**:
  - **Across (`⇅`, default):** Top two seats rotate `180°` to face players across the table, bottom two seats stay upright, and the center table band sits in the middle with a mirrored pot/phase readout facing across the table. Works cleanly on iPhone portrait (`390×740`) as well as iPad and desktop.
  - **4-Sides (`✥`):** Seats face North (`180°`), East (`-90°`), South (`0°`), and West (`+90°`) on tablets/desktops (automatically falls back to `Across` on narrow phones).
  - **Flat (`▤`):** All four seats upright beneath the center table.
- **Upright Dealer Control Dock**:
  - Operates exclusively from the upright center dock — quick chip buttons (`+1`, `+5`, `+10`, `+25` or preset stakes) keep the selected seat active so multi-chip raises are effortless.
  - Adapts automatically to the active phase: `Call +X` / `Check` / `Next Seat →` / `All-In` / `Fold` during betting, `Keep 5` / `Swap 1–4` during **Draw**, and one-tap **Wins** / **Split / Pick** during **Showdown**.
  - Quick **+ Refill** and **Edit** buttons sit right on the dock header for the selected seat.
- **Step-by-Step 5-Card Draw Phases** (also switchable to **Texas Hold'em** or **Free Play** in Setup):
  1. **Ante** — One-tap `Collect Ante (+5) →` (or add individual antes from the dock).
  2. **Deal** — Highlights the rotating Dealer button (`D`) and reminds players to deal 5 secret cards clockwise.
  3. **Bet 1** — Tracks bets, calls, raises, and checks across all four seats.
  4. **Draw** — Records `Keep 5` or `Swap 1–4` badges right on each player's seat card.
  5. **Bet 2** — Final betting round with phase bets reset and hand pot totals intact.
  6. **Show** — One-tap winner award or split pot, automatically passing `D` clockwise for the next hand.
- **Built-In Poker Hand Rankings (`🃏 Hands`)**: Visual `#1 Royal Flush` → `#10 High Card` cheat sheet with color-coded mini cards so kids can check what beats what.
- **Flexible Currency & Safety Nets**: Switch between **Play Chips (🪙)**, **Gold Stars (⭐)**, and **Dollars ($)**; includes multi-step **Undo**, **Scores & Hand History**, confetti celebrations, synthesized Web Audio sounds, and offline `localStorage` persistence.
