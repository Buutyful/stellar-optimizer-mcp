# Changelog

Newest first. One line per change: `- <local time with offset> · <commit> · <scope>: <summary>`.
See AGENTS.md for the rules.

- 2026-12-01 01:48 +05:30 · pending · energy: energyCalc.ts (2,473 lines) split into the calculator (energyCalc, 681 lines), calculatorSettings, weaponTriggers, kitEnergy, rotationEnergy and trackedEnergy; no energy file is over 800 lines
- 2026-12-01 01:48 +05:30 · pending · sim: simulate.ts (3,031 lines) split: result and frame types (simulationTypes), attacks and buff states from a simulation (rotationAttacks), seeded samples (rotationSamples), frame defaults (actionFrames); simulateRotation stays in simulate.ts (2,044 lines)
- 2026-12-01 01:48 +05:30 · pending · engine: tools/check.mjs also fails when a file on the size baseline shrinks, so its entry is lowered and it cannot grow back
- 2026-12-01 01:09 +05:30 · a13747c0 · sim: parse.ts (1,295 lines) split into rotationMembers, parseActions, rotationWords, rotationSpans and everyNth; parse.ts keeps parseRotation and the steps (287 lines)
- 2026-12-01 01:09 +05:30 · a13747c0 · team: objective.ts (1,244 lines) split into attackSegments, teamSources and teamRotationHits; objective.ts keeps the rotation nodes and damage (413 lines)
- 2026-12-01 01:09 +05:30 · a13747c0 · optimizers/rotation: rotationSearch.ts's edit vocabulary moved to rotationEdits (rotationSearch.ts 411 lines); the curated constellation hints moved to curatedConsHints (consRotationHints.ts 617 lines)
- 2026-12-01 01:06 +05:30 · da833f0d · optimizers/kqm: kqm.ts (3,576 lines) split into kqmTypes, kqmSettings, kqmArtifacts, kqmWeapons, kqmSpace and kqmTeam; kqm.ts keeps the search (runKqm); it no longer passes gi/solver's roll constants and types through, and uses gi/db's TeamOptBuffState instead of its own copy
- 2026-12-01 01:06 +05:30 · da833f0d · engine: Biome's unused-import fix is a safe fix, so biome check --write removes unused imports
- 2026-12-01 01:01 +05:30 · 56a1ceeb · optimizers/team: solve.ts (3,943 lines) split: result and session types (solveTypes), rotation evaluation (evaluate), artifact-set rules (setRules), gear and state helpers (teamState), solve memo and keys (solveMemo); optimizeTeam stays in solve.ts (3,186 lines) until its closures get a run context
- 2026-12-01 00:57 +05:30 · 7b6e58d4 · fight: stygianFights.ts (2,381 lines) split into fightTypes, cycles, the shared fightModel and one file per boss under bosses/; stygianFights.ts keeps the registry and entry points (205 lines)
- 2026-12-01 00:54 +05:30 · 2e19324a · sim: kit state is typed: KitModel<S> takes it from the kit's init, its callbacks are method signatures, and every kit is written as defineKit(Ellipsis) (131 kits, 7 test probes); no any is left in sim, and Mavuika's file is one line longer from the wrapper
- 2026-12-01 00:38 +05:30 · 445597ec · engine: every package type-checks clean, tests included (106 errors that were never checked on main, 103 of them in tests); tests compile against ES2024, library code keeps the site's target
- 2026-12-01 00:38 +05:30 · 445597ec · engine: the engine tsconfig compiles JSX while site sheets (.tsx) are type-checked through it, so their documents keep their types; tools/check.mjs rejects .tsx files in packages
- 2026-12-01 00:38 +05:30 · 445597ec · optimizers/team: one allowedSetCounts(exclusion, setKey) for the four artifact-set exclusion lookups (one of them indexed without the key cast)
- 2026-12-01 00:38 +05:30 · 445597ec · team: the Doom stage 1 Cryo test returned early and asserted nothing (its rotation never reaches Doom); it now plays the Doom rotation and passes; a KQM test's early return is an assertion
- 2026-12-01 00:38 +05:30 · 445597ec · engine: gi/db exports TeamOptBuffState, used in TeamOptAttack
- 2026-12-01 00:11 +05:30 · e0be81fa · sim: one annulusHitChance instead of two same-named copies (geometry.ts and kits/common.ts, the same math with different argument orders); the kept one takes |distance| and clamps acos and sqrt like the kits' copy did, equal to both on 526k checked inputs; Ganyu and Emilie now call it
- 2026-12-01 00:02 +05:30 · e0be81fa · engine: Team optimize, KQM and rotation search moved out of gi/ui into packages sim, energy, team, optimizers/team, optimizers/kqm, optimizers/rotation and worker-env, with 219 tests and their fixtures; each package exports only what other packages and the site use (346 names, from 440+ in the old barrel)
- 2026-12-01 00:02 +05:30 · e0be81fa · engine: tools/typecheck.mjs fails a package only on errors inside the engine while site libraries are still type-checked through it; tools/gen-kit-index.mjs replaces tools/scripts/gen-rotation-kits.mjs; the kit guide is packages/sim/AGENTS.md
- 2026-12-01 00:02 +05:30 · e0be81fa · optimizers/team: removed the dev-only solve profile (its timers ran on every solve, evaluation and problem build) and a dev-only solve log
- 2026-12-01 00:02 +05:30 · e0be81fa · optimizers/kqm: removed an unused variable in the weapon search and a test line logging a global nothing sets
- 2026-12-01 00:02 +05:30 · e0be81fa · energy: the ER calculator's per-character help text is UI copy and moved to the site (page-team)
- 2026-12-01 00:02 +05:30 · e0be81fa · sim: removed section banners in reactions.ts
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: Team optimize code has no import cycles left and no import against the planned package layers: energyCalc split (energyWeapons, energyParticles), particle data, Frostbreath and Hexerei moved into the rotation simulator, team members, tab enemy, team replay, database snapshots and the worker setup in files of their own, KQM sensitivity split from Team optimize's
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: KQM runs take their problem builders as `builders` (the worker pool is `kqmBuildWorkers`) instead of kqm.ts importing the pool; the four main-thread callers pass it, the investment worker and tests build inline as before
- 2026-11-30 23:30 +05:30 · 7ba8704b · engine: removed an orphaned Favonius comment left without its code in energyCalc
- 2026-11-30 23:14 +05:30 · 53155540 · engine: the Team optimize code no longer imports gi/ui: getCharDataBundle moved to gi/sheets, getBuildTc*Data and a JSX-free statFilterToNumNode to gi/wr, RollSize to gi/util
- 2026-11-30 23:13 +05:30 · 53155540 · fight: Stygian bosses, seasons and the fight-time model moved here from gi/ui (components/enemy), with their tests; its public API lists only what the site uses
- 2026-11-30 23:13 +05:30 · 53155540 · engine: repo root with AGENTS.md, strict Biome and TypeScript rules, tools/check.mjs (allowed dependencies, import cycles, file sizes, comment rules, changelog) and tools/changelog.mjs (commit stamps)
