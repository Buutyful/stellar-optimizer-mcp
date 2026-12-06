# TheSheetMan sheets

Two HTML pages made from the Run history, in place of calc-sheet screenshots: infographics of
team performance for the public, branded **TheSheetMan**. Nothing on them names the optimizer,
its runs or their labels: only characters, gear, rotations and numbers.

- **Team DPS** (`team-dps.html`): the best team, the best team for each number of pulls, every
  team ranked (filter by the characters in it and by pulls), and a sheet per team: damage share,
  the rotation drawn step by step, and each member's weapon, sets, main stats and Energy Recharge
  against what the rotation needs.
- **Pull priority** (`pull-priority.html`): for each character an Investment comparison measured,
  which copies to pull first (constellations and signature refinements, the most DPS per pull
  first), every copy's value on its own, the order with the team's copies too, and the same copies
  in its other teams.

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
    stellar-run-history-2026-12-06.json --out reports [--db 1] [--character Anastasya] [--account "Standard account"]
  ```

  It writes `team-dps.html` and `pull-priority.html`, linked to each other. `--character` makes a
  themed pair: every team with that character, and that character's pull priority. `--account`
  names whose inventory the gear came from, in the footer. An export has only what its runs
  recorded: older runs show no rotation or Energy Recharge target. Keep exports and sheets of a
  personal account out of git.

## How the numbers are judged

- **Shown** (ranked): Full search, the ER calculator's targets, every member with all its artifact
  pieces, and talents 10/10/10 where the run recorded them. Quick, hand-typed ER, set rules not
  recorded, talents under 10, a member without set bonus or with missing pieces: left out.
- Runs that asked the same question (team, rotation, members, constellations, settings, talents)
  count once, with their best run.
- **Pulls**: each limited 5★ counts 1 + its constellation, a limited member's signature weapon its
  refinement (as the Run history's cost filter counts it).
- **Pull priority**: each copy is measured on its own, the other members as the team started. A
  stop is the copy that adds the most per pull from where the character is (so C1 is passed
  through when C2 is worth more per pull); constellation and signature stops are then ordered by
  DPS per pull.

Runs record their talents, written rotation and each member's Energy Recharge target since
December 2026.
