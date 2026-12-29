# Runbook: team tests with the stellar-optimizer MCP

What worked, and what went wrong, when an agent ran team tests with these tools. Read it before
a session that runs Team optimize or Investment comparisons for the user. The tools themselves
are described in [README.md](README.md).

## 1. Before the first call

- **The site must be open in a regular browser.** Start it with `yarn nx serve frontend`, or
  `npx nx serve frontend` where yarn is not on PATH. Then ask the user to open
  http://localhost:4200 in Chrome, Edge or Firefox. The Claude desktop app's browser pane cannot
  run Team optimize: its workers are blocked there. Until a tab connects, every tool answers
  "No Stellar Optimizer tab is connected".
- Call `stellar_status` first. An empty database needs `import_database` with the user's export
  file. Keep that file out of git.
- **Call `list_teams` before `open_team`.** Reuse a team that already has the same members and
  rotation (change its options with `team_options` instead of opening a copy): one team per
  line-up keeps its results and Run history together. An earlier session opened three teams with
  the same four members. Only a different rotation needs a new team.
- **Use character keys, not nicknames or other spellings.** `Aliosha` fails; the key is
  `Alyosha`. Take keys from `list_characters`. Rotation text also takes nicknames, such as
  `Tsaritsa` for Anastasya; the tool arguments do not.

## 2. Set the team up

The house standard for numbers reported to the user:

1. **Use a theorycrafting rotation, not just the site template.**
   - Look for the team's rotation online (Gwisted / KQM community calcs: the site's templates
     come from them), or start from `find_rotations`.
   - Run `check_rotation` with the constellations you will test, and fix every warning and
     every wait of a second or more. Reorder the steps, or mark not-ready actions `E?` / `Q?`.
     A rotation too short for a cooldown waits where it loops: with `2[N5 D] N3 D`, Mitya's E
     at the loop was not ready yet, and `3[N5 D]` played cleanly.
   - Only then call `open_team` with the rotation.
   - **Then `search_rotations` on that team** (since v2 the site has no templates of its own: this
     is how it finds rotations). Set the team's options first, as the search plays with them. Read
     what it finds as a player would (aura order, who catches whose particles) before opening a
     second team with it, and compare both with `run_team_optimize`. A search finds its opener as a
     short "X E" set-up: write the whole first rotation out before reporting. A second search from the
     winner, with the best sets, shows whether it has settled (2026-12-29: +0 to 1%). Runs take about
     5 s since v2, so test every set placement; a search takes its `seconds`, one at a time.
   - **Cryo Resonance** is not counted for a team with two Electro members (the user's rule:
     "it's just never active"). `open_team` does it; for an older team pass
     `cryoResonance: false` to `team_options`. Don't compare a run with it to one without.
2. **Set every member's talents to 10/10/10** with `set_character`. A character the user owns
   needs `confirm: true`, and you must ask the user first.
3. **Set constellations to what the user has.**
   - A character the user does not own still exists in the database: a team import added it,
     sometimes at C2. Set it to C0 (or what the user says) before the run. No confirmation is
     needed.
   - `set_character` returns `owned` and the before/after values: check them.
4. **Choose the team options** with `team_options`:
   - `optimizeWeapons: true`.
   - `useOtherCharacters: true` when the user says to use everyone's artifacts, or when the set
     a member must wear sits on a character outside the team. Say plainly which pieces were
     borrowed (`movedFrom` in the result).
   - `energy: "auto"`.
   - `requireSet: { Member: "SetKey" }` for a 4-piece the team must have, such as
     `HeartOfTheFurnace` on one support. To clear the rule, pass `null` for that member.

## 3. Run and read the results

- **Give every run a `label`** that names the scenario, for example
  "T10 Mitya DPS: Furnace Odette". The label shows in `compare_runs` and on the Run history
  page.
- **Wait times:** a cold run took 30–75 s here (with the Full search of before v2, now the only
  one); use `waitSeconds: 900`.
  `run_investment` with `budget: 6, top: 3` takes longer; use `waitSeconds: 1200`.
