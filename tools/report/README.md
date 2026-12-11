# TheSheetMan sheets

HTML pages made from the Run history, in place of calc-sheet screenshots: infographics of
team performance for the public, branded **TheSheetMan**. Nothing on them names the optimizer,
its runs or their labels: only characters, gear, rotations and numbers.

- **Team DPS** (`team-dps.html`): the best team, the best team for each number of pulls, every
  team ranked (filter by the characters in it and by pulls), and a sheet per team: damage share,
  the rotation drawn step by step, and each member's weapon, sets, main stats and Energy Recharge
  against what the rotation needs. The rotation shows what the first rotation plays before the
  loop (its opener), the actions a kit plays by itself (Danica's Entry Skill at her swap-in, Anastasya's
  Triumph when a support loop leaves right after her Burst, drawn dashed), and a note for each member whose Burst the loop leaves out (with the reason the sources
  give, for Odette and Yae Miko). **Every team tested** (`#tested`, linked from All teams) lists
  every house-standard run, not only each team's best: each rotation and set placement tried, with
  its own sheet (`#<team>-v2`, …) and a "Tested on this team" card on the team's sheet. Below them,
  the teams only the Investment comparisons measured (other constellations or refinements of a
  tested team), DPS only, played with the tested team's gear (gear chosen again can do more, most where a copy lowers the Energy Recharge a member needs).
- **Pull priority** (`pull-priority.html`): for each character an Investment comparison measured,
  which copies to pull first (constellations and signature refinements, the most DPS per pull
  first), every copy's value on its own, the order with the team's copies too, and the same copies
  in its other teams. With `--character`, the page leads with that character's **pull path**
  (below), and its own copies follow as detail.
- **Team builder** (`team-builder.html`): self-service. The reader picks a line-up (every tested
  team, filtered by member), adds constellations and signature refinements one at a time from its
  cheapest run, and reads the DPS with them: **Measured** (a run at those copies), **Estimate**
  (an Investment comparison, played with the gear of the run it started from, scaled to that
  team's best run; "likely higher" where a copy lowers a member's Energy Recharge target) or **Not
  measured** (at least the best measured team those copies can field). From the copies picked it
  lists the best next pulls, the best path (the pull path's rule, up to 10 pulls) and the most DPS
  for each number of pulls added. The page works it out in its own script from every set of copies
  measured for the line-up (`builderLineups`), so a line-up with only its own run offers nothing to
  add: run an Investment comparison on it to fill it in.
- **Takeaways** (`takeaways.html`, with `--character`): what the character's runs and comparisons
  say read together, in both roles. Headline findings first, as a list: each one a sentence that
  states it, its figure beside it and the numbers under it (constellations against the signature,
  how the role changes a copy's value, a signature that follows the character's share of the
  damage, the biggest teammate copy, a swap whose gain depends on the team, who holds a team-buff
  set best, the Energy Recharge a teammate saves). Then **What the numbers assume**: weapons at R5
  as if owned and the one the character holds in each role, artifacts, talents, Energy Recharge,
  and how long the rotations last in each role. Then the charts the findings come from: every copy
  team by team (a signature names the weapon it replaces; a hollow dot misses an Energy Recharge
  need and stays out of the range), copies against the damage share, the DPS and Support pull
  paths side by side, teammate swaps (line-ups that differ in one member; a diamond marks a swap
  that changes the character's role, kept out of the range), team-buff set holders (a gap under
  0.5% is level) and Energy Recharge needs. Each chart has its numbers folded under it. The
  findings are worked out from the data, so a finding with too little behind it is left out.

Each page is one self-contained file (pictures included, no network, light and dark, works on a
phone). The code is `libs/gi/page-team/src/runs/report` (`@genshin-optimizer/gi/page-team/report`).

## Make them

- **On the site:** Run history page › **Team DPS sheet** or **Pull priority sheet** downloads the
  page for the database shown. Runs kept before they recorded their rotation and Energy Recharge
  targets take them from their team as it is now (not when the team's rotation length changed,
  nor a target the run did not reach).
- **From an export** (Run history › Export JSON), as an agent would:

  ```
  npx vite-node --config tools/report/vite.config.mts tools/report/render.ts -- \
    stellar-run-history-2026-12-06.json --out reports [--db 1] [--character Anastasya] [--role DPS] \
    [--artifacts "KQM Standards roll values"] [--since 2026-12-06T17:00:00Z]
  ```

  It writes `team-dps.html`, `pull-priority.html` and `team-builder.html`, linked to each other, and with `--character`
  also `takeaways.html` (both roles, the same page for the DPS and the Support render). `--since`
  keeps the Takeaways to runs and comparisons found from then: give the time the weapon pool or
  rules last changed, so every number compared was measured the same way. `--character` makes a
  themed pair: every team with that character, and that character's pull priority. `--role` names
  the character's role in those teams, in the titles ("Anastasya DPS teams"): a character's DPS and
  support sheets sit side by side. With `--character`, `--role DPS` keeps only the runs where the
  character deals the most damage and `--role Support` the others, each with the Investment
  comparisons made from them, so one export makes both pairs; other text only names the sheet. `--artifacts` is the standard the artifacts follow, a tag under
  the title. Each sheet ends with "How these numbers are made": DPS, the gear (`--artifacts`), talents,
  the rotations and pulls. It names no account and no rotation source: a reader has no use for
  them. The page's `<meta name="sheetman:character|role|sheet">` tags say what it is, for
  a page that lists sheets. An export has what its runs recorded, and for the database the site showed when it was
  exported, what their teams know (the rotation, its opener, the Energy Recharge targets) under the
  same rules as the sheet buttons. Keep exports and sheets of a personal account out of git.

## How the numbers are judged

- **Shown** (ranked): Full search, the ER calculator's targets, every member with all its artifact
  pieces, and talents 10/10/10 where the run recorded them. Quick, hand-typed ER, set rules not
  recorded, talents under 10, a member without set bonus or with missing pieces: left out.
- Runs that asked the same question (team, rotation, members, constellations, settings, talents)
  count once, with their best run.
- **Pulls**: each limited 5★ counts 1 + its constellation, a limited member's signature weapon its
  refinement (as the Run history's cost filter counts it). One constellation of one free
  constellation event 5★ is free: Yae Miko C1 counts 1.
- **Pull priority**: each copy is measured on its own, the other members as the team started. A
  stop is the copy that adds the most per pull from where the character is (so C1 is passed
  through when C2 is worth more per pull); constellation and signature stops are then ordered by
  DPS per pull.
- **Pull path**: from the character's cheapest team (the free team), each step takes the pull that
  adds the most team DPS per pull: a new limited 5★, a constellation or a signature refinement,
  one to three pulls of one character or weapon (C1 then C2, or a new 5★ straight to C2). Teams come from the ranked runs and the Investment
  comparisons; each step lists the other pulls with their best team. It stops at 7 pulls, when no
  pull adds 3% per pull, or where nothing more was measured.

Runs record their talents, written rotation and its opener, and each member's Energy Recharge
target since December 2026.
