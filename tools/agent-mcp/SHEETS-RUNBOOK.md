# Runbook: a character's sheets on the standard account

How to sample one character's teams and turn them into TheSheetMan's Team DPS and Pull priority
sheets, quickly and with rotations a reader can trust. It adds to [RUNBOOK.md](RUNBOOK.md) (how to
set up a team, the house standard, the tools' errors): read that first.

It comes from the first sheet, Anastasya DPS (2026-12-06, runs r74–r101 on Database 2). The user's
review afterwards found three faults, and each section says what to do instead:

1. **It was slow:** 138 minutes, of which 80 went to 28 Full runs played one after another.
2. **The rotations were not researched per team.** They were adapted from three templates, and the
   sheet drew them in a way that looked wrong.
3. **Pull priority showed only the character's own copies** (constellations, signature). Pulling a
   new character, such as Odette C0, was worth more per pull and the page did not say so.

## 1. Before anything runs

- **Database 2** holds the standard account, with the Stellar teams named `Ana · …`. Never import
  over Database 1, the user's own account.
- **The Run history keeps 100 runs for all databases together**, so a sampling session pushes the
  user's Database 1 runs out. Before starting, check the user has a recent **Export JSON**, or that
  the history is now kept per database.
  - The Anastasya export after the path (2026-12-06) already held exactly 100 runs. Ask for an
    export as soon as a character's runs are done, and keep the file
    (`stellar-run-history-anadps-2026-12-06.json`): the next character's runs push these out.
- **Tools that answer "The tab did not answer … within 30 s"**: the site's tab is closed, asleep or
  in the background. Ask the user to bring http://localhost:4200 to the front or reload it. Don't
  wait in a loop.
- **The 4★ baseline weapons are already in Database 2** (`weapon_0`–`weapon_35`, R5, hypothetical).
  `add_weapon` takes about 10 s per call (36 calls took 6 minutes), so add only what a new member
  lacks.
- **Members:** talents 10/10/10, base constellations (limited 5★ C0, Yae Miko C1, Qiqi C2, 4★ C6).
  Run these `set_character` calls in parallel.

## 2. Rotations: a research pass before the first run

Do it once per character, for every team you will test, and show the user the table before running.

1. **List the teams** (section 4 says which), then find a source for each team's rotation, in this
   order:
   - **Gwisted team calcs for that exact team.** The character page
     (`gwisted.com/games/genshin-impact/characters/<name>`) links them. They give the rotation and
     opener the calc played, e.g. `Rotation (Danica E) > Odette EE > Yae EEE > Danica Q > Tsaritsa
     hEQ 2N3D 2N3E 2N3D N2`.
   - **KQM quick guides of each support** (`keqingmains.com/q/<name>-quickguide/`): sample team
     rotations, how often the Burst is used, Energy Recharge.
   - **`find_rotations` templates.** They come from the character pages and can differ from the
     team calcs: the Anastasya templates used `hE Q 2[N5 D] E E E` and Yae before Odette, while
     Gwisted's team calcs weave E between N3 strings and play Odette first.
   - **Only then write your own,** and mark it "own rotation" in the table.
2. **Translate the notation:** Gwisted `2N3D` is `2[N3 D]`, `hEQ` is `hE Q`, and `(Danica E)` before
   "Rotation" is the opener only.
3. **Read each member's kit** in `engine/packages/sim/src/kits/<Key>.ts`. Look for:
   - **Actions the simulator plays by itself.** Danica's Entry Skill (Will to Protect) plays when she
     is swapped in with a full Will to Cleanse. It refreshes her Storm Anchor (25 s) and puts her in
     Royal Guard. Pressing her E again ends Royal Guard and her Burst's ATK bonus. So her E belongs in
     the opener only, and the loop says just `Danica Q`.
   - **Bursts the sources skip.**
     - Odette's Q is rarely used (long animation): at most every other rotation, worth it from C4 or
       with her signature (KQM).
     - Yae plays `E E E` with no Q in these teams.
   - **Cooldowns and windows against the rotation length:** Danica's Anchor lasts 25 s, Odette's E
     has a 15 s cooldown and her Coda window is 6 s.
4. **Where sources disagree** (member order, the carry's combo), check each variant with
   `check_rotation`. Then run it on the step's best team (section 5) and keep the better one.
5. **`check_rotation`:**
   - Fix every wait of 1 s or more.
   - Read the notes. Danica's "Storm Anchor ran out before a swap-in" means her Entry Skill missed a
     loop.
6. **Supports no source covers** (for Anastasya: Beidou, Diona, Qiqi, Sucrose, Cryo Traveler as
   support):
   - Read the kit: Diona's held E, Beidou's counter, Qiqi's E and Q uptime.
   - Write the rotation, mark it "own rotation".
   - Tell the user which teams these are.
7. **Pre-release kits:** Anastasya's and Danica's patch, 7.3, releases on 2026-12-16. Until then
   every source is beta theorycrafting: say so in the report, with the sources' dates.

The table to show the user: team · loop · opener · source (link, or "own rotation") · notes, such as
"Danica's Entry Skill plays at her swap-in" or "Odette Q skipped (KQM)".

What the Anastasya pass found (2026-12-06):
- **Reading the sources:**
  - Gwisted's page is a JavaScript app. Read it in the built-in browser, and click "More Info" on
    each calc for its rotation. A character's page can use another slug than its key
    (`characters/tsaritsa`, not `anastasya`).
  - KQM had no guide yet for the new characters (404), only for Odette.
  - Reddit is blocked in both the search tool and the built-in browser. Chinese sites (bilibili,
    BWIKI, Bahamut) gave no rotation strings.
- **Gwisted's combo beat the template's on most teams.** `hE Q 2[N3 D] 2[N3 E] 2[N3 D] N2` beat
  `hE Q 2[N5 D] E E E`: +8% with Alyosha / Beidou / Qiqi, +5% with Odette / Alyosha / Qiqi, +6.4%
  with Odette / Danica / Yae. Odette before Yae (Gwisted) beat Yae first by 2%.
- **Not everywhere, so test each team:** with Danica / Alyosha / Qiqi (−2.4%) and Odette / Danica /
  Mitya (−0.1%) the template rotation stayed best. The sheet keeps the best run of each line-up at
  its constellations, whatever its rotation, so these keep their old runs.
- **KQM's support advice cost 21% here:** Beidou's 1-stack hold and Qiqi without her Burst, on
  Alyosha / Beidou / Qiqi.
- **Waits `check_rotation` found:** with Beidou or Qiqi the combo is too short for their Burst
  cooldown. `3[N3 D]` in place of the first `2[N3 D]` fixed it. One more `N2` at the end fixed
  Alyosha's Burst with Yae / Odette.
- **Danica's opener:** write `Danica E Q` together at her place in the opener, not `Danica E` first and
  `Danica Q` later (the published opener). Pressed early, her E has nothing to refresh when she comes
  back for the Burst: a round of her particles is missing and her Energy Recharge target jumps (184%
  → 120% with Alyosha / Mitya, 265% → 158% with Odette / Alyosha, 2026-12-29).
- **Danica's energy:** her Burst costs 60 and its cooldown is 18 s. Her Entry Skill drops 15 energy
  of particles once per 16 s, so it plays every loop and she needs about 130–150% Energy Recharge.
  Pressing her Skill in the loop is never needed.

## 3. Sets

**Before every run, give all four members a `requireSet`.** It keeps Full runs fast. Which set goes
on whom is decided per team, from each member's role in that team at those constellations, never
from a fixed table:

1. **Members who deal real damage wear a damage set of their own.**
   - The carry wears `DisenchantmentInDeepShadow`.
   - Odette (15–38% of the team's damage), Yae Miko (20–34%) and Mitya (9–35%) are damage
     dealers too. Odette wears Epochal Advent (`LegacyOfTheFirstChronicle`, Gwisted's pick), Vesna
     Scarlet Proof (`ScarletProof`).
   - Database 2 has no set of Yae Miko's own. DIDS lost 0.7% to TotM on her (r213), so she keeps
     TotM until a set of her own is added.
2. **Team-buff sets go on the members who deal the least damage and still trigger them:**
   - Heart of the Furnace: the wearer's own Stellar damage, or a Stellar-Conduct or Stellar Swirl
     it triggers. Danica's Entry Skill and Burst both count, and so does Alyosha.
   - Noblesse Oblige: a Burst in the rotation.
   - Tenacity of the Millelith: a Skill that keeps hitting (Qiqi, Danica).
   - Viridescent Venerer: an Anemo swirl (Sucrose).
3. **More team-buff sets than members to hold them:** first try leaving out the weakest buff.
   With Danica or Alyosha as the only low-damage member that held (Odette C0 in Epochal, no
   Noblesse: +1–2.5%). **With Qiqi as the only one it lost:** her Burst triggers Furnace once, early
   in a 20 s rotation, so its 12 s do not cover Anastasya's field time. There, Furnace on Odette
   with Noblesse on Qiqi won by 1.4–4.6% (r234 vs r233, r239 vs r238). Run both placements when
   one member must hold two roles' worth of buffs.
4. **Write the placement in a set table next to the rotation table** (section 2): member, role,
   share of damage, set, and why. Show both tables to the user before the first run.

**A constellation can change a role.** Odette C2 deals as much as Yae Miko. After a new
constellation's first run, read the members' `sharePercent` again before keeping the placement.

**Test the placement on every team where a member who deals less could hold the buff**, not only
on a step's best team. Each run's result lists `setPlacement` when a damage dealer wears a
team-buff set:
- `untested`: no run of this team at these constellations has the set on another member. Run it
  again with the set moved (`requireSet` on both members) before reporting the number.
- `beaten`: an earlier run with the set on another member did better. Report that run.
- `held`: the move was tried and lost. Keep this placement.

What went wrong on the first sheets (2026-12-06):
- "Furnace on Odette when present" came from Odette C0 runs on the four-set account, which had no
  Epochal Advent. It stayed a rule.
- In every Anastasya DPS team Odette wore Furnace, at C2 too, while Danica dealt 2–5% of the damage
  in Noblesse.
- The support sheet had already measured the move: Furnace off Odette won by 6.1% (Cryo Traveler /
  Odette / Danica) and by 3.5% (Sandrone / Odette / Danica).
- Among pure supports the placement still matters: with Alyosha / Beidou / Diona, Furnace on Beidou
  lost 5% to Furnace on Alyosha.

Measured on 2026-12-07 (runs r212–r224, Database 2, the same engine and weapons for both
placements). Old placement: Furnace on Odette. New: Epochal Advent on Odette, Furnace on Danica or
Alyosha.

| Team | Old | New | Gain |
| --- | --- | --- | --- |
| Ana C0 · Odette C0 / Danica / Alyosha | 280,456 (r224) | 284,166 (r223) | +1.3% |
| Ana C2 · Odette C0 / Danica / Alyosha | 398,520 (r220) | 400,701 (r219) | +0.5% |
| Ana C2 · Odette C2 / Danica / Alyosha | 533,523 (r218) | 545,034 (r217) | +2.2% |
| Ana C2 · Odette C0 / Danica / Yae Miko | 415,416 (r222) | 415,855 (r221) | +0.1% |
| Ana C2 · Odette C2 / Danica / Yae Miko | 561,597 (r215) | 567,792 (r212) | +1.1% |

- With Alyosha, Furnace on Alyosha (TotM on Danica) and Furnace on Danica (Noblesse on Alyosha) came
  out level: 545,034 against 544,338 at C2 / C2.
- **The gain grows with Odette's constellation:** 0.1–0.5% at C0 with Ana C2, 1.1–2.2% at C2.
- With Yae Miko, Noblesse is the buff left out.
- **Yae Miko keeps TotM:** DIDS on her lost 0.7% (r213). Her own damage rose 18%, but the team lost
  TotM's ATK.
- **Odette wears Epochal Advent:** DIDS on her lost 0.5% (r214).
- The published sheet's runs used fewer weapons (no New Bough, no Emberwell), so they sit a few
  percent below these numbers whatever the placement.

Measured on 2026-12-07 at Ana C0, Odette C0 (r227–r245), each placement on the same weapons:

| Team | Old (Furnace on Odette) | New (Epochal on Odette) | Winner |
| --- | --- | --- | --- |
| Mitya / Danica / Odette | 264,930 (r228) | 271,504 (r227) | new +2.5% |
| Mitya / Alyosha / Odette | 268,902 (r235) | 271,723 (r230) | new +1.0% |
| Yae / Danica / Odette | 305,907 (r236) | 309,209 (r231) | new +1.1% |
| Yae / Alyosha / Odette | 276,200 (r237) | 276,973 (r232) | new +0.3% |
| Qiqi / Danica / Odette | 222,191 (r241) | 225,779 (r240) | new +1.6% |
| Yae / Qiqi / Odette | 228,819 (r234) | 218,788 (r233) | **old** +4.6% |
| Mitya / Qiqi / Odette | 213,414 (r239) | 210,472 (r238) | **old** +1.4% |
| Yae / Alyosha / Qiqi (no Odette) | 206,217 (r244, Furnace on Yae) | 205,980 (r243) | level |

- **Mitya keeps TotM:** with his set left open he took TotM again (r229 = r227).
- **Without Odette, Mitya holds Furnace.** In Mitya / Alyosha / Qiqi, Furnace on Mitya (about 11% of
  the damage) with TotM on Qiqi beat Furnace on Alyosha by 1.5% at C1 and 1.4% at C2 (r249 vs
  r248, r252 vs r253). He triggers it often and loses little by wearing it.
- Mitya C1/C2 with Odette (r246–r254): the new placement gained 0.7–2.7% at Ana C0, and came out
  level at Ana C2 (529,860 against 529,939), where Odette deals only 15–17%.
- **An old run that cannot be reproduced is not a baseline:** r91 (278,174) held Anastasya at 100%
  and Danica at 105% Energy Recharge where this team now needs 135% and 137%, and it records no
  `energyNeeded`. Leave such runs out of a sheet.
- **A warm start taken from a run of the same team under other set rules** can report a
  `start.damage` the run then ends below (−0.3 to −2%, r230, r233, r236, r239, r241): the start
  was not checked against the new `requireSet`. The result itself meets the rules.

## 4. Sample along a pull path, not a grid of costs

The first sheet ran the best team for each cost (1, 2, …, 6 pulls). That grid is not cumulative:
- At cost 5 the best team had Anastasya C2; at cost 6 it had Anastasya C0 with Odette C2 and Yae C1.
  A player who pulled Ana C2 would never own the cost-6 team as measured.
- Anastasya C2 with Odette C2 was never measured, so after 5 pulls no next step could be worked out.

Instead, follow a path:

1. **Start:** the character at C0 with the free units (4★, Qiqi C2, Yae C1 counts as 1 pull).
   - Run the 3–4 most promising free teams (Full, section 5).
   - It is step 0's account and DPS.
2. **At each step, try every next pull from the current account:**
   - **A new limited 5★** in the team's weakest slot, with that line-up's rotation from section 2.
   - **One more copy of a member already in the team:** a constellation or signature refinement.
     `run_investment` from the step's best team gives these in seconds once the team has a Full run.
   - **Two-pull steps** where C1 is weak and C2 is strong: Anastasya C2, Odette C2.
3. **Keep the option with the most DPS gained per pull.** It becomes the account, and the next step
   starts from there. Keep the runner-up numbers too: the sheet shows them as alternatives.
4. **Stop** at about 7 pulls, or when the best option adds under 3% per pull.

Anastasya's path (2026-12-06, Full runs on the four-set account, researched rotations; runs
r120–r131, comparisons i12–i15):

| Step | Pull | Team | DPS | Gain |
| --- | --- | --- | --- | --- |
| 0 | free team (1 pull) | Alyosha / Beidou / Qiqi | 164,750 | |
| 1 | Odette C0 | Odette / Alyosha / Qiqi | 213,584 | +29.6% |
| 2 | Danica C0 | Odette / Danica / Alyosha | 275,587 | +29.0% |
| 3 | Anastasya C2 (2 pulls) | same | 393,202 | +42.7% (+21.3% per pull) |
| 4 | Odette C2 (2 pulls), 7 in all | same | 525,942 | +33.8% (+16.9% per pull) |

- Runners-up: step 1 Yae Miko C1 +25.2%, Anastasya C2 +23.7% per pull; step 2 Yae +25.5%,
  Odette C2 +22.4% per pull; step 3 Odette C2 +18.1% per pull, Odette C1 +13.9%, Yae +9.7%;
  step 4 Odette C1 +12.5%, Danica's signature R1 +9.7%, Yae +4.6%.
- How to run a step: Full on each new character's line-up (`run_team_optimize`), then
  `run_investment` (`budget: 2`) on the step's best team for every copy. Confirm the winner with a
  Full run at its constellations (`set_character`).
- The Pull priority sheet works the path out from the runs and comparisons (`path.ts` in the report
  code): render with `--character` and it leads with it. It needs every step's candidates measured
  from the step's account, so run the investment on each step's winner.

The best team for each cost (the Team DPS sheet's table) still comes out of the path runs and the
alternatives tried on the way.

## 5. Time

Measured on 2026-12-06 (Anastasya):
- 28 Full runs took 80 minutes, 2–7.5 minutes each, one after another.
- A rerun of a team with one changed constellation took 1.5–2 minutes, against 3–4 minutes cold: the
  warm start reuses earlier builds. Keep one team per line-up and rotation.
- Everything else (opening teams, options, constellations, rotation checks) took about 7 minutes.

What to do:
- **Fewer runs:** the path (section 4) tests only the next pulls from where the account is.
- **Keep only the sets the runs use in Database 2** (measured below: Full runs 2.7–7× faster, same
  DPS). With `requireSet` on all four, a build's four set pieces are its flower, plume, sands and
  circlet, and its 5th piece is always a Lavawalker goblet, so no other piece can enter a build.
  - `generate.ts --sets DisenchantmentInDeepShadow,HeartOfTheFurnace,NoblesseOblige,TenacityOfTheMillelith --four-star none`
    writes 1,272 artifacts: the full account's pieces for these sets, and its goblets.
  - Put Database 2's weapons in the file too, or the import removes them: `--with` an export of
    Database 2, or the `list_weapons` rows (minRarity 1) with their ids. Then `import_database` it
    while the site shows Database 2 (`stellar_status`). Characters, teams, the Run history and the
    36 hypothetical weapons stay.
  - A character whose runs need other sets (another DPS set, Instructor on a support) needs them
    added to `--sets` first.
- **There is one search now** (since v2; it was Quick and Full). Times and the word "Full" below are
  from before: on the four-set account a cold Full run took 30–50 s.
- **The path's runs (2026-12-06):** 12 Full runs and 4 investments took 12 minutes on the
  four-set account. A Full run starting warm took 8–40 s, a new line-up 40–50 s, and
  `run_investment` with `budget: 2` about 30 s.
- **Run the setup calls in parallel** (`check_rotation`, `open_team`, `set_character`,
  `team_options` on different teams), and do the rotation pass (section 2) before the first run, not
  between runs.
- **Write the results here** (minutes per run, account size), so the next character
  starts from numbers rather than guesses.

### Measured: Quick against Full (2026-12-06, Anastasya, Database 2)

Cold runs (`cache: "off"`), `requireSet` on all four, the standard account (10,936 artifacts):

| Team | Quick | Full | DPS (both) |
| --- | --- | --- | --- |
| Anastasya C0 · Alyosha / Beidou / Qiqi | 118 s | 204.5 s | 152,548 |
| Anastasya C0 · Odette / Danica / Alyosha | 117.4 s | 176.3 s | 259,011 |
| Anastasya C0 · Odette / Danica / Yae Miko C1 | 98 s | 130.4 s | 284,128 |

- **The gap is 0.0%** on all three: with a set rule on every member, Quick finds the same builds.
- **Quick saves only about a third** (5.6 against 8.5 minutes for the three). The big saving is
  running fewer teams (the path), not Quick.

### Measured: the four-set account (2026-12-06, Anastasya, Database 2)

Cold runs (`cache: "off"`), `requireSet` on all four, 1,272 artifacts against 10,936:

| Team | Full, 10,936 | Full, 1,272 | Quick, 1,272 | DPS (all) |
| --- | --- | --- | --- | --- |
| Anastasya C0 · Alyosha / Beidou / Qiqi | 204.5 s | 28.8 s | | 152,548 |
| Anastasya C0 · Odette / Danica / Yae Miko C1 | 130.4 s | 47.8 s | 24.4 s | 284,128 |

- Same builds and DPS: the pieces taken out could never enter a build under these set rules.
- Full is 2.7–7× faster, so the path's runs go straight to Full.

## 6. Pull priority: what the sheet should say

- **A pull is a pull,** whether it is a new character (horizontal) or a copy (vertical):
  constellation, signature refinement. Rank them together by DPS gained per pull from the reader's
  current account.
- **The page leads with the path from the free team** (section 4): each step's pull, its gain, and
  the alternatives at that step.
- **The character's own copies come after,** as detail: each copy's value on its own, and in the
  other teams.
- **Counting:** each limited 5★ is 1 + its constellation, and a signature counts its refinement.
  One constellation of one free-constellation 5★ is free (Yae Miko C1 = 1). Standard-banner Qiqi
  counts 0.

## 7. The sheets themselves

- **Rotation drawing:** the Team DPS sheet draws the opener's steps before the loop, Danica's Entry
  Skill at her swap-in (dashed: it plays by itself), and a note for each member whose Burst the loop
  leaves out.
  - A loop drawn alone, with `Danica Q` and no E, looked wrong to a player who knows the kit (the
    user's review).
  - A new kit with an action that plays by itself, or a Burst the sources skip, goes in
    `AUTOMATIC` / `BURST_LEFT_OUT` in the report's `rotation.ts`.
- **Export with Database 2 shown:** Export JSON fills the shown database's older runs from their
  teams (rotation, opener, Energy Recharge targets), as the sheet buttons do.
- **Render from an export:** [tools/report/README.md](../report/README.md) shows how, with
  `--character <Key> --role DPS --db 2 --artifacts "KQM Standards roll values"`. The sheets name no account and no rotation
  source (the user, 2026-12-07: of no use to a reader).
  - **One sheet per role.** A character's DPS teams and its support teams are two sheets (the
    user's review: "this is the Anastasya DPS sheet, we'll have the supp sheet aside"). `--role`
    goes in the title ("Anastasya DPS teams") and on the home page's card.
  - **A Takeaways page per character** (`takeaways.html`, written with `--character`): findings read
    across both roles, with the charts they come from (the user, 2026-12-07: "a data analysis page",
    insights such as a copy worth more when the character is invested more). Render it with
    `--since` set to the time the weapon pool or rules last changed (Anastasya:
    `2026-12-06T17:00:00Z`), so every number it compares was measured the same way. The same page
    goes in both the DPS and the Support folder.
  - **Every run shows.** The Team DPS sheet's "Every team tested" view lists each house-standard run
    (other rotations, other set placements) and the teams the Investment comparisons measured, so
    variant runs are worth keeping in one team (the user: showing only each team's best wasted
    them). Quick runs still stay out.
  - **Say the standard on the sheet.** `--artifacts` is a tag under the title and the Gear line of
    "How these numbers are made". "KQM Standards roll values" is true of the standard account: KQM's
    average roll values, on pieces as the game makes them (31 useful rolls a set, against about 28
    in KQMS, [tools/standard-account/README.md](../standard-account/README.md)).
- **Check the result before handing it over:**
  - The best team for each cost.
  - The cost tooltips (Yae "C1 free").
  - Every team's rotation against the table from section 2.
  - **Look at the pages at desktop and phone width** (1200 and 390 px): the phone width found two
    layout faults in the first pass (a squeezed pull path row, a table header out of line).
    - The built-in browser pane opens a `file://` page of a few hundred KB and can emulate a width
      (`resize_window` 1280 or the mobile preset); a script there can list what overflows the
      width. It failed on the 2 MB Team DPS page. For that one, serve the folder on localhost (a
      few lines of `node:http`) and take full-page screenshots with Playwright's headless shell:
      `"$LOCALAPPDATA"/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell.exe --hide-scrollbars --window-size=390,2600 --screenshot=<png> <url>`.
      Edge's `--headless=new` lays a page out at 500 px at least, so a 390 px shot from it is cut.
    - A team's sheet opens at `team-dps.html#<team id>`, such as `#anastasya2-danica0-odette2-yaemiko1`.
  - **Then the site's home page** (`build-index.mjs` in the site folder): the card reads the
    sheet's `<meta name="sheetman:…">` tags and saves the best team's portraits.
- **Publishing the sheets is the user's own setup,** outside this repo: ask, or see the agent's
  memory.

## 8. Checklist

1. Recent Run history export; site tab connected; Database 2 with only the sets the runs use
   (section 5).
2. Rotation table with sources, shown to the user.
3. `requireSet` on all four, every run, placed by role (section 3), with the set table shown to the
   user. Read `setPlacement` in every result.
4. Path: step 0, then each step's candidates (Full, and `run_investment` on the step's best team),
   the winner confirmed at its constellations, alternatives kept.
5. `compare_runs` for each step; report the best run, with warnings and notes.
6. Reset constellations to the base and remove `add_weapon` what-ifs.
7. Export with Database 2 shown, render with `--role` and `--artifacts`, check at both widths, then
   hand the sheets over; publish only on the user's OK.
8. Write any new timing or rotation lessons into this file.

## 9. A support sheet: what Anastasya Support taught (2026-12-06)

Teams where Anastasya supports a Stellar-Conduct or Stellar Swirl carry (Vesna, Sandrone, Mitya,
Cryo Traveler): 17 line-ups, runs r132–r162, comparisons i16–i21.

- **One export holds both sheets.** `--role Support` keeps the runs where the character is not the
  top damage dealer, `--role DPS` the runs where it is, and each Investment comparison goes with
  the role of the run it started from. Any other `--role` text only names the sheet.
- **Rotations:**
  - Gwisted's character page has a "Support" build role with its own team calcs. Anastasya
    supports with `tE Q`.
  - Her kit then plays **Triumph by itself** when she is swapped in, once the Love Sealing her
    Burst left has ended. `check_rotation` lists it as "Anastasya Entry", and the sheet draws it
    dashed. A DPS loop that stays on the field after her Burst spends it on a written `E`.
  - **Her Burst cooldown (about 18.5–20 s) sets the loop's length.** A shorter loop makes her `Q`
    wait: lengthen the carry's string. For Cryo Traveler, `E 2[N2 CA] Q D 2[N2 CA]`, or `3[N2 CA]`
    with Beidou, Qiqi or Alyosha, whose Bursts also waited.
  - **Mitya's notation:** Gwisted's `hE 4CQ 5C` is a Charged Attack firing 4 Beacons, then `Q`, then
    one firing 5: the Special Charge spends every Beacon. Read as `4[CA]` the loop lasted 32 s. The
    loop that played cleanly was `hE CA Q CA N2 CA` (19.3 s).
- **Sets:**
  - Vesna wears Scarlet Proof (`ScarletProof`). Epochal Advent's key is
    `LegacyOfTheFirstChronicle`; Gwisted puts it on Odette when she is in the team.
  - Database 2 was generated again with six sets (`--sets` plus these two): 1,692 artifacts. The
    1,272 earlier pieces came out identical, so the earlier runs stay comparable.
  - **Test the placement where the sources differ.** With Cryo Traveler / Odette / Danica,
    Gwisted's Furnace on Anastasya and Epochal Advent on Odette beat the swap by 6.1%. With
    Sandrone / Odette / Danica, Gwisted's own swap (Furnace on Odette) lost 3.5% to it.
- **Free signatures:**
  - **The Traveler's Exaiphanes Blade costs no pull** (the user's call: R5). Add it before the Cryo
    Traveler runs. Without it the first pass measured every Cryo Traveler team 7–11% low and had to
    run them again.
  - `run_investment` lists it under `signatures`, at R5 in the base. The pull path used to drop every
    team of such a comparison; `path.ts` now counts only a change from the base.
  - **Keep it on the Traveler:** `memberWeapons: { Odette: { exclude: ["ExaiphanesBlade"] } }` on
    other teams with a sword user. Odette took it in a DPS team.
  - The Run history cannot delete a run. Render from a copy of the export without the runs and
    comparisons measured with the wrong setup (here r160, i16, i17), and tell the user which.
- **Time (six-set account):**
  - 31 Full runs and 6 investments took 38 minutes, including the Cryo Traveler runs done again.
  - A Full run took 22–75 s.
  - Vesna's line-ups started cold took 85–220 s (4 rounds).
  - `run_investment` with `budget: 2` took 30–60 s.
- **The Run history keeps 100 runs:** at r162 it held r63 onward. Ask for the export before
  another long session pushes out runs a sheet needs.
