# Changelog

Newest first. One line per change: `- <local time with offset> · <commit> · <scope>: <summary>`.
See AGENTS.md for the rules.

- 2026-12-01 00:11 +05:30 · pending · sim: one annulusHitChance instead of two same-named copies (geometry.ts and kits/common.ts, the same math with different argument orders); the kept one takes |distance| and clamps acos and sqrt like the kits' copy did, equal to both on 526k checked inputs; Ganyu and Emilie now call it
- 2026-12-01 00:02 +05:30 · pending · engine: Team optimize, KQM and rotation search moved out of gi/ui into packages sim, energy, team, optimizers/team, optimizers/kqm, optimizers/rotation and worker-env, with 219 tests and their fixtures; each package exports only what other packages and the site use (346 names, from 440+ in the old barrel)
- 2026-12-01 00:02 +05:30 · pending · engine: tools/typecheck.mjs fails a package only on errors inside the engine while site libraries are still type-checked through it; tools/gen-kit-index.mjs replaces tools/scripts/gen-rotation-kits.mjs; the kit guide is packages/sim/AGENTS.md
- 2026-12-01 00:02 +05:30 · pending · optimizers/team: removed the dev-only solve profile (its timers ran on every solve, evaluation and problem build) and a dev-only solve log
- 2026-12-01 00:02 +05:30 · pending · optimizers/kqm: removed an unused variable in the weapon search and a test line logging a global nothing sets
- 2026-12-01 00:02 +05:30 · pending · energy: the ER calculator's per-character help text is UI copy and moved to the site (page-team)
- 2026-12-01 00:02 +05:30 · pending · sim: removed section banners in reactions.ts
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: Team optimize code has no import cycles left and no import against the planned package layers: energyCalc split (energyWeapons, energyParticles), particle data, Frostbreath and Hexerei moved into the rotation simulator, team members, tab enemy, team replay, database snapshots and the worker setup in files of their own, KQM sensitivity split from Team optimize's
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: KQM runs take their problem builders as `builders` (the worker pool is `kqmBuildWorkers`) instead of kqm.ts importing the pool; the four main-thread callers pass it, the investment worker and tests build inline as before
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: removed an orphaned Favonius comment left without its code in energyCalc
- 2026-11-30 23:14 +05:30 · 53155540 · engine: the Team optimize code no longer imports gi/ui: getCharDataBundle moved to gi/sheets, getBuildTc*Data and a JSX-free statFilterToNumNode to gi/wr, RollSize to gi/util
- 2026-11-30 23:13 +05:30 · 53155540 · fight: Stygian bosses, seasons and the fight-time model moved here from gi/ui (components/enemy), with their tests; its public API lists only what the site uses
- 2026-11-30 23:13 +05:30 · 53155540 · engine: repo root with AGENTS.md, strict Biome and TypeScript rules, tools/check.mjs (allowed dependencies, import cycles, file sizes, comment rules, changelog) and tools/changelog.mjs (commit stamps)
