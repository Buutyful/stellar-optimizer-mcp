# Changelog

Newest first. One line per change: `- <local time with offset> · <commit> · <scope>: <summary>`.
See AGENTS.md for the rules.

- 2026-11-30 23:30 +05:30 · pending · engine: Team optimize code has no import cycles left and no import against the planned package layers: energyCalc split (energyWeapons, energyParticles), particle data, Frostbreath and Hexerei moved into the rotation simulator, team members, tab enemy, team replay, database snapshots and the worker setup in files of their own, KQM sensitivity split from Team optimize's
- 2026-11-30 23:30 +05:30 · pending · engine: KQM runs take their problem builders as `builders` (the worker pool is `kqmBuildWorkers`) instead of kqm.ts importing the pool; the four main-thread callers pass it, the investment worker and tests build inline as before
- 2026-11-30 23:30 +05:30 · pending · engine: removed an orphaned Favonius comment left without its code in energyCalc
- 2026-11-30 23:14 +05:30 · 53155540 · engine: the Team optimize code no longer imports gi/ui: getCharDataBundle moved to gi/sheets, getBuildTc*Data and a JSX-free statFilterToNumNode to gi/wr, RollSize to gi/util
- 2026-11-30 23:13 +05:30 · 53155540 · fight: Stygian bosses, seasons and the fight-time model moved here from gi/ui (components/enemy), with their tests; its public API lists only what the site uses
- 2026-11-30 23:13 +05:30 · 53155540 · engine: repo root with AGENTS.md, strict Biome and TypeScript rules, tools/check.mjs (allowed dependencies, import cycles, file sizes, comment rules, changelog) and tools/changelog.mjs (commit stamps)