- **The cache** (`cache` on `run_team_optimize`, README "Team optimize caches its work"):
  - Cached and warm-started numbers count as house-standard numbers. A result with
    `cache.hit: "exact"` is the earlier run's answer to the same question, with its `runId`.
  - Read `start` in the result: `kind: "warm"` means the run began from builds earlier runs
    found (`from: "team"` or `"members"`, and for whom), at `start.damage`; it should never end
    below that. One case did (2026-12-07): a start from the same team under different set rules.
    When a result ends below `start.damage`, run it again with `cache: "refresh"` before
    reporting it.
  - Use `cache: "off"` only for a cold reference run (a timing baseline, or to check that a
    warm start did not hide a better team), and `"refresh"` to search again without the kept
    result. `clear_cache` is rarely needed.
- **Check each member's sets in the result.** A set rule used to pass with an empty build: the
  member got no artifacts and there was no error. That bug is fixed in `meetsSetRules`, but a
  member with `no set bonus` or missing pieces still means something is wrong.
- **Read `setPlacement` in the result.** It lists each member that deals 10% or more of the team's
  damage while wearing a team-buff set (Furnace, Noblesse, TotM, VV…), when another member deals
  much less and could hold it:
  - `untested`: no Full run of this team at these constellations has tried the member out of that
    set. Run it again with the set moved before reporting the number.
  - `beaten`: such a run did better (`tried.runId`). Report that one.
  - `held`: the move was tried and lost.

  How to place sets in the first place: [SHEETS-RUNBOOK.md](SHEETS-RUNBOOK.md) section 3.
- **Errors that are answers:**
  - `setRulesUnmet: [Member]`: the account has no valid 4-piece of that set for the member (it
    happened with Instructor). Tell the user; don't loosen the rule silently.
  - `requirementsUnmet`: the member's Energy Recharge minimum can't be reached. It comes with an
    `alternative`. Propose it, or run again with `onUnreachable: "relax"` and say so.
  - The notes `ownWeaponNotAllowed` / `keptWeaponNotAllowed` are normal for members the user
    does not own.
  - "The page is still playing the rotation again at the new constellations", again after a
    minute: the page shown when `set_character` ran has not replayed its rotation (it happened
    with an Investment comparison open, and `show_team` of the same team did not help). Run
    another team first, then this one again.
  - The tab closed or reloaded during a run, or `team_options` timed out: call `stellar_status`,
    apply the team's `team_options` again so you know they are in place, and run again. A run that
    finished before the reload comes back from the cache (`cache.hit: "exact"`), so nothing is
    lost.
- **Report the best run, not the last one.** Team optimize improves one member at a time, so a
  run with more rules can beat one with fewer. Call `compare_runs` with the `runIds` of the
  scenarios, and report the run it marks `best` and the `vsBestPercent` of the others.
- **Never invent numbers.** Quote what the tools return, warnings and notes included.

## 4. Test scenarios one change at a time

- **Placing a 4-piece support set:** run once with the set on each candidate member, then once
  with no rule (`requireSet` cleared). If the run without the rule picks the same placement,
  it's confirmed. Compare everything with `compare_runs`.
  - Heart of the Furnace triggers only when its wearer deals Stellar damage or triggers
    Stellar-Conduct / Stellar Swirl (it gives the party +50% Stellar reaction damage for 12 s).
    Its best holder is the member who triggers it reliably and loses the least personal damage
    by wearing it.
  - A user's hunch ("Valeriy doesn't do many reactions") is worth testing, not assuming. In one
    test, Furnace on Valeriy was still best by about 2% over the next holder, and about 9% over
    no Furnace.
- **When a result looks wrong** ("why does the DPS-Mitya team do less?"), check the kits before
  you blame the optimizer:
  - Some constellations and passives mostly help other members. Mitya's C1 and C2 are built
    to buff the on-field carry, so in that test Mitya did better as a support than as the DPS.
  - Weapon passives can have conditions the rotation never meets. Tome of the Eternal Flow's
    Charged Attack bonus needs HP changes, so Kagura's Verity beat it on Mitya.
  - Read the per-member `dps` and `sharePercent`, and run the variant that isolates the doubt.
- **Investment (which pulls to buy):** `run_investment` comes after a Full run on the base team.
  - A pull is one constellation or one signature refinement. The 50/50 and pity are not counted.
  - Report each budget's best path, and say when a path is marked `requirementsUnmet`.
  - Every member keeps the artifacts and weapon the base run found, so a gain is what the copies
    add with that gear. It is within 0.5% of a Full run at those copies, except where a copy
    lowers a member's Energy Recharge target: the path or copy then carries
    `energyRechargeLowered` (`from% → to%`), and the kept gear still carries the old target.
    Confirm those with `run_team_optimize` at those constellations before ranking them (Mitya
    C1: +25% compared, +43% Full).

## 5. Leave things as you found them

- Put back the base settings when you're done: the `requireSet` the user chose, and the
  constellations of characters the user does not own.
- Call `remove_weapon` with `allHypothetical: true` after what-ifs with `add_weapon`.
- Tell the user which teams you created (`open_team`) and which characters you changed.

## 6. Where the results live

- Runs and comparisons are kept in this browser's localStorage (`agentRuns`): the latest 100
  runs and 50 comparisons. They are **not** in the site's database or its export.
- The Run history page (http://localhost:4200/#/teams/runs) shows them all.
  - Filters: team, and current team cost. The cost counts limited 5★ characters as
    1 + constellation, plus members' signature weapons at their refinement. The free
    constellation event gives one constellation of one of its 5★ (Yae Miko C1 counts 1, not 2).
    Within one cost, runs are sorted by DPS.
  - **Export JSON** saves everything to a file; **Import JSON** adds back what is missing.
    Suggest an export after a long session.
- `compare_runs` without `runIds` lists only the latest 40 runs. Ask for older ones by id.
- Team optimize's cache (kept results, the build library, kept solves) is in this browser's
  IndexedDB `stellar-opt-cache`, also outside the site's database. **Clear optimizer cache** on
  the Run history page, or `clear_cache`, empties it; the Run history stays.

## 7. Sheets for the user (TheSheetMan)

- To sample a character's teams for its sheets, follow [SHEETS-RUNBOOK.md](SHEETS-RUNBOOK.md): the
  rotation research pass, the pull path, and what took time on the first sheet.

- To show results as a page rather than numbers in chat, make TheSheetMan's Team DPS and Pull
  priority sheets ([tools/report/README.md](../report/README.md)): ask the user for a Run history
  export (Export JSON), then render it with `tools/report/render.ts` (`--character Key` for a
  themed pair, such as every Anastasya team). The site's Run history page has the same sheets as
  buttons; they also fill older runs' rotations from the teams.
- The sheets are public infographics: they show only house-standard runs, and never the run
  labels or team names (labels are still how you and `compare_runs` tell scenarios apart).
- A run records its written rotation and each member's Energy Recharge target, which the team
  sheet shows: keep one team per rotation (section 1), so a team's rotation is the one its runs
  played.
- An export and its reports hold the user's account: keep them out of git. On the user's
  machine `.git/info/exclude` lists `Database_*.json`, `stellar-run-history-*.json` and
  `/reports/` (the script's default output).

## 8. The standard account

- For numbers that compare teams fairly (not the user's own luck), run them on the **standard
  account**: every set holds the same generated artifacts, at the site's Good tier (2.7–9% above
  KQM Standards). How it is built, and how it compares: [tools/standard-account/README.md](../standard-account/README.md).
- Make it with `tools/standard-account/generate.ts` (`--with <export>` keeps the user's characters
  and weapons). The user imports it into an **empty database** (Database 2–4 on the site): never
  call `import_database` with it on the user's own database, which it would replace.
- In results, a Lavawalker goblet is the standard goblet (all goblets are in that set), not a
  broken set: count the member's sets without it.

## 9. If you change the code

- `engine/` has its own rules in `engine/AGENTS.md`: a changelog line per change, a test for
  every bug fix, biome formatting, no comments that narrate the code.
- **Tests:** run vitest from the library's folder (`libs/gi/page-team`, `libs/gi/ui`) or the
  engine package's folder.
  - On Node 25 or later, set `NODE_OPTIONS=--no-experimental-webstorage`, or jsdom tests fail on
    `localStorage`.
  - New jsdom tests stub `localStorage` themselves (see `agent.test.ts`).
  - jsdom's `File` has no `text()`.
- **Windows checkout (`autocrlf=true`):** biome reports every CRLF file. Format only the files
  you changed: pipe their LF content through `npx biome check --write --stdin-file-path=<path>`.
- **MCP server changes:** a change to `tools/agent-mcp/src/main.mts`, such as a tool's
  description or a new option (`cache`, `clear_cache`), takes effect when the MCP server
  restarts.
